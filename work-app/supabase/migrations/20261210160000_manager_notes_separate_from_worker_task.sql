create table public.job_manager_notes (
 job_id uuid primary key references public.jobs(id) on delete cascade,
 content text not null default '' check(length(content)<=10000),
 updated_at timestamptz not null default now(),
 updated_by uuid default auth.uid()
);
alter table public.job_manager_notes enable row level security;
grant select,insert,update on public.job_manager_notes to authenticated;
create policy manager_notes_access on public.job_manager_notes for all to authenticated
 using (private.is_manager()) with check (private.is_manager());
create or replace function private.save_job_manager_note(j jsonb) returns void language plpgsql set search_path='' as $$
begin
 if not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
 if j ? 'manager_note' then
 insert into public.job_manager_notes(job_id,content,updated_at,updated_by)
 values((j->>'id')::uuid,coalesce(j->>'manager_note',''),clock_timestamp(),auth.uid())
 on conflict(job_id) do update set content=excluded.content,updated_at=excluded.updated_at,updated_by=excluded.updated_by;
 end if;
end $$;
revoke all on function private.save_job_manager_note(jsonb) from public,anon;
grant execute on function private.save_job_manager_note(jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.save_priced_work_day(p_request_id uuid, p_date date, p_expected jsonb, p_day jsonb, p_jobs jsonb, p_workers jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare day_id uuid; already_saved boolean; j jsonb;
begin
  if not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
  -- Same lock as the core save: retries must never reapply a superseded quote.
  perform pg_advisory_xact_lock(hashtextextended('work-day:'||p_date::text,0));
  select exists(select 1 from public.work_day_revisions where request_id=p_request_id) into already_saved;
  day_id:=public.save_work_day(p_request_id,p_date,p_expected,p_day,p_jobs,p_workers);
  if already_saved then return day_id; end if;
  for j in select value from jsonb_array_elements(p_jobs) loop
    if jsonb_typeof(j->'customer_pricing') is distinct from 'object' then raise exception 'Objekti hind puudub.' using errcode='23514'; end if;
    update public.jobs set customer_pricing=j->'customer_pricing',
      payer_name=case when j?'payer_name' then nullif(btrim(j->>'payer_name'),'') else payer_name end where id=(j->>'id')::uuid and work_day_id=day_id;
    if not found then raise exception 'Objekti ei leitud.' using errcode='P0001'; end if;
    perform private.save_job_manager_note(j);
  end loop;
  return day_id;
end; $function$
;
CREATE OR REPLACE FUNCTION public.save_waiting_jobs(p_jobs jsonb, p_expected jsonb, p_day jsonb, p_workers jsonb, p_target_date date DEFAULT NULL::date, p_reason text DEFAULT ''::text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j jsonb; w jsonb; old_job public.jobs%rowtype; expected_version timestamptz; plan jsonb; result_id uuid;
begin
 if not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
 if jsonb_typeof(p_jobs) is distinct from 'array' or jsonb_array_length(p_jobs) not between 1 and 100 or length(p_reason)>300 then raise exception 'Kontrolli objekte ja märkuse pikkust.' using errcode='23514'; end if;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_jobs))<>jsonb_array_length(p_jobs) then raise exception 'Objektid korduvad.' using errcode='23514'; end if;
 for j in select value from jsonb_array_elements(p_jobs) order by value->>'id' loop
  select * into old_job from public.jobs where id=(j->>'id')::uuid for update;
  if old_job.id is not null and (old_job.planned_date is not null or old_job.work_day_id is not null) then raise exception 'Kuupäevaga tööd muuda päeva vaates.' using errcode='23514'; end if;
  select (value->>'updated_at')::timestamptz into expected_version from jsonb_array_elements(p_expected->'jobs') where value->>'id'=j->>'id';
  select value into w from jsonb_array_elements(p_workers) where value->>'id'=j->>'driver_employee_id';
  if nullif(j->>'driver_employee_id','') is not null and w is null then raise exception 'Lisa juht meeskonda.' using errcode='23514'; end if;
  if w->>'is_new'='true' then raise exception 'Lisa uus tööline esmalt tööliste vaates.' using errcode='23514'; end if;
  plan:=case when w is null then null else jsonb_build_object('start_minute',w->'start_minute','end_minute',w->'end_minute','break_minutes',w->'break_minutes','next_day',w->'next_day') end;
  if nullif(btrim(j->>'address'),'') is null then raise exception 'Sisesta aadress.' using errcode='23514'; end if;
  perform private.customer_price(j->'customer_pricing',nullif(j->>'planned_time','')::time,nullif(j->>'planned_end_time','')::time);
  result_id:=public.save_simple_job((j->>'id')::uuid,expected_version,
    j||jsonb_build_object('planned_date',p_target_date,'driver_time_plan',plan),
    case when p_target_date is not null and w is not null then plan||jsonb_build_object('work_date',p_target_date) else null end,null);
  update public.jobs set customer_pricing=j->'customer_pricing',payer_name=nullif(btrim(j->>'payer_name'),''),waiting_reason=nullif(btrim(p_reason),'') where id=result_id;
  perform private.save_job_manager_note(j);
 end loop;
end $function$
;
