-- Continue a completed workday without rewriting its first start or creating
-- another payroll row. Closed intervals are retained as audit evidence.
alter table public.operator_clock_days
  add column resume_break_minutes integer not null default 0 check(resume_break_minutes between 0 and 1440),
  add column applied_resume_break_minutes integer not null default 0 check(applied_resume_break_minutes between 0 and resume_break_minutes),
  add column resume_history jsonb not null default '[]'::jsonb check(jsonb_typeof(resume_history)='array');

create function private.resume_operator_clock(p_employee uuid,p_date date,p_now timestamptz,p_job_id uuid default null)
returns void language plpgsql security invoker set search_path='' as $$
declare c public.operator_clock_days%rowtype; gap integer;
begin
  if not exists(select 1 from public.payroll_employees pe join public.users u on u.id=pe.clock_user_id
    where pe.id=p_employee and pe.active and u.id=auth.uid() and u.active and u.role in ('operator','manager')) then
    raise exception 'Puudub tööaja õigus.' using errcode='42501';
  end if;
  select * into c from public.operator_clock_days where employee_id=p_employee and work_date=p_date for update;
  if not found then raise exception 'Alusta esmalt tööpäeva.'; end if;
  -- Duplicate taps are harmless; an already resumed day stays active.
  if c.ended_at is null then return; end if;
  if p_now is null or p_now<c.ended_at or (p_now at time zone 'Europe/Tallinn')::date<>p_date then
    raise exception 'Jätkata saab sama päeva tööaega.';
  end if;
  -- Match the minute-based payroll clock; unpaid gap only since the last close.
  gap:=greatest(0,extract(epoch from (
    date_trunc('minute',p_now at time zone 'Europe/Tallinn')-
    date_trunc('minute',c.ended_at at time zone 'Europe/Tallinn')
  ))::integer/60);
  update public.operator_clock_days set
    resume_history=resume_history||jsonb_build_array(jsonb_build_object(
      'ended_at',c.ended_at,'resumed_at',p_now,'resume_job_id',p_job_id,
      'returned_at',c.returned_at,'estimated_end_at',c.estimated_end_at,
      'payroll_state',c.payroll_state,'gap_minutes',gap)),
    resume_break_minutes=resume_break_minutes+gap,
    ended_at=null,returned_at=null,estimated_end_at=null,
    payroll_state='pending',payroll_detail=null
  where employee_id=p_employee and work_date=p_date;
end;
$$;
revoke all on function private.resume_operator_clock(uuid,date,timestamptz,uuid) from public,anon,authenticated;

create or replace function private.apply_operator_clock_payroll(p_employee uuid,p_date date)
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
    elsif c.payroll_applied_at is not null and n<>1 then
      reason:='Varasemat automaatselt arvestatud palgakirjet ei leitud. Kontrolli enne uuesti arvestamist.';
    elsif e.id is not null and e.updated_at>greatest(c.started_at,coalesce(c.payroll_applied_at,c.started_at)) then
      reason:='Palgatunde muudeti pärast tööpäeva algust. Kontrolli tegelikku aega.';
    else
      pause:=coalesce(e.break_minutes,wd.break_minutes,0)+c.resume_break_minutes-c.applied_resume_break_minutes;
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
          update public.operator_clock_days set payroll_state='applied',payroll_detail=null,payroll_applied_at=clock_timestamp(),applied_resume_break_minutes=c.resume_break_minutes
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
  if p_action in ('start','resume','return') and p_job_id is not null then
    select * into j from public.jobs where id=p_job_id and planned_date=today
      and status<>'tuhistatud' and driver_employee_id=employee;
    if not found then raise exception 'Töö ei ole tänaseks sulle määratud.' using errcode='42501'; end if;
  end if;
  if p_action='start' then
    if p_job_id is not null and j.status in ('tehtud','completed','vajab_jareltegevust') then
      raise exception 'See töö on juba lõpetatud.';
    end if;
    if p_job_id is null and p_activity not in ('manual','maintenance','cleaning','repair','other') then raise exception 'Vali töö liik.'; end if;
    if c.ended_at is not null or c.returned_at is not null then raise exception 'Päev on lõpetatud või tagasisõidul. Kasuta jätkamise nuppu.'; end if;
    insert into public.operator_clock_days(employee_id,work_date,started_at,start_job_id,activity)
      values(employee,today,now_at,p_job_id,case when p_job_id is not null then 'job' else p_activity end)
      on conflict(employee_id,work_date) do nothing;
  elsif p_action='resume' then
    if p_job_id is not null and j.status in ('tehtud','completed','vajab_jareltegevust') then
      raise exception 'See töö on juba lõpetatud.';
    end if;
    perform private.resume_operator_clock(employee,today,now_at,p_job_id);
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

