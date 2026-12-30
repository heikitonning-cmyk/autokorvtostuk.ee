-- Pass frozen invoice requirements to the existing one-invoice workflow, fail closed for unverified true CC.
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
   'customer',case when s.signed_at is not null and s.signature='[]'::jsonb
         and s.snapshot#>'{input,withoutSignature}'='true'::jsonb and s.snapshot#>>'{input,signer}'=''
         and i.status='draft' and r.state is null and nullif(btrim(s.snapshot#>>'{input,registryCode}'),'') is null then coalesce(nullif(btrim(i.payer_name),''),s.snapshot#>>'{input,customer}') else s.snapshot#>>'{input,customer}' end,'address',s.snapshot#>>'{input,billingAddress}',
   'invoice_reference',s.snapshot#>>'{pricing,invoice_reference}','invoice_buyer',s.snapshot#>>'{pricing,invoice_buyer}',
   'invoice_cc',s.snapshot#>>'{pricing,invoice_cc}','lift_enabled',case when s.snapshot->>'workflow_version'='1' then s.snapshot#>'{pricing,lift_enabled}' end,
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
     nullif(btrim(info->>'invoice_cc'),'') is not null or
     coalesce(src#>>'{body,invoice_info}','') is distinct from concat_ws(E'\n',case when info->'lift_enabled'='false'::jsonb then 'Töö tõstukita' end,case when nullif(info->>'invoice_reference','') is not null then 'Tellimus: '||(info->>'invoice_reference') end,case when nullif(info->>'invoice_buyer','') is not null then 'Ostja: '||(info->>'invoice_buyer') end) or
     (info->'signed' is distinct from 'true'::jsonb and info->'without_signature' is distinct from 'true'::jsonb)
     or info->>'sheet_id' is distinct from p->>'sheet_id'
     or info->>'version' is distinct from p->>'version' or src->>'id' is distinct from p->>'id'
     or src#>>'{body,party}' is distinct from info->>'customer'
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
