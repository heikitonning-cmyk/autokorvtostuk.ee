-- Account permissions and payroll participation remain separate. Zero is an
-- explicitly chosen time-only rate; no user or prior rate is changed here.
alter table public.payroll_employees drop constraint payroll_employees_hourly_rate_cents_check,
  add constraint payroll_employees_hourly_rate_cents_check check(hourly_rate_cents between 0 and 999999);
alter table public.payroll_entries drop constraint payroll_entries_hourly_rate_cents_check,
  add constraint payroll_entries_hourly_rate_cents_check check(hourly_rate_cents between 0 and 999999);
alter table public.payroll_rate_history drop constraint payroll_rate_history_hourly_rate_cents_check,
  add constraint payroll_rate_history_hourly_rate_cents_check check(hourly_rate_cents between 0 and 999999),
  drop constraint payroll_rate_history_previous_rate_cents_check,
  add constraint payroll_rate_history_previous_rate_cents_check check(previous_rate_cents between 0 and 999999);

alter table public.operator_clock_days
  add column payroll_state text not null default 'pending' check(payroll_state in ('pending','applied','review')),
  add column payroll_detail text,
  add column payroll_applied_at timestamptz;

-- Runs only from the already identity-checked clock RPC. It never uses an ETA.
-- A subtransaction protects the evidence: conflicts leave the actual clock
-- intact and route the record to the manager, without altering payroll.
create function private.apply_operator_clock_payroll(p_employee uuid,p_date date)
returns void language plpgsql security invoker set search_path='' as $sync$
declare
  c public.operator_clock_days%rowtype;
  wd public.work_days%rowtype;
  e public.payroll_entries%rowtype;
  n integer; sm integer; em integer; pause integer; overnight boolean;
  local_start timestamp; local_end timestamp; snapshot jsonb;
  reason text; old_flag text:=current_setting('app.work_day_write',true);
begin
  if not exists(select 1 from public.payroll_employees pe join public.users u on u.id=pe.clock_user_id
    where pe.id=p_employee and pe.active and u.id=auth.uid() and u.active and u.role in ('operator','manager')) then
    raise exception 'Puudub tööaja õigus.' using errcode='42501';
  end if;
  select * into c from public.operator_clock_days where employee_id=p_employee and work_date=p_date for update;
  if not found or c.ended_at is null or c.payroll_state<>'pending' then return; end if;
  local_start:=c.started_at at time zone 'Europe/Tallinn'; local_end:=c.ended_at at time zone 'Europe/Tallinn';
  sm:=extract(hour from local_start)::integer*60+extract(minute from local_start)::integer;
  em:=extract(hour from local_end)::integer*60+extract(minute from local_end)::integer;
  overnight:=local_end::date=p_date+1;
  if local_start::date<>p_date or local_end::date not in (p_date,p_date+1)
    or em+(case when overnight then 1440 else 0 end)-sm not between 1 and 1440 then
    reason:='Registreeritud vahemik vajab käsitsi kontrolli.';
  else
    perform pg_advisory_xact_lock(hashtextextended('work-day:'||p_date::text,0));
    select * into wd from public.work_days where work_date=p_date for update;
    perform 1 from public.payroll_entries where employee_id=p_employee and work_date=p_date order by id for update;
    select count(*) into n from public.payroll_entries where employee_id=p_employee and work_date=p_date;
    if n=1 then select * into e from public.payroll_entries where employee_id=p_employee and work_date=p_date; end if;
    if n>1 or (n=1 and (wd.id is null or e.work_day_id is distinct from wd.id or e.job_id is not null)) then
      reason:='Päeval on varasemad või mitu palgakirjet. Kontrolli neid enne muutmist.';
    elsif wd.id is null and (exists(select 1 from public.payroll_entries where work_date=p_date) or
      exists(select 1 from public.jobs where planned_date=p_date and status<>'tuhistatud')) then
      reason:='Päev sisaldab varasemaid sidumata töid või tunde. Vajab juhataja kontrolli.';
    elsif e.id is not null and e.updated_at>c.started_at then
      reason:='Palgatunde muudeti pärast tööpäeva algust. Kontrolli tegelikku aega.';
    else
      pause:=coalesce(e.break_minutes,wd.break_minutes,0);
      if em+(case when overnight then 1440 else 0 end)-sm<=pause then
        reason:='Tööaeg on olemasolevast pausist lühem.';
      else
        begin
          snapshot:=jsonb_build_object('day',case when wd.id is null then null else to_jsonb(wd) end,
            'jobs',(select coalesce(jsonb_agg(to_jsonb(j)),'[]') from public.jobs j where planned_date=p_date),
            'entries',(select coalesce(jsonb_agg(to_jsonb(pe)),'[]') from public.payroll_entries pe where work_date=p_date),
            'sites',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from public.payroll_entry_sites s join public.payroll_entries pe on pe.id=s.entry_id where pe.work_date=p_date),
            'origin','operator_clock');
          perform set_config('app.work_day_write','clock',true);
          if wd.id is null then
            insert into public.work_days(work_date,start_minute,end_minute,break_minutes,next_day)
              values(p_date,sm,em,pause,overnight) returning * into wd;
          else
            update public.work_days set revision=revision+1,updated_at=clock_timestamp() where id=wd.id returning * into wd;
          end if;
          if e.id is null then
            insert into public.payroll_entries(employee_id,work_day_id,work_date,start_minute,end_minute,break_minutes,next_day,day_time_override,note)
              values(p_employee,wd.id,p_date,sm,em,pause,overnight,true,'Töölise registreeritud tööaeg') returning * into e;
          else
            update public.payroll_entries set start_minute=sm,end_minute=em,next_day=overnight,
              break_minutes=pause,day_time_override=true where id=e.id returning * into e;
          end if;
          insert into public.work_day_revisions(request_id,work_day_id,request_hash,previous_state)
            values(gen_random_uuid(),wd.id,md5(jsonb_build_array('operator_clock',p_employee,p_date,c.started_at,c.ended_at)::text),snapshot);
          update public.operator_clock_days set payroll_state='applied',payroll_detail=null,payroll_applied_at=clock_timestamp()
            where employee_id=p_employee and work_date=p_date;
          perform set_config('app.work_day_write',coalesce(old_flag,''),true);
        exception when exclusion_violation then
          reason:='Tööaeg kattub teise päeva või tööajakirjega.';
        when others then
          reason:='Palgaarvestust ei saanud automaatselt uuendada ('||sqlstate||').';
        end;
      end if;
    end if;
  end if;
  perform set_config('app.work_day_write',coalesce(old_flag,''),true);
  if reason is not null then
    update public.operator_clock_days set payroll_state='review',payroll_detail=reason
      where employee_id=p_employee and work_date=p_date;
  end if;
end;
$sync$;
revoke all on function private.apply_operator_clock_payroll(uuid,date) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION private.guard_work_day_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare d date; old_date date; new_date date; managed boolean;
begin
  -- Only the narrowly scoped private payroll synchronizer runs privileged.
  -- A client-set GUC alone cannot grant access, and this exception never touches jobs.
  if current_setting('app.work_day_write',true)='clock'
    and current_user=pg_get_userbyid((select proowner from pg_proc where oid='private.apply_operator_clock_payroll(uuid,date)'::regprocedure))
    and tg_op in ('INSERT','UPDATE') then
    if tg_table_name in ('work_days','work_day_revisions') then return new; end if;
    if tg_table_name='payroll_entries' then
      if (tg_op='INSERT' or old.employee_id=new.employee_id)
        and exists(select 1 from public.payroll_employees e join public.operator_clock_days c on c.employee_id=e.id
          where e.id=new.employee_id and e.clock_user_id=auth.uid() and e.active
            and c.work_date=new.work_date and c.ended_at is not null and c.payroll_state='pending')
      then return new; end if;
    end if;
  end if;
  if tg_table_name='work_days' or tg_table_name='work_day_revisions' then
    if current_setting('app.work_day_write',true) is distinct from 'yes' or not coalesce(private.is_manager(),false) then
      raise exception 'Muuda päeva aegasid päeva vaates.' using errcode='23514';
    end if;
    return new;
  end if;
  if tg_table_name='jobs' then
    if tg_op<>'INSERT' then old_date:=old.planned_date; end if;
    if tg_op<>'DELETE' then new_date:=new.planned_date; end if;
  else
    if tg_op<>'INSERT' then old_date:=old.work_date; end if;
    if tg_op<>'DELETE' then new_date:=new.work_date; end if;
  end if;
  for d in select distinct x from unnest(array[old_date,new_date]) x where x is not null order by x loop
    perform pg_advisory_xact_lock(hashtextextended('work-day:'||d::text,0));
  end loop;
  if current_setting('app.work_day_write',true)='yes' and coalesce(private.is_manager(),false) then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_table_name='payroll_entries' then
    managed:=exists(select 1 from public.work_days where work_date in (old_date,new_date));
    if tg_op<>'DELETE' then managed:=managed or new.work_day_id is not null; end if;
    if tg_op<>'INSERT' then managed:=managed or old.work_day_id is not null; end if;
  else
    managed:=false;
    if tg_op='INSERT' then managed:=new.work_day_id is not null;
    elsif tg_op='UPDATE' then
      managed:=(old.work_day_id is not null or new.work_day_id is not null) and
        row(new.work_day_id,new.planned_date,new.planned_time,new.planned_end_time,new.driver_employee_id)
        is distinct from row(old.work_day_id,old.planned_date,old.planned_time,old.planned_end_time,old.driver_employee_id);
    end if;
  end if;
  if managed then raise exception 'See tööaeg kuulub ühisesse tööpäeva. Ava päeva muutmine.' using errcode='23514'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end; $function$
;

CREATE OR REPLACE FUNCTION public.save_payroll_employee_rate(p_employee_id uuid, p_expected_version timestamp with time zone, p_name text, p_active boolean, p_rate integer, p_effective_from date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare employee public.payroll_employees%rowtype; d date; next_date date; baseline integer;
 changed integer:=0; difference bigint:=0; before_sum bigint; old_history jsonb; old_entries jsonb;
 old_day_write text:=current_setting('app.work_day_write',true);
begin
 if not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
 if p_name is null or length(btrim(p_name)) not between 1 and 120 or p_active is null or p_rate is null or p_rate not between 0 and 999999 then
  raise exception 'Kontrolli töölise andmeid ja tunnihinda.' using errcode='23514';
 end if;
 if p_effective_from is not null and (p_effective_from<'2000-01-01' or p_effective_from>(now() at time zone 'Europe/Tallinn')::date) then
  raise exception 'Vali tänane või varasem kehtivuse alguskuupäev.' using errcode='23514';
 end if;
 -- Same date-lock order as day writes. Rate changes and their audit are atomic.
 for d in select distinct work_date from public.payroll_entries
  where employee_id=p_employee_id and p_effective_from is not null and work_date>=p_effective_from order by work_date loop
  perform pg_advisory_xact_lock(hashtextextended('work-day:'||d::text,0));
 end loop;
 select * into employee from public.payroll_employees where id=p_employee_id for update;
 if not found or p_expected_version is null or employee.updated_at is distinct from p_expected_version then
  raise exception 'Töölise andmeid on vahepeal muudetud. Värskenda lehte.' using errcode='P0001';
 end if;
 if p_effective_from is null and p_rate<>employee.hourly_rate_cents then
  raise exception 'Tunnihinna muutmisel vali kehtivuse algus.' using errcode='23514';
 end if;
 if p_effective_from is not null then
  select coalesce(jsonb_agg(to_jsonb(h) order by effective_from),'[]') into old_history from public.payroll_rate_history h where employee_id=p_employee_id;
  select previous_rate_cents into baseline from public.payroll_rate_history where employee_id=p_employee_id order by effective_from limit 1;
  baseline:=coalesce(baseline,employee.hourly_rate_cents);
  insert into public.payroll_rate_history(employee_id,effective_from,hourly_rate_cents,previous_rate_cents)
   values(p_employee_id,p_effective_from,p_rate,baseline)
   on conflict(employee_id,effective_from) do update set hourly_rate_cents=excluded.hourly_rate_cents,updated_at=clock_timestamp(),updated_by=auth.uid();
  select min(effective_from) into next_date from public.payroll_rate_history where employee_id=p_employee_id and effective_from>p_effective_from;
  select coalesce(jsonb_agg(to_jsonb(e) order by work_date,id),'[]'),coalesce(sum(wage_cents),0)
   into old_entries,before_sum from public.payroll_entries e
   where employee_id=p_employee_id and work_date>=p_effective_from and (next_date is null or work_date<next_date);
  perform set_config('app.work_day_write','yes',true);
  update public.payroll_entries set hourly_rate_cents=p_rate where employee_id=p_employee_id and work_date>=p_effective_from
   and (next_date is null or work_date<next_date) and hourly_rate_cents<>p_rate;
  get diagnostics changed=row_count;
  select coalesce(sum(wage_cents),0)-before_sum into difference from public.payroll_entries
   where employee_id=p_employee_id and work_date>=p_effective_from and (next_date is null or work_date<next_date);
  insert into public.payroll_rate_audit(employee_id,effective_from,hourly_rate_cents,previous_history,previous_entries)
   values(p_employee_id,p_effective_from,p_rate,old_history,old_entries);
  perform set_config('app.work_day_write',coalesce(old_day_write,''),true);
 end if;
 update public.payroll_employees set name=btrim(p_name),active=p_active,hourly_rate_cents=coalesce(
  (select hourly_rate_cents from public.payroll_rate_history where employee_id=p_employee_id and effective_from<=(now() at time zone 'Europe/Tallinn')::date order by effective_from desc limit 1),
  employee.hourly_rate_cents) where id=p_employee_id returning * into employee;
 return jsonb_build_object('id',employee.id,'updated_at',employee.updated_at,'changed_entries',changed,'difference_cents',difference,'hourly_rate_cents',employee.hourly_rate_cents);
end;$function$
;

CREATE OR REPLACE FUNCTION public.operator_clock_v1(p_action text, p_job_id uuid DEFAULT NULL::uuid, p_activity text DEFAULT 'manual'::text, p_eta_minutes integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  employee uuid; now_at timestamptz:=clock_timestamp(); today date:=(now_at at time zone 'Europe/Tallinn')::date;
  c public.operator_clock_days%rowtype; j public.jobs%rowtype;
  base text; from_coord jsonb; to_coord jsonb;
begin
  select e.id into employee from public.payroll_employees e join public.users u on u.id=e.clock_user_id
    where u.id=auth.uid() and u.active and u.role in ('operator','manager') and e.active;
  if employee is null then return jsonb_build_object('enabled',false); end if;
  perform pg_advisory_xact_lock(hashtextextended('operator-clock:'||employee::text,0));
  select * into c from public.operator_clock_days where employee_id=employee and work_date=today;
  select value->>'address' into base from public.settings where key='base_location';
  if p_action in ('start','return') and p_job_id is not null then
    select * into j from public.jobs where id=p_job_id and planned_date=today
      and status<>'tuhistatud' and driver_employee_id=employee;
    if not found then raise exception 'Töö ei ole tänaseks sulle määratud.' using errcode='42501'; end if;
  end if;
  if p_action='start' then
    if p_job_id is not null and j.status in ('tehtud','completed','vajab_jareltegevust') then
      raise exception 'See töö on juba lõpetatud.';
    end if;
    if p_job_id is null and p_activity not in ('manual','maintenance','cleaning','repair','other') then raise exception 'Vali töö liik.'; end if;
    if c.ended_at is not null or c.returned_at is not null then raise exception 'Päev on lõpetatud või tagasisõidul. Muudatuse teeb juhataja.'; end if;
    insert into public.operator_clock_days(employee_id,work_date,started_at,start_job_id,activity)
      values(employee,today,now_at,p_job_id,case when p_job_id is not null then 'job' else p_activity end)
      on conflict(employee_id,work_date) do nothing;
  elsif p_action='return' then
    if c.started_at is null or c.ended_at is not null then raise exception 'Alusta esmalt tööpäeva.'; end if;
    if nullif(btrim(base),'') is null then raise exception 'Baasi aadress puudub.'; end if;
    if p_job_id is null then raise exception 'Vali viimane objekt.'; end if;
    if exists(select 1 from public.jobs x where x.planned_date=today and x.driver_employee_id=employee
      and x.id<>j.id and x.status not in ('tuhistatud','tehtud','completed','vajab_jareltegevust')
      and (x.planned_time is null or j.planned_time is null or x.planned_time>=j.planned_time)) then
      raise exception 'Tänaseks on veel töö planeeritud. Kontrolli tööplaani.';
    end if;
    update public.operator_clock_days set returned_at=coalesce(returned_at,now_at)
      where employee_id=employee and work_date=today;
    -- Only previously verified addresses, no paid geocoding or location tracking.
    select jsonb_build_object('latitude',latitude,'longitude',longitude) into from_coord
      from public.geocode_cache where normalized_address=lower(regexp_replace(btrim(j.address),'[[:space:]]+',' ','g'));
    select jsonb_build_object('latitude',latitude,'longitude',longitude) into to_coord
      from public.geocode_cache where normalized_address=lower(regexp_replace(btrim(base),'[[:space:]]+',' ','g'));
  elsif p_action='estimate' then
    if c.returned_at is null or c.ended_at is not null or p_eta_minutes is null or p_eta_minutes not between 1 and 360
      or now_at>c.returned_at+interval '2 minutes' then raise exception 'Sõidu hinnangut ei saa salvestada.'; end if;
    update public.operator_clock_days set estimated_end_at=coalesce(estimated_end_at,returned_at+make_interval(mins=>p_eta_minutes))
      where employee_id=employee and work_date=today;
  elsif p_action='end' then
    if c.started_at is null then
      -- A previous unfinished day stays visible to the manager, never guessed.
      raise exception 'Tänast tööpäeva ei ole alustatud.';
    end if;
    update public.operator_clock_days set ended_at=coalesce(ended_at,now_at)
      where employee_id=employee and work_date=today;
    perform private.apply_operator_clock_payroll(employee,today);
  elsif p_action<>'status' then raise exception 'Tundmatu toiming.';
  end if;
  select * into c from public.operator_clock_days where employee_id=employee and work_date=today;
  return jsonb_build_object('enabled',true,'employeeId',employee,'base',base,'day',case when c.employee_id is null then null else to_jsonb(c) end,
    'from',from_coord,'to',to_coord);
end; $function$
;

