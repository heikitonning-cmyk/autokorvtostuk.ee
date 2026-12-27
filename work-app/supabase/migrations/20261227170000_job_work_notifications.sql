-- Durable deduplication for manager-requested job notices. No triggers or cron;
-- saving ordinarily never sends mail. No FK to jobs: permanent deletion remains possible.
create table public.job_work_notifications (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  recipient_user_id uuid not null,
  fingerprint text not null,
  state text not null check (state in ('sending','sent','failed','unknown')),
  gmail_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id,recipient_user_id,fingerprint)
);
alter table public.job_work_notifications enable row level security;
revoke all on public.job_work_notifications from public, anon, authenticated;
grant select,insert,update on public.job_work_notifications to service_role;

create function public.claim_job_work_notification(p_actor uuid,p_job uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j record; info jsonb; claimed uuid; current_state text; hash text;
begin
  if not exists(select 1 from public.users where id=p_actor and active and role='manager') then
    raise exception 'Manager required' using errcode='42501';
  end if;
  select jobs.id,jobs.address,jobs.planned_date,jobs.planned_time,jobs.planned_end_time,
    jobs.description,jobs.contact_phone,u.id as recipient_id, u.email
    into j
    from public.jobs
    join public.payroll_employees e on e.id=jobs.driver_employee_id and e.active
    join public.users u on u.id=e.clock_user_id and u.active and u.role in ('operator','manager')
    where jobs.id=p_job and jobs.status in ('uus','kinnitatud','teel','toob')
    and (jobs.planned_date is null or jobs.planned_date >= (now() at time zone 'Europe/Tallinn')::date)
    and (jobs.operator_id is null or jobs.operator_id=u.id)
    and u.email is not null and length(u.email)<=254
    for share of jobs,e,u;
  if not found or j.email !~ '^[A-Za-z0-9._%+!-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$' then
    return jsonb_build_object('state','skipped');
  end if;
  info:=jsonb_build_object('job_id',j.id,'email',j.email,'address',j.address,
    'date',j.planned_date,'start',to_char(j.planned_time,'HH24:MI'),'end',to_char(j.planned_end_time,'HH24:MI'),
    'description',j.description,'phone',j.contact_phone);
  hash:=encode(sha256(convert_to(info::text,'UTF8')),'hex');
  insert into public.job_work_notifications(job_id,recipient_user_id,fingerprint,state)
    values(p_job,j.recipient_id,hash,'sending')
    on conflict(job_id,recipient_user_id,fingerprint) do update
      set state='sending',updated_at=now()
      where job_work_notifications.state='failed'
    returning id into claimed;
  if claimed is null then
    select state into current_state from public.job_work_notifications
      where job_id=p_job and recipient_user_id=j.recipient_id and fingerprint=hash;
    return jsonb_build_object('state',case when current_state='sent' then 'already' else 'unknown' end);
  end if;
  return info||jsonb_build_object('state','claimed','id',claimed);
end $$;
revoke all on function public.claim_job_work_notification(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_job_work_notification(uuid,uuid) to service_role;

create function public.finish_job_work_notification(p_id uuid,p_state text,p_message_id text default null)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_state not in ('sent','failed','unknown') or
    (p_state='sent' and (p_message_id is null or p_message_id !~ '^[A-Za-z0-9_-]{1,160}$')) or
    (p_state<>'sent' and p_message_id is not null) then
    raise exception 'Invalid notification result' using errcode='22023';
  end if;
  update public.job_work_notifications set state=p_state,gmail_message_id=p_message_id,updated_at=now()
    where id=p_id and state='sending';
  return found;
end $$;
revoke all on function public.finish_job_work_notification(uuid,text,text) from public,anon,authenticated;
grant execute on function public.finish_job_work_notification(uuid,text,text) to service_role;
