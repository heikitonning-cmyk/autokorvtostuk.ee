-- An existing RIK project keeps its original delivery row and remote ID.
-- Only verified, previously unsent single-job projects can be resumed.
alter table public.job_invoice_delivery
  drop constraint job_invoice_delivery_state_check,
  add constraint job_invoice_delivery_state_check check(state in ('sending','unknown','sent','repairing','ready')),
  add constraint job_invoice_delivery_project_check check(state not in ('repairing','ready') or (remote_id is not null and remote_id>0 and sent_at is null));

create function public.ek_invoice_existing(p_op text,p jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $existing$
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
   or f is null or f->>'status' is distinct from 'draft' or f->>'signed' is distinct from 'true'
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
end; $existing$;
revoke all on function public.ek_invoice_existing(text,jsonb) from public,anon,authenticated;
grant execute on function public.ek_invoice_existing(text,jsonb) to service_role;
