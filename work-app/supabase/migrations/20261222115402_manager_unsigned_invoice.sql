-- Managers may confirm invoices for explicitly unsigned saved delivery sheets.
-- Keep signature provenance truthful and bind it to the approved invoice body.
-- Existing authorization, preview token, amount/version and receipt guards remain.

CREATE OR REPLACE FUNCTION public.ek_dispatch(p_op text, p jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j uuid:=(p->>'job_id')::uuid; info jsonb; d jsonb; src jsonb; remote bigint:=(p->>'remote_id')::bigint;
begin
 if p_op='facts' then
   return coalesce((select jsonb_object_agg(i.job_id,jsonb_build_object(
   'sheet',s.sheet_number,'sheet_id',s.id,'method',coalesce(r.method,s.snapshot#>>'{input,deliveryMethod}'),'due',i.due_on,'issued',i.issued_on,'number',i.invoice_number,
   'code',s.snapshot#>>'{input,registryCode}','email',s.snapshot#>>'{input,email}',
   'customer',s.snapshot#>>'{input,customer}','address',s.snapshot#>>'{input,billingAddress}',
   'signed',s.signed_at is not null and jsonb_typeof(s.signature)='array' and s.signature<>'[]'::jsonb
         and (s.snapshot#>>'{input,withoutSignature}') is distinct from 'true',
   'without_signature',coalesce(s.signed_at is not null and s.signature='[]'::jsonb
         and s.snapshot#>'{input,withoutSignature}'='true'::jsonb
         and s.snapshot#>>'{input,signer}'='',false),
   'total',s.snapshot->'total','sent',r.sent_at,'delivery',r.state,'version',i.version,
   'failure_stage',r.failure_stage,'failure_message',r.failure_message,
   'job_id',i.job_id,'status',i.status,'workday',a.planned_date,'site',a.address,'amount_cents',i.amount_cents))
    from public.job_invoices i join public.jobs a on a.id=i.job_id
     join public.job_delivery_sheets s on s.job_id=i.job_id
     left join public.job_invoice_delivery r on r.job_id=i.job_id where (j is null or i.job_id=j)
     and a.status in ('completed','tehtud','vajab_jareltegevust')),'{}'::jsonb);
 end if;
 if not exists(select 1 from public.users where id=(p->>'actor')::uuid and role='manager' and active)
   then return jsonb_build_object('error','actor'); end if;
 perform 1 from public.jobs where id=j for update;
 perform 1 from public.job_invoices where job_id=j for update;
 perform 1 from public.job_delivery_sheets where job_id=j for share;
 info:=public.ek_dispatch('facts',jsonb_build_object('job_id',j))->j::text;
 if p_op in ('view','claim') then
   select to_jsonb(x)-'challenge'-'expires' into src from ai_manager.finance_docs x where x.job_id=j and state<>'archived' for update;
   if p_op='view' then return jsonb_build_object('fact',info,'doc',src); end if;
   if src#>>'{body,delivery,sheet_id}'=info->>'sheet_id' then
     info:=info||jsonb_build_object('method',src#>>'{body,delivery,method}');
   end if;
   if info is null or info->>'status'<>'draft' or info->>'delivery' is not null or
     (info->'signed' is distinct from 'true'::jsonb and info->'without_signature' is distinct from 'true'::jsonb)
     or info->>'sheet_id' is distinct from p->>'sheet_id'
     or info->>'version' is distinct from p->>'version' or src->>'id' is distinct from p->>'id'
     or (info->>'amount_cents')::bigint is distinct from (info->>'total')::bigint or
     (info->>'total')::bigint is distinct from (p->>'total')::bigint
     or not coalesce(info->>'method' in ('email','einvoice'),false)
     or coalesce(src#>'{body,delivery,without_signature}','false'::jsonb) is distinct from info->'without_signature'
     then return jsonb_build_object('error','job'); end if;
   perform pg_advisory_xact_lock(hashtext(src#>>'{body,number}'));
   if exists(select from public.job_invoice_delivery where invoice_number=src#>>'{body,number}') then
     return jsonb_build_object('error','duplicate');
   end if;
   d:=public.ek_finance('claim',p);
   if d?'error' then return d; end if;
   insert into public.job_invoice_delivery(job_id,state,method,invoice_number,sheet_id,doc_id,confirmed_by)
   values(j,'sending',info->>'method',d#>>'{body,number}',(info->>'sheet_id')::uuid,(d->>'id')::uuid,(p->>'actor')::uuid);
   return d;
 elsif p_op='finish' then
    update public.job_invoice_delivery set state=case when p->>'result'='sent' and remote>0 then 'sent' else 'unknown' end,
      sent_at=case when p->>'result'='sent' and remote>0 then now() end,remote_id=remote,
      failure_stage=case when p->>'result'='sent' and remote>0 then null else nullif(btrim(p->>'failure_stage'),'') end,
      failure_message=case when p->>'result'='sent' and remote>0 then null else nullif(btrim(p->>'failure_message'),'') end
      where job_id=j and state='sending' and doc_id=(p->>'id')::uuid;
    if not found then return jsonb_build_object('error','conflict'); end if;
    d:=public.ek_finance('finish',case when p->>'result'='sent' then p else p-'remote_id' end);
    if d?'error' then raise exception 'conflict'; end if;
    if p->>'result'='sent' and remote>0 then
      update public.job_invoices set status='unpaid',invoice_number=d#>>'{body,number}',issued_on=(d#>>'{body,date}')::date,
        due_on=(d#>>'{body,due}')::date,payer_name=d#>>'{body,party}'
      where job_id=j and status='draft';
      if not found then raise exception 'conflict'; end if;
    end if;
    return d;
 else return jsonb_build_object('error','invalid'); end if;
end; $function$;

CREATE OR REPLACE FUNCTION public.ek_invoice_existing(p_op text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 j uuid:=(p->>'job_id')::uuid;
 actor_id uuid:=(p->>'actor')::uuid;
 intent text:=p->>'intent';
 f jsonb;
 d ai_manager.finance_docs;
 r public.job_invoice_delivery;
 nonce uuid;
 binding text;
begin
 if p_op is null or p_op not in ('inspect','prepare','claim','repair_finish') or j is null or actor_id is null or
    not exists(select from public.users where id=actor_id and role='manager' and active)
    then return jsonb_build_object('error','actor'); end if;
 perform 1 from public.jobs where id=j for update;
 perform 1 from public.job_invoices where job_id=j for update;
 perform 1 from public.job_delivery_sheets where job_id=j for share;
 select * into d from ai_manager.finance_docs where job_id=j and state<>'archived' for update;
 select * into r from public.job_invoice_delivery where job_id=j for update;
 if r.doc_id is null or r.doc_id is distinct from d.id or r.confirmed_by is distinct from actor_id or
    r.remote_id is null or r.remote_id<=0 or r.invoice_number is distinct from d.body->>'number' or
    r.sent_at is not null or r.sheet_id::text is distinct from d.body#>>'{delivery,sheet_id}' or
    r.method is distinct from d.body#>>'{delivery,method}' or d.state<>'unknown' or d.remote_id is not null or d.kind<>'sale'
    then return jsonb_build_object('error','job'); end if;
 if p_op='inspect' then
   return jsonb_build_object('remote_id',r.remote_id,'number',r.invoice_number,'rev',d.rev,'state',r.state,'stage',r.failure_stage);
 end if;
 if d.id::text is distinct from p->>'id' or d.rev::text is distinct from p->>'rev'
    or r.remote_id::text is distinct from p->>'remote_id' then return jsonb_build_object('error','conflict'); end if;
 if p_op='repair_finish' then
   if r.state<>'repairing' then return jsonb_build_object('error','conflict'); end if;
   update public.job_invoice_delivery set
     state=case when p->>'result'='ready' then 'ready' else 'unknown' end,
     failure_stage=case when p->>'result'='ready' then null else 'invoice_verify' end,
     failure_message=case when p->>'result'='ready' then null else coalesce(nullif(left(p->>'message',500),''),'Kontrolli paranduse tulemust e-arveldajast.') end
     where job_id=j returning * into r;
   insert into ai_manager.finance_log(doc,rev,action,snapshot) values(d.id,d.rev,'repair_'||r.state,to_jsonb(r));
   return jsonb_build_object('state',r.state);
 end if;
 f:=public.ek_dispatch('facts',jsonb_build_object('job_id',j))->j::text;
 if intent is null or intent not in ('repair','deliver') or
   not coalesce((r.state='unknown' and r.failure_stage='invoice_verify') or (r.state='ready' and intent='deliver'),false)
   or f is null or f->>'status' is distinct from 'draft'
   or (f->'signed' is distinct from 'true'::jsonb and f->'without_signature' is distinct from 'true'::jsonb)
   or coalesce(d.body#>'{delivery,without_signature}','false'::jsonb) is distinct from f->'without_signature'
   or f->>'number' is not null or f->>'sent' is not null or f->>'version' is distinct from p->>'version'
   or r.sheet_id::text is distinct from f->>'sheet_id' or r.sheet_id::text is distinct from p->>'sheet_id'
   or f->>'customer' is distinct from d.body->>'party' or f->>'amount_cents' is distinct from f->>'total'
   or f->>'total' is distinct from p->>'total' or coalesce((f->>'total')::bigint,0)<=0
   or exists(select from public.job_rik_state where job_id=j)
   or exists(select from public.job_invoice_assistant_tasks where job_id=j and state<>'failed')
   or exists(select from public.job_invoice_delivery where job_id<>j and (invoice_number=r.invoice_number or remote_id=r.remote_id))
   or exists(select from public.job_invoices where job_id<>j and invoice_number=r.invoice_number)
   then return jsonb_build_object('error','job'); end if;
 binding:=concat_ws('|',intent,j,actor_id,d.id,d.rev,r.remote_id,r.sheet_id,f->>'version',f->>'total',d.body::text);
 if p_op='prepare' then
   nonce:=gen_random_uuid();
   update ai_manager.finance_docs set challenge=md5(binding||nonce::text)::uuid,expires=now()+interval '3 minutes' where id=d.id;
   return jsonb_build_object('challenge',nonce);
 end if;
 nonce:=(p->>'token')::uuid;
 if nonce is null or d.challenge is distinct from md5(binding||nonce::text)::uuid or d.expires is null or d.expires<=now()
   then return jsonb_build_object('error','expired'); end if;
 insert into ai_manager.finance_log(doc,rev,action,snapshot) values(d.id,d.rev,'before_'||intent,to_jsonb(r));
 update ai_manager.finance_docs set challenge=null,expires=null,rev=rev+1,changed=now(),
    state=case when intent='deliver' then 'sending' else 'unknown' end where id=d.id returning * into d;
 update public.job_invoice_delivery set state=case when intent='deliver' then 'sending' else 'repairing' end,
    failure_stage=null,failure_message=null,confirmed_at=case when intent='deliver' then now() else confirmed_at end where job_id=j;
 insert into ai_manager.finance_log(doc,rev,action,snapshot) values(d.id,d.rev,'claim_'||intent,d.body);
 return jsonb_build_object('rev',d.rev);
end; $function$;

