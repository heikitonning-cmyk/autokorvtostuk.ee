-- A button click authorizes exactly one immutable invoice task. Email only wakes
-- the Assistant; it neither grants authority nor records successful delivery.
create table private.invoice_assistant_config (
  singleton boolean primary key default true check(singleton),
  enabled boolean not null default false,
  trigger_reference text check(char_length(trigger_reference) between 1 and 500),
  configured_at timestamptz,
  configured_by uuid references public.users(id),
  probe_id uuid,
  probe_token_hash text check(probe_token_hash ~ '^[0-9a-f]{64}$'),
  probe_expires timestamptz,
  probe_used timestamptz,
  check((probe_id is null and probe_token_hash is null and probe_expires is null and probe_used is null) or
    (probe_id is not null and probe_token_hash is not null and probe_expires is not null)),
  check(not enabled or (trigger_reference is not null and configured_at is not null and configured_by is not null))
);
insert into private.invoice_assistant_config(singleton) values(true);
revoke all on private.invoice_assistant_config from public,anon,authenticated,service_role;
grant select,update on private.invoice_assistant_config to service_role;

create table public.job_invoice_assistant_tasks (
  id uuid primary key,
  job_id uuid not null references public.job_invoices(job_id) on delete restrict,
  doc_id uuid not null references ai_manager.finance_docs(id) on delete restrict,
  doc_rev integer not null check(doc_rev>0),
  invoice_version integer not null check(invoice_version>0),
  sheet_id uuid not null references public.job_delivery_sheets(id) on delete restrict,
  sheet_number text not null check(char_length(sheet_number) between 1 and 100),
  approved_sheet_hash text not null check(approved_sheet_hash ~ '^[0-9a-f]{64}$'),
  approved_body jsonb not null check(jsonb_typeof(approved_body)='object'),
  amount_cents bigint not null check(amount_cents between 1 and 99999999999),
  site text not null check(char_length(site)<=500),
  requested_by uuid not null references public.users(id),
  token_hash text not null check(token_hash ~ '^[0-9a-f]{64}$'),
  state text not null default 'queued' check(state in ('queued','running','failed','unknown','completed')),
  notification_state text not null default 'pending' check(notification_state in ('pending','sent','failed','unknown')),
  notification_message_id text check(notification_message_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  notification_error text check(char_length(btrim(notification_error)) between 1 and 500 and char_length(notification_error)<=500),
  failure_message text check(char_length(btrim(failure_message)) between 1 and 500 and char_length(failure_message)<=500),
  requested_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  started_at timestamptz,
  completed_at timestamptz,
  check(requested_by='7a526b14-5852-422c-8dcf-14afbc726fb1'::uuid),
  check(expires_at>requested_at and expires_at<=requested_at+interval '4 hours'),
  check((notification_state='sent')=(notification_message_id is not null)),
  check((notification_state in ('failed','unknown'))=(notification_error is not null)),
  check((state='completed')=(completed_at is not null)),
  check(state<>'running' or started_at is not null),
  check(state<>'completed' or (started_at is not null and failure_message is null))
);
create unique index job_invoice_assistant_one_active_task on public.job_invoice_assistant_tasks(job_id)
  where state in ('queued','running','unknown','completed');
create index job_invoice_assistant_tasks_job_time on public.job_invoice_assistant_tasks(job_id,requested_at desc);
alter table public.job_invoice_assistant_tasks enable row level security;
revoke all on public.job_invoice_assistant_tasks from public,anon,authenticated,service_role;
grant select,insert,update on public.job_invoice_assistant_tasks to service_role;
-- Token digests and approval snapshots are deliberately not browser-readable.
grant select(id,job_id,state,notification_state,notification_message_id,notification_error,failure_message,
  requested_at,updated_at,expires_at,started_at,completed_at) on public.job_invoice_assistant_tasks to authenticated;
create policy "View Assistant task status for accessible work" on public.job_invoice_assistant_tasks
  for select to authenticated using (
    (select private.current_app_role()) in ('manager','operator') and
    exists(select 1 from public.jobs j where j.id=job_invoice_assistant_tasks.job_id)
  );

create function private.keep_invoice_assistant_approval() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if row(new.id,new.job_id,new.doc_id,new.doc_rev,new.invoice_version,new.sheet_id,new.sheet_number,
    new.approved_sheet_hash,new.approved_body,new.amount_cents,new.site,new.requested_by,new.token_hash,new.requested_at,new.expires_at)
    is distinct from
    row(old.id,old.job_id,old.doc_id,old.doc_rev,old.invoice_version,old.sheet_id,old.sheet_number,
    old.approved_sheet_hash,old.approved_body,old.amount_cents,old.site,old.requested_by,old.token_hash,old.requested_at,old.expires_at)
  then raise exception 'An approved invoice task cannot be changed.' using errcode='P0001'; end if;
  if new.state is distinct from old.state and not (
    (old.state='queued' and new.state in ('running','failed')) or
    (old.state='running' and new.state in ('completed','unknown','failed'))
  ) then raise exception 'Invalid invoice task transition.' using errcode='P0001'; end if;
  new.updated_at:=clock_timestamp();
  return new;
end; $$;
revoke all on function private.keep_invoice_assistant_approval() from public,anon,authenticated;
create trigger keep_invoice_assistant_approval before update on public.job_invoice_assistant_tasks
  for each row execute function private.keep_invoice_assistant_approval();

create function private.invoice_assistant_task_status(t public.job_invoice_assistant_tasks) returns jsonb
language sql immutable strict set search_path='' as $$
  select jsonb_build_object('id',t.id,'job_id',t.job_id,'state',t.state,
    'notification_state',t.notification_state,'notification_message_id',t.notification_message_id,
    'notification_error',t.notification_error,'failure_message',t.failure_message,
    'requested_at',t.requested_at,'updated_at',t.updated_at,'expires_at',t.expires_at,
    'started_at',t.started_at,'completed_at',t.completed_at) where t.id is not null
$$;
create function private.invoice_assistant_task_execution(t public.job_invoice_assistant_tasks) returns jsonb
language sql immutable strict set search_path='' as $$
  select jsonb_build_object('task_id',t.id,'actor',t.requested_by,'job_id',t.job_id,
    'doc_id',t.doc_id,'doc_rev',t.doc_rev,'version',t.invoice_version,'sheet_id',t.sheet_id,
    'sheet_number',t.sheet_number,'amount_cents',t.amount_cents,'site',t.site,
    'approved_body',t.approved_body,'expires_at',t.expires_at) where t.id is not null
$$;
create function private.invoice_assistant_receipt(j uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('state',r.state,'method',r.method,'sent_at',r.sent_at,
    'invoice_number',r.invoice_number,'remote_id',r.remote_id,
    'failure_stage',r.failure_stage,'failure_message',r.failure_message)
  from public.job_invoice_delivery r where r.job_id=j
$$;
revoke all on function private.invoice_assistant_task_status(public.job_invoice_assistant_tasks),
  private.invoice_assistant_task_execution(public.job_invoice_assistant_tasks),private.invoice_assistant_receipt(uuid)
  from public,anon,authenticated;
grant execute on function private.invoice_assistant_task_status(public.job_invoice_assistant_tasks),
  private.invoice_assistant_task_execution(public.job_invoice_assistant_tasks),private.invoice_assistant_receipt(uuid)
  to service_role;

create function public.ek_invoice_assistant(p_op text,p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  owner_id constant uuid:='7a526b14-5852-422c-8dcf-14afbc726fb1';
  uuid_pattern constant text:='^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$';
  task public.job_invoice_assistant_tasks;
  job public.jobs;
  invoice public.job_invoices;
  sheet public.job_delivery_sheets;
  doc ai_manager.finance_docs;
  delivery public.job_invoice_delivery;
  config private.invoice_assistant_config;
  j uuid;
  task_id uuid;
  now_at timestamptz:=clock_timestamp();
  total bigint;
  price bigint;
  sheet_hash text;
  clean_error text;
  allow_owner boolean;
begin
  if p is null or jsonb_typeof(p)<>'object' or octet_length(p::text)>16384 or p_op is null or
    p_op not in ('settings','configure','issue_probe','probe','enqueue','status','capabilities','begin','finish','notified','notify_failed')
  then return jsonb_build_object('error','invalid'); end if;

  allow_owner:=p_op in ('settings','configure','issue_probe','enqueue') or (p_op='status' and p?'actor');
  if allow_owner and (p->>'actor' is distinct from owner_id::text or not exists(
    select 1 from public.users u where u.id=owner_id and u.active and u.role='manager'))
  then return jsonb_build_object('error','actor'); end if;

  select * into config from private.invoice_assistant_config where singleton;
  if p_op in ('settings','configure') then
    if p_op='configure' then
      if jsonb_typeof(p->'enabled') is distinct from 'boolean' or
        ((p->>'enabled')::boolean and (nullif(btrim(p->>'trigger_reference'),'') is null or char_length(p->>'trigger_reference')>500))
      then return jsonb_build_object('error','invalid'); end if;
      update private.invoice_assistant_config set enabled=(p->>'enabled')::boolean,
        trigger_reference=case when (p->>'enabled')::boolean then btrim(p->>'trigger_reference') else trigger_reference end,
        configured_by=owner_id,configured_at=now_at where singleton returning * into config;
    end if;
    return jsonb_build_object('enabled',config.enabled,'trigger_reference',config.trigger_reference,'configured_at',config.configured_at);
  end if;

  if p_op='issue_probe' then
    if not coalesce(p->>'probe_id' ~ uuid_pattern,false) or not coalesce(p->>'token_hash' ~ '^[0-9a-f]{64}$',false)
    then return jsonb_build_object('error','invalid'); end if;
    -- This separate proof has one fixed purpose in the edge handler: read-only
    -- mail transport readiness. It cannot address or authorize an invoice task.
    update private.invoice_assistant_config set probe_id=(p->>'probe_id')::uuid,
      probe_token_hash=p->>'token_hash',probe_expires=now_at+interval '10 minutes',probe_used=null
      where singleton returning * into config;
    return jsonb_build_object('probe_id',config.probe_id,'expires_at',config.probe_expires);
  elsif p_op='probe' then
    if not coalesce(p->>'probe_id' ~ uuid_pattern,false) or not coalesce(p->>'token_hash' ~ '^[0-9a-f]{64}$',false)
    then return jsonb_build_object('valid',false); end if;
    update private.invoice_assistant_config set probe_used=clock_timestamp()
      where singleton and probe_id=(p->>'probe_id')::uuid and probe_token_hash=p->>'token_hash'
      and probe_expires>clock_timestamp() and probe_used is null;
    return jsonb_build_object('valid',found);
  end if;

  if p_op='status' and allow_owner then
    if not coalesce(p->>'job_id' ~ uuid_pattern,false) then return jsonb_build_object('error','invalid'); end if;
    j:=(p->>'job_id')::uuid;
    -- Release only an expired task that no worker ever started. The job lock
    -- serializes this with begin/ek_dispatch; running or uncertain sends stay locked.
    perform 1 from public.jobs where id=j for update;
    update public.job_invoice_assistant_tasks t set state='failed',failure_message='Arveülesande kinnitus aegus. Ava uus eelvaade.'
      where t.job_id=j and t.state='queued' and t.expires_at<=clock_timestamp()
      and not exists(select 1 from public.job_invoice_delivery r where r.job_id=j);
    select * into task from public.job_invoice_assistant_tasks t where t.job_id=j order by t.requested_at desc,t.id desc limit 1;
    return jsonb_build_object('task',private.invoice_assistant_task_status(task),'receipt',private.invoice_assistant_receipt(j));
  end if;

  if p_op='enqueue' then
    if not coalesce(config.enabled,false) then return jsonb_build_object('error','disabled'); end if;
    if not coalesce(p->>'job_id' ~ uuid_pattern,false) or not coalesce(p->>'id' ~ uuid_pattern,false) or
      not coalesce(p->>'sheet_id' ~ uuid_pattern,false) or not coalesce(p->>'token' ~ uuid_pattern,false) or
      not coalesce(p->>'task_id' ~ uuid_pattern,false) or not coalesce(p->>'token_hash' ~ '^[0-9a-f]{64}$',false) or
      not coalesce(p->>'rev' ~ '^[1-9][0-9]{0,8}$',false) or not coalesce(p->>'version' ~ '^[1-9][0-9]{0,8}$',false)
    then return jsonb_build_object('error','invalid'); end if;
    j:=(p->>'job_id')::uuid;
    -- Match the lock order of ek_dispatch and invoice editing. A second click
    -- waits for the first enqueue and then returns the same task.
    select * into job from public.jobs where id=j for update;
    select * into invoice from public.job_invoices where job_id=j for update;
    select * into sheet from public.job_delivery_sheets where job_id=j for share;
    select * into doc from ai_manager.finance_docs where id=(p->>'id')::uuid and job_id=j for update;
    select * into task from public.job_invoice_assistant_tasks t where t.job_id=j and t.state in ('queued','running','unknown','completed')
      order by t.requested_at desc limit 1 for update;
    if task.id is not null then
      if task.state='queued' and task.expires_at<=now_at and not exists(select 1 from public.job_invoice_delivery where job_id=j) then
        -- No worker ever claimed this task. Its capability is expired, so a new
        -- current owner preview can replace it without creating a duplicate.
        update public.job_invoice_assistant_tasks set state='failed',failure_message='Arveülesande kinnitus aegus. Ava uus eelvaade.' where id=task.id;
      else
        return jsonb_build_object('created',false,'task',private.invoice_assistant_task_status(task),'receipt',private.invoice_assistant_receipt(j));
      end if;
    end if;
    if exists(select 1 from public.job_invoice_delivery where job_id=j) then return jsonb_build_object('error','receipt'); end if;
    if job.id is null or job.status not in ('completed','tehtud','vajab_jareltegevust') or
      invoice.job_id is null or invoice.status is distinct from 'draft' or invoice.version is distinct from (p->>'version')::integer or
      sheet.id is null or sheet.id is distinct from (p->>'sheet_id')::uuid or sheet.signed_at is null or
      jsonb_typeof(sheet.signature) is distinct from 'array' or sheet.signature='[]'::jsonb or
      (sheet.snapshot#>>'{input,withoutSignature}')='true' or nullif(btrim(sheet.snapshot#>>'{input,customer}'),'') is null or
      doc.id is null or doc.state is distinct from 'draft' or doc.kind is distinct from 'sale' or
      doc.rev is distinct from (p->>'rev')::integer or doc.remote_id is not null
    then return jsonb_build_object('error','job'); end if;
    if doc.challenge is null or doc.challenge is distinct from (p->>'token')::uuid or doc.expires is null or doc.expires<=now_at
    then return jsonb_build_object('error','expired'); end if;
    if jsonb_typeof(sheet.snapshot->'total') is distinct from 'number' or not coalesce(sheet.snapshot->>'total' ~ '^[1-9][0-9]{0,10}$',false) or
      jsonb_typeof(doc.body->'lines') is distinct from 'array' or jsonb_typeof(doc.body->'delivery') is distinct from 'object'
    then return jsonb_build_object('error','job'); end if;
    total:=(sheet.snapshot->>'total')::bigint;
    if invoice.amount_cents is distinct from total or jsonb_array_length(doc.body->'lines')<>1 or
      doc.body->>'basis' is distinct from 'gross' or doc.body->>'party' is distinct from sheet.snapshot#>>'{input,customer}' or
      doc.body#>>'{delivery,sheet_id}' is distinct from sheet.id::text or
      not coalesce(doc.body#>>'{delivery,method}' in ('email','einvoice'),false) or
      doc.body->>'code' is distinct from coalesce(doc.body#>>'{delivery,code}','') or
      (nullif(btrim(sheet.snapshot#>>'{input,registryCode}'),'') is not null and doc.body->>'code' is distinct from btrim(sheet.snapshot#>>'{input,registryCode}')) or
      doc.body->>'date' is distinct from to_char(now_at at time zone 'Europe/Tallinn','YYYY-MM-DD') or
      not coalesce(doc.body->>'due' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$',false) or
      doc.body#>>'{lines,0,label}' is distinct from 'Tõstukiteenus vastavalt saatelehele nr '||sheet.sheet_number or
      doc.body#>>'{lines,0,unit}' is distinct from 'kmpl' or doc.body#>>'{lines,0,qty}' is distinct from '1' or
      doc.body#>>'{lines,0,vat}' is distinct from '0' or doc.body#>>'{lines,0,product}' is distinct from '1106764' or
      not coalesce(doc.body#>>'{lines,0,price}' ~ '^[0-9]{1,9}([,.][0-9]{1,2})?$',false)
    then return jsonb_build_object('error','job'); end if;
    price:=(replace(doc.body#>>'{lines,0,price}',',','.')::numeric*100)::bigint;
    if price is distinct from total or (doc.body->>'due')::date<(doc.body->>'date')::date or
      (doc.body->>'due')::date>(doc.body->>'date')::date+9999 or
      (doc.body#>>'{delivery,method}'='email' and (not coalesce(doc.body#>>'{delivery,email}' ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$',false) or char_length(doc.body#>>'{delivery,email}')>100)) or
      ((doc.body#>>'{delivery,method}'='einvoice' or coalesce(doc.body->>'code','')<>'') and not coalesce(doc.body->>'code' ~ '^[0-9]{8}$',false))
    then return jsonb_build_object('error','job'); end if;
    sheet_hash:=encode(sha256(convert_to(jsonb_build_object('snapshot',sheet.snapshot,'signature',sheet.signature,'signed_at',extract(epoch from sheet.signed_at))::text,'UTF8')),'hex');
    insert into public.job_invoice_assistant_tasks(id,job_id,doc_id,doc_rev,invoice_version,sheet_id,sheet_number,
      approved_sheet_hash,approved_body,amount_cents,site,requested_by,token_hash,requested_at,updated_at,expires_at)
    values((p->>'task_id')::uuid,j,doc.id,doc.rev,invoice.version,sheet.id,sheet.sheet_number,
      sheet_hash,doc.body,total,left(coalesce(nullif(job.address,''),job.object_name,''),500),owner_id,p->>'token_hash',now_at,now_at,now_at+interval '4 hours')
    returning * into task;
    -- The browser preview is spent. The worker must make and compare a fresh
    -- preview, obtaining its own short-lived finance challenge after begin.
    update ai_manager.finance_docs set challenge=null,expires=null where id=doc.id;
    return jsonb_build_object('created',true,'task',private.invoice_assistant_task_status(task),'execution',private.invoice_assistant_task_execution(task));
  end if;

  if not coalesce(p->>'task_id' ~ uuid_pattern,false) then return jsonb_build_object('error','invalid'); end if;
  task_id:=(p->>'task_id')::uuid;
  select * into task from public.job_invoice_assistant_tasks where id=task_id;

  if p_op in ('notified','notify_failed') then
    select * into task from public.job_invoice_assistant_tasks where id=task_id for update;
    if task.id is null then return jsonb_build_object('error','invalid'); end if;
    if p_op='notified' then
      if not coalesce(p->>'message_id' ~ '^[A-Za-z0-9_-]{1,128}$',false) then return jsonb_build_object('error','invalid'); end if;
      if task.notification_state='sent' then
        if task.notification_message_id is distinct from p->>'message_id' then return jsonb_build_object('error','conflict'); end if;
      elsif task.notification_state in ('pending','unknown') then
        update public.job_invoice_assistant_tasks set notification_state='sent',notification_message_id=p->>'message_id',notification_error=null where id=task_id returning * into task;
      else return jsonb_build_object('error','conflict'); end if;
    else
      if not coalesce(p->>'state' in ('failed','unknown'),false) then return jsonb_build_object('error','invalid'); end if;
      if task.notification_state='sent' or (task.notification_state='unknown' and p->>'state'='failed') then
        return jsonb_build_object('error','conflict'); end if;
      clean_error:=coalesce(nullif(left(btrim(regexp_replace(coalesce(p->>'failure_message',''),'[[:cntrl:]]',' ','g')),500),''),'Assistendi teavituse tulemus vajab kontrollimist.');
      if task.notification_state is distinct from p->>'state' then
        update public.job_invoice_assistant_tasks set notification_state=p->>'state',notification_error=clean_error,
          state=case when p->>'state'='failed' and state='queued' then 'failed' else state end,
          failure_message=case when p->>'state'='failed' and state='queued' then clean_error else failure_message end
        where id=task_id returning * into task;
      end if;
    end if;
    return jsonb_build_object('task',private.invoice_assistant_task_status(task));
  end if;

  if task.id is null or not coalesce(p->>'token_hash' ~ '^[0-9a-f]{64}$',false) or task.token_hash is distinct from p->>'token_hash'
  then return jsonb_build_object('error','token'); end if;
  if p_op in ('status','capabilities','begin') then
    if task.expires_at<=now_at then return jsonb_build_object('error','expired'); end if;
    if not exists(select 1 from public.users where id=task.requested_by and active and role='manager') then return jsonb_build_object('error','actor'); end if;
    if not coalesce(config.enabled,false) then return jsonb_build_object('error','disabled'); end if;
    if p_op='status' then return jsonb_build_object('task',private.invoice_assistant_task_status(task),'receipt',private.invoice_assistant_receipt(task.job_id)); end if;
    if p_op='capabilities' then return jsonb_build_object('task',private.invoice_assistant_task_status(task),'execution',private.invoice_assistant_task_execution(task),'receipt',private.invoice_assistant_receipt(task.job_id)); end if;
  end if;

  -- The task is immutable, so the unlocked lookup above is safe for token
  -- comparison. Acquire the same data locks as enqueue before changing state.
  j:=task.job_id;
  select * into job from public.jobs where id=j for update;
  select * into invoice from public.job_invoices where job_id=j for update;
  select * into sheet from public.job_delivery_sheets where id=task.sheet_id for share;
  select * into doc from ai_manager.finance_docs where id=task.doc_id for update;
  select * into task from public.job_invoice_assistant_tasks where id=task_id for update;
  select * into delivery from public.job_invoice_delivery where job_id=j;
  if p_op='begin' then
    if task.state<>'queued' then return jsonb_build_object('claimed',false,'task',private.invoice_assistant_task_status(task),'receipt',private.invoice_assistant_receipt(j)); end if;
    if task.expires_at<=clock_timestamp() then return jsonb_build_object('error','expired'); end if;
    if delivery.job_id is not null then return jsonb_build_object('error','receipt'); end if;
    sheet_hash:=encode(sha256(convert_to(jsonb_build_object('snapshot',sheet.snapshot,'signature',sheet.signature,'signed_at',extract(epoch from sheet.signed_at))::text,'UTF8')),'hex');
    if job.id is null or job.status not in ('completed','tehtud','vajab_jareltegevust') or
      invoice.status is distinct from 'draft' or invoice.version is distinct from task.invoice_version or invoice.amount_cents is distinct from task.amount_cents or
      sheet.job_id is distinct from j or sheet.sheet_number is distinct from task.sheet_number or sheet_hash is distinct from task.approved_sheet_hash or
      doc.job_id is distinct from j or doc.kind is distinct from 'sale' or doc.state is distinct from 'draft' or doc.rev is distinct from task.doc_rev or
      doc.body is distinct from task.approved_body or doc.remote_id is not null or
      task.approved_body->>'date' is distinct from to_char(clock_timestamp() at time zone 'Europe/Tallinn','YYYY-MM-DD')
    then
      -- No RIK write could have started through this still-unclaimed task.
      -- Invalidate its capability so the owner can approve the edited data now.
      -- A non-draft/remote document remains locked for reconciliation instead.
      if delivery.job_id is null and doc.state='draft' and doc.remote_id is null then
        update public.job_invoice_assistant_tasks set state='failed',failure_message='Töö või arve andmed muutusid. Ava uus eelvaade.' where id=task_id returning * into task;
      end if;
      return jsonb_build_object('error','changed','task',private.invoice_assistant_task_status(task));
    end if;
    update public.job_invoice_assistant_tasks set state='running',started_at=clock_timestamp(),failure_message=null where id=task_id returning * into task;
    return jsonb_build_object('claimed',true,'task',private.invoice_assistant_task_status(task),'execution',private.invoice_assistant_task_execution(task));
  end if;

  if p_op='finish' then
    -- A valid claimed attempt may record its outcome after capability expiry or
    -- owner revocation. This operation never contacts RIK or authorizes a send.
    if task.state='queued' then return jsonb_build_object('error','state'); end if;
    if task.state<>'running' then return jsonb_build_object('task',private.invoice_assistant_task_status(task),'receipt',private.invoice_assistant_receipt(j)); end if;
    if delivery.job_id=j and delivery.state='sent' and delivery.sent_at is not null and delivery.remote_id>0 and
      delivery.sheet_id=task.sheet_id and delivery.doc_id=task.doc_id and delivery.confirmed_by=task.requested_by and
      delivery.confirmed_at>=task.started_at and delivery.method=task.approved_body#>>'{delivery,method}' and
      doc.state='created' and doc.remote_id=delivery.remote_id and (doc.body-'number'-'client')=(task.approved_body-'number'-'client') and
      doc.body->>'number'=delivery.invoice_number and invoice.status in ('unpaid','paid') and
      invoice.invoice_number=delivery.invoice_number and invoice.amount_cents=task.amount_cents and
      invoice.payer_name=task.approved_body->>'party' and invoice.issued_on::text=task.approved_body->>'date' and invoice.due_on::text=task.approved_body->>'due'
    then
      update public.job_invoice_assistant_tasks set state='completed',completed_at=clock_timestamp(),failure_message=null where id=task_id returning * into task;
    else
      clean_error:=coalesce(nullif(left(btrim(regexp_replace(coalesce(p->>'failure_message',''),'[[:cntrl:]]',' ','g')),500),''),
        case when delivery.job_id is not null or doc.state is distinct from 'draft' then 'Arve saatmise tulemus vajab kontrollimist e-arveldajas.' else 'Arve saatmist ei kinnitatud. Kontrolli andmeid ja ava uus eelvaade.' end);
      update public.job_invoice_assistant_tasks set state=case when delivery.job_id is not null or doc.state is distinct from 'draft' then 'unknown' else 'failed' end,
        failure_message=clean_error where id=task_id returning * into task;
    end if;
    return jsonb_build_object('task',private.invoice_assistant_task_status(task),'receipt',private.invoice_assistant_receipt(j));
  end if;
  return jsonb_build_object('error','invalid');
exception
  when invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow then return jsonb_build_object('error','invalid');
  when unique_violation then return jsonb_build_object('error','conflict');
end; $$;
revoke all on function public.ek_invoice_assistant(text,jsonb) from public,anon,authenticated;
grant execute on function public.ek_invoice_assistant(text,jsonb) to service_role;
