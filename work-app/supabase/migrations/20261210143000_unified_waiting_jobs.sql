alter table public.jobs add column if not exists waiting_reason text check (length(waiting_reason)<=300);
create or replace function public.save_waiting_jobs(p_jobs jsonb,p_expected jsonb,p_day jsonb,p_workers jsonb,p_target_date date default null,p_reason text default '')
returns void language plpgsql set search_path='' as $$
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
 end loop;
end $$;
revoke all on function public.save_waiting_jobs(jsonb,jsonb,jsonb,jsonb,date,text) from public,anon;
grant execute on function public.save_waiting_jobs(jsonb,jsonb,jsonb,jsonb,date,text) to authenticated;
