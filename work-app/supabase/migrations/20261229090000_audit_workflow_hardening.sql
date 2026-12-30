-- Audit 28.12.2026. Ei muuda ega kustuta ühtegi olemasolevat rida.
-- 1) Ootel töö saab panna ka päevale, kus tööpäev on juba olemas; juhil on päevas üks palgakirje.
-- 2) Ühe töö andmete muutmine ei puuduta enam kogu päeva palgakirjeid.
-- 3) Jätkupäev ei tekita teist arvet; mustand järgib allkirjastatud saatelehte.
-- 4) Saatelehe summa kontrollitakse andmebaasis; tööline ei saa muuta töö hinda ega aega.
-- 5) Üle südaöö kestva tööpäeva saab lõpetada.
begin;

/* ---------- 1. Ootel töö kuupäevale ---------- */
create or replace function private.place_job_on_day(p_job_id uuid,p_date date,p_plan jsonb)
returns void language plpgsql set search_path='' as $$
declare
 j public.jobs%rowtype; wd public.work_days%rowtype; e public.payroll_entries%rowtype;
 driver uuid; n integer; s integer; f integer; old_f integer; snapshot jsonb;
begin
 if auth.uid() is null or not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('work-day:'||p_date::text,0));
 select * into j from public.jobs where id=p_job_id for update;
 if not found or j.planned_date is not null then raise exception 'Kuupäevaga tööd muuda päeva vaates.' using errcode='23514'; end if;
 driver:=j.driver_employee_id;
 if driver is not null and p_plan is null then raise exception 'Juhi tööaja jaoks täida algus ja lõpp.' using errcode='23514'; end if;
 select * into wd from public.work_days where work_date=p_date for update;
 perform 1 from public.payroll_entries where work_date=p_date order by id for update;
 if exists(select 1 from public.payroll_entries where work_date=p_date and end_minute is null) then
   raise exception 'Sellel päeval on lõpetamata tööaeg. Lõpeta see enne Tunnid vaates.' using errcode='23514';
 end if;
 if exists(select 1 from public.payroll_entries where work_date=p_date and work_day_id is null group by employee_id having count(*)>1) then
   raise exception 'Sellel päeval on töölisel mitu eraldi palgakirjet. Ava päev, kontrolli tunnid ja salvesta, seejärel määra töö kuupäev.' using errcode='23514';
 end if;
 snapshot:=jsonb_build_object('operation','place_waiting_job','day',case when wd.id is null then null else to_jsonb(wd) end,'job',to_jsonb(j),
  'entries',(select coalesce(jsonb_agg(to_jsonb(x)),'[]') from public.payroll_entries x where work_date=p_date));
 perform set_config('app.work_day_write','yes',true);
 if wd.id is null then
   insert into public.work_days(work_date,start_minute,end_minute,break_minutes,next_day)
   values(p_date,coalesce((p_plan->>'start_minute')::integer,480),coalesce((p_plan->>'end_minute')::integer,900),
     coalesce((p_plan->>'break_minutes')::integer,0),coalesce((p_plan->>'next_day')::boolean,false)) returning * into wd;
 else
   update public.work_days set revision=revision+1,updated_at=clock_timestamp() where id=wd.id returning * into wd;
 end if;
 -- Varasemad üksikkirjed liidetakse päevaga ilma tunde või tasu muutmata.
 update public.payroll_entries set work_day_id=wd.id,job_id=null,day_time_override=true where work_date=p_date and work_day_id is null;
 update public.jobs set work_day_id=wd.id where planned_date=p_date and status<>'tuhistatud' and work_day_id is null;
 update public.jobs set work_day_id=wd.id,planned_date=p_date,
   start_planned=(p_date+planned_time) at time zone 'Europe/Tallinn',end_planned=(p_date+planned_end_time) at time zone 'Europe/Tallinn'
   where id=p_job_id;
 if driver is not null then
   select * into e from public.payroll_entries where work_date=p_date and employee_id=driver;
   s:=(p_plan->>'start_minute')::integer;f:=(p_plan->>'end_minute')::integer+case when (p_plan->>'next_day')::boolean then 1440 else 0 end;
   if e.id is null then
     insert into public.payroll_entries(employee_id,work_day_id,work_date,start_minute,end_minute,break_minutes,next_day,day_time_override,note)
     values(driver,wd.id,p_date,s,f%1440,(p_plan->>'break_minutes')::integer,f>=1440,true,'');
   elsif not exists(select 1 from public.operator_clock_days c where c.employee_id=driver and c.work_date=p_date and c.ended_at is not null) then
     -- Üks tasustatud vahemik päevas: laiendame, mitte ei liida teist kirjet. Tegelikku kellaaega ei muudeta.
     old_f:=e.end_minute+case when e.next_day then 1440 else 0 end;
     s:=least(s,e.start_minute);f:=greatest(f,old_f);
     if f-s>1440 then raise exception 'Juhi tööpäev läheks üle 24 tunni. Kontrolli aegu.' using errcode='23514'; end if;
     if s<>e.start_minute or f<>old_f then
       update public.payroll_entries set start_minute=s,end_minute=f%1440,next_day=f>=1440,day_time_override=true where id=e.id;
     end if;
   end if;
 end if;
 insert into public.work_day_revisions(request_id,work_day_id,request_hash,previous_state)
 values(gen_random_uuid(),wd.id,md5('place:'||p_job_id::text||':'||p_date::text),snapshot);
 perform set_config('app.work_day_write','',true);
end $$;
revoke all on function private.place_job_on_day(uuid,date,jsonb) from public,anon;
grant execute on function private.place_job_on_day(uuid,date,jsonb) to authenticated;

create or replace function public.save_waiting_jobs(p_jobs jsonb,p_expected jsonb,p_day jsonb,p_workers jsonb,p_target_date date default null,p_reason text default '')
returns void language plpgsql set search_path='' as $$
declare j jsonb; w jsonb; old_job public.jobs%rowtype; expected_version timestamptz; plan jsonb; result_id uuid;
begin
 if not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
 if jsonb_typeof(p_jobs) is distinct from 'array' or jsonb_array_length(p_jobs) not between 1 and 100 or length(p_reason)>300 then raise exception 'Kontrolli objekte ja märkuse pikkust.' using errcode='23514'; end if;
 if (select count(distinct value->>'id') from jsonb_array_elements(p_jobs))<>jsonb_array_length(p_jobs) then raise exception 'Objektid korduvad.' using errcode='23514'; end if;
 if p_target_date is not null and p_target_date not between '2000-01-01' and '2099-12-31' then raise exception 'Vali korrektne kuupäev.' using errcode='23514'; end if;
 -- Sama lukkude järjekord nagu päeva salvestamisel: päev enne töid.
 if p_target_date is not null then perform pg_advisory_xact_lock(hashtextextended('work-day:'||p_target_date::text,0)); end if;
 for j in select value from jsonb_array_elements(p_jobs) order by value->>'id' loop
  select * into old_job from public.jobs where id=(j->>'id')::uuid for update;
  if old_job.id is not null and (old_job.planned_date is not null or old_job.work_day_id is not null) then raise exception 'Kuupäevaga tööd muuda päeva vaates.' using errcode='23514'; end if;
  select (value->>'updated_at')::timestamptz into expected_version from jsonb_array_elements(p_expected->'jobs') where value->>'id'=j->>'id';
  w:=null;
  select value into w from jsonb_array_elements(p_workers) where value->>'id'=j->>'driver_employee_id';
  if p_target_date is not null and nullif(j->>'driver_employee_id','') is not null and w is null then raise exception 'Lisa juht meeskonda.' using errcode='23514'; end if;
  if w->>'is_new'='true' then raise exception 'Lisa uus tööline esmalt tööliste vaates.' using errcode='23514'; end if;
  plan:=case when w is null then null else jsonb_build_object('start_minute',w->'start_minute','end_minute',w->'end_minute','break_minutes',w->'break_minutes','next_day',w->'next_day') end;
  if nullif(btrim(j->>'address'),'') is null then raise exception 'Sisesta aadress.' using errcode='23514'; end if;
  perform private.customer_price(j->'customer_pricing',nullif(j->>'planned_time','')::time,nullif(j->>'planned_end_time','')::time);
  result_id:=public.save_simple_job((j->>'id')::uuid,expected_version,j||jsonb_build_object('planned_date',null,'driver_time_plan',plan),null,null);
  update public.jobs set customer_pricing=j->'customer_pricing',payer_name=nullif(btrim(j->>'payer_name'),''),waiting_reason=nullif(btrim(p_reason),'') where id=result_id;
  perform private.save_job_manager_note(j);
  if p_target_date is not null then perform private.place_job_on_day(result_id,p_target_date,plan); end if;
 end loop;
end $$;

/* ---------- 2. Ühe töö hind ja kontakt ---------- */
create or replace function public.save_job_details(p_job_id uuid,p_expected_updated_at timestamptz,p_patch jsonb)
returns uuid language plpgsql set search_path='' as $$
declare j public.jobs%rowtype; root uuid;
begin
 if auth.uid() is null or not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
 if jsonb_typeof(p_patch) is distinct from 'object' or jsonb_typeof(p_patch->'customer_pricing') is distinct from 'object' or length(p_patch->>'contact_phone')>50 then
  raise exception 'Kontrolli töö andmeid.' using errcode='23514'; end if;
 select * into j from public.jobs where id=p_job_id for update;
 if not found or p_expected_updated_at is null or j.updated_at is distinct from p_expected_updated_at then raise exception 'Tööd on vahepeal muudetud. Ava töö uuesti.' using errcode='P0001'; end if;
 root:=coalesce(j.continuation_root_id,j.id);
 if j.status='tuhistatud' then raise exception 'Tühistatud tööd ei saa muuta.' using errcode='23514'; end if;
 if exists(select 1 from public.job_delivery_sheets where job_id=root) or exists(select 1 from public.job_invoices where job_id=root and status<>'draft') then
  raise exception 'Saateleht on salvestatud või arve esitatud. Hinda ja kontakti ei saa enam muuta.' using errcode='23514'; end if;
 update public.jobs set customer_pricing=p_patch->'customer_pricing',
  contact_phone=case when p_patch ? 'contact_phone' then nullif(btrim(p_patch->>'contact_phone'),'') else contact_phone end,
  payer_name=case when p_patch ? 'payer_name' then nullif(btrim(p_patch->>'payer_name'),'') else payer_name end where id=p_job_id;
 perform private.save_job_manager_note(p_patch||jsonb_build_object('id',p_job_id));
 return p_job_id;
end $$;
revoke all on function public.save_job_details(uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.save_job_details(uuid,timestamptz,jsonb) to authenticated;

/* ---------- 3. Arved ---------- */
create or replace function private.track_completed_job_invoice()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.customer_pricing->'non_billable'='true'::jsonb then return new; end if;
  -- Mitmepäevasel tööl on üks saateleht ja üks arve algse töö juures.
  if new.continuation_root_id is null and new.status in ('completed','tehtud','vajab_jareltegevust') and
    (tg_op='INSERT' or old.status not in ('completed','tehtud','vajab_jareltegevust') or old.customer_pricing->'non_billable'='true'::jsonb) then
    insert into public.job_invoices(job_id) values(new.id) on conflict(job_id) do nothing;
  end if;
  if tg_op='UPDATE' and new.estimated_total is distinct from old.estimated_total then
    update public.job_invoices set amount_cents=round(new.estimated_total*100)::bigint
      where job_id=new.id and status='draft' and not amount_override
        and amount_cents is distinct from round(new.estimated_total*100)::bigint;
  end if;
  return new;
end $$;

create or replace function public.activate_job_invoice(p_job_id uuid)
returns jsonb language plpgsql set search_path='' as $$
declare invoice public.job_invoices%rowtype; root uuid;
begin
  if not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
  select coalesce(continuation_root_id,id) into root from public.jobs where id=p_job_id;
  perform 1 from public.jobs where id=root for update;
  insert into public.job_invoices(job_id) values(root) on conflict(job_id) do nothing;
  select * into invoice from public.job_invoices where job_id=root;
  return to_jsonb(invoice);
end $$;

create or replace function private.invoice_signed_total()
returns trigger language plpgsql set search_path='' as $$
declare total bigint;
begin
 -- Ka esitatud arve mustandiks tagasi võtmisel kehtib saatelehe, mitte plaani summa.
 if not new.amount_override and (tg_op='INSERT' or old.status='draft' or new.status='draft') then
   select (snapshot->>'total')::bigint into total from public.job_delivery_sheets where job_id=new.job_id;
   if total is not null then new.amount_cents:=total; end if;
 end if;
 return new;
end $$;

/* ---------- 4. Saatelehe summa ja tööliste õigused ---------- */
create or replace function private.verify_sheet_total()
returns trigger language plpgsql security definer set search_path='' as $$
declare d jsonb; p jsonb; agreed jsonb; k text; total numeric; mins integer; sum_total numeric:=0; days jsonb; fixed boolean;
begin
 days:=case when new.snapshot->>'version'='2' then new.snapshot->'days' else jsonb_build_array(new.snapshot) end;
 for d in select value from jsonb_array_elements(days) loop
  p:=d->'pricing';
  if jsonb_typeof(p) is distinct from 'object' or (d->>'jobId') is null then raise exception 'Saatelehelt puudub hinnaarvestus.' using errcode='23514'; end if;
  if jsonb_array_length(days)=1 and new.snapshot->>'version'<>'2' and (d->>'jobId')::uuid<>new.job_id then raise exception 'Saateleht kuulub teisele tööle.' using errcode='23514'; end if;
  select customer_pricing into agreed from public.jobs where id=(d->>'jobId')::uuid;
  if agreed is not null then
   foreach k in array array['lift_enabled','lift_rate','driver_rate','operator_rate','helper_rate','helper_count','drive_rate','km_rate','minimum','adjustment','work_rows','billing_mode'] loop
    if p->k is distinct from agreed->k then raise exception 'Töö hind on muutunud või ei vasta kokkuleppele. Ava uus eelvaade.' using errcode='23514'; end if;
   end loop;
   if coalesce(p->'non_billable','false'::jsonb) is distinct from coalesce(agreed->'non_billable','false'::jsonb) then raise exception 'Töö hinnastus on muutunud. Ava uus eelvaade.' using errcode='23514'; end if;
   fixed:=coalesce(agreed->>'billing_mode',case when agreed->'lift_enabled'='false'::jsonb and agreed->>'agreed_total' is not null then 'fixed' else 'hourly' end)='fixed';
   if fixed and p->'agreed_total' is distinct from agreed->'agreed_total' then raise exception 'Kokkuleppehind on muutunud. Ava uus eelvaade.' using errcode='23514'; end if;
   if not fixed and p->>'agreed_total' is not null then raise exception 'Tunnitöö summa peab tulema tegelikust ajast.' using errcode='23514'; end if;
  elsif not coalesce((select private.is_manager()),false) and p->>'agreed_total' is not null and p->'lift_enabled'='true'::jsonb then
   raise exception 'Kokkuleppehinna kinnitab juhataja.' using errcode='23514';
  end if;
  if p->'non_billable' is distinct from 'true'::jsonb then
   mins:=(extract(epoch from (d#>>'{input,end}')::time)-extract(epoch from (d#>>'{input,start}')::time))::integer/60+case when (d#>>'{input,nextDay}')::boolean then 1440 else 0 end;
   if mins is null or mins not between 1 and 1440 or (d->>'minutes')::integer is distinct from mins
    or (p->>'billed_minutes')::integer is distinct from mins or (p->>'operator_minutes')::integer is distinct from mins or (p->>'helper_minutes')::integer is distinct from mins then
    raise exception 'Saatelehe tööaeg ei klapi hinnaga. Ava uus eelvaade.' using errcode='23514'; end if;
  end if;
  total:=(private.customer_price(p,null,null)->>'total')::numeric;
  if total is null or total is distinct from (d->>'total')::numeric then raise exception 'Saatelehe summa ei klapi arvestusega. Ava uus eelvaade.' using errcode='23514'; end if;
  sum_total:=sum_total+total;
 end loop;
 if sum_total is distinct from (new.snapshot->>'total')::numeric then raise exception 'Saatelehe kogusumma ei klapi. Ava uus eelvaade.' using errcode='23514'; end if;
 return new;
end $$;
revoke all on function private.verify_sheet_total() from public,anon,authenticated;
drop trigger if exists verify_sheet_total on public.job_delivery_sheets;
create trigger verify_sheet_total before insert on public.job_delivery_sheets for each row execute function private.verify_sheet_total();

-- Otse andmebaasi poole pöörduv tööline saab muuta ainult töö tegemise välju.
create or replace function private.guard_operator_job_update()
returns trigger language plpgsql set search_path='' as $$
declare allowed text[]:=array['status','completed_at','actual_start','actual_end','actual_km','helper_used','helper_hours','extra_work_description',
 'operator_note','customer_confirmation','billing_confirmed','actual_total','actual_operator_work_hours','actual_operator_work_surcharge','invoice_status','updated_at'];
begin
 if current_user='authenticated' and not coalesce(private.is_manager(),false)
  and (to_jsonb(new)-allowed) is distinct from (to_jsonb(old)-allowed) then
  raise exception 'Töö andmeid ja hinda muudab juhataja.' using errcode='42501';
 end if;
 return new;
end $$;
revoke all on function private.guard_operator_job_update() from public,anon,authenticated;
drop trigger if exists aa_guard_operator_job_update on public.jobs;
create trigger aa_guard_operator_job_update before update on public.jobs for each row execute function private.guard_operator_job_update();

/* ---------- 5. Tööpäev üle südaöö ---------- */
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
  -- Üle südaöö kestev vahetus: tänast rida veel ei ole, eilne on lõpetamata ja algas kuni 14 h tagasi.
  if c.employee_id is null and p_action in ('status','return','estimate','end') then
    select * into c from public.operator_clock_days where employee_id=employee and work_date=today-1
      and ended_at is null and started_at>now_at-interval '14 hours';
    if found then today:=today-1; end if;
  end if;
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
end; $function$;

commit;
notify pgrst,'reload schema';
