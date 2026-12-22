-- Keep the delivery lock while preserving why an attempt stopped.
alter table public.job_invoice_delivery
  add column failure_stage text,
  add column failure_message text,
  add constraint job_invoice_delivery_failure_stage_check check (
    failure_stage is null or failure_stage in (
      'client_create','client_verify','invoice_prepare','invoice_create','invoice_verify',
      'invoice_register','registration_verify','delivery_options','invoice_deliver'
    )
  ),
  add constraint job_invoice_delivery_failure_message_check check (
    failure_message is null or (char_length(btrim(failure_message)) > 0 and char_length(failure_message) <= 500)
  ),
  add constraint job_invoice_delivery_failure_pair_check check (
    (failure_stage is null) = (failure_message is null)
  ),
  add constraint job_invoice_delivery_sent_without_failure_check check (
    state <> 'sent' or (failure_stage is null and failure_message is null)
  );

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
     (info->>'signed')::boolean is not true or info->>'sheet_id' is distinct from p->>'sheet_id'
     or info->>'version' is distinct from p->>'version' or src->>'id' is distinct from p->>'id'
     or (info->>'amount_cents')::bigint is distinct from (info->>'total')::bigint or
     (info->>'total')::bigint is distinct from (p->>'total')::bigint
     or not coalesce(info->>'method' in ('email','einvoice'),false)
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
