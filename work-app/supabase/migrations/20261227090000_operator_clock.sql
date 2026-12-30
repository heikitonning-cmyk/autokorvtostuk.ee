-- Worker clock evidence. Payroll stays in the canonical day editor; approval
-- imports these times into the existing entry rather than adding another wage.
alter table public.payroll_employees add column clock_user_id uuid unique references public.users(id) on delete set null;
-- Only unambiguous active account/employee matches; future mappings are manager-owned.
update public.payroll_employees e set clock_user_id=u.id from public.users u
where u.active and u.role='operator' and e.active
  and lower(btrim(u.name))=lower(btrim(e.name))
  and (select count(*) from public.users x where x.active and x.role='operator' and lower(btrim(x.name))=lower(btrim(e.name)))=1
  and (select count(*) from public.payroll_employees x where x.active and lower(btrim(x.name))=lower(btrim(u.name)))=1;

create table public.operator_clock_days (
  employee_id uuid not null references public.payroll_employees(id),
  work_date date not null,
  started_at timestamptz not null,
  start_job_id uuid references public.jobs(id) on delete set null,
  activity text not null check(activity in ('job','manual','maintenance','cleaning','repair','other')),
  returned_at timestamptz,
  estimated_end_at timestamptz,
  ended_at timestamptz,
  primary key(employee_id,work_date),
  check (returned_at is null or returned_at>=started_at),
  check (estimated_end_at is null or (returned_at is not null and estimated_end_at>=returned_at)),
  check (ended_at is null or ended_at>=started_at)
);
alter table public.operator_clock_days enable row level security;
revoke all on public.operator_clock_days from public,anon,authenticated;
grant select on public.operator_clock_days to authenticated;
create policy "manager reads clock evidence" on public.operator_clock_days for select to authenticated using ((select private.is_manager()));

create function public.operator_clock_v1(p_action text, p_job_id uuid default null, p_activity text default 'manual', p_eta_minutes integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  employee uuid; now_at timestamptz:=clock_timestamp(); today date:=(now_at at time zone 'Europe/Tallinn')::date;
  c public.operator_clock_days%rowtype; j public.jobs%rowtype;
  base text; from_coord jsonb; to_coord jsonb;
begin
  select e.id into employee from public.payroll_employees e join public.users u on u.id=e.clock_user_id
    where u.id=auth.uid() and u.active and u.role='operator' and e.active;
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
  elsif p_action<>'status' then raise exception 'Tundmatu toiming.';
  end if;
  select * into c from public.operator_clock_days where employee_id=employee and work_date=today;
  return jsonb_build_object('enabled',true,'employeeId',employee,'base',base,'day',case when c.employee_id is null then null else to_jsonb(c) end,
    'from',from_coord,'to',to_coord);
end; $$;
revoke all on function public.operator_clock_v1(text,uuid,text,integer) from public,anon;
grant execute on function public.operator_clock_v1(text,uuid,text,integer) to authenticated;
