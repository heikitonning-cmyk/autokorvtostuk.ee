-- Undated crew plans remain estimates; dating a job creates one wage row per assigned employee.
create or replace function private.place_job_on_day(p_job_id uuid,p_date date,p_plan jsonb)
returns void language plpgsql set search_path='' as $$
declare
 j public.jobs%rowtype; wd public.work_days%rowtype; e public.payroll_entries%rowtype;
 driver uuid; person uuid; worker_plan jsonb; team_plans jsonb; initial_plan jsonb; n integer; s integer; f integer; old_f integer; snapshot jsonb;
begin
 if auth.uid() is null or not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('work-day:'||p_date::text,0));
 select * into j from public.jobs where id=p_job_id for update;
 if not found or j.planned_date is not null then raise exception 'Kuupäevaga tööd muuda päeva vaates.' using errcode='23514'; end if;
 driver:=j.driver_employee_id;
 team_plans:=coalesce(j.customer_pricing->'team_time_plans','{}'::jsonb);
 initial_plan:=coalesce(p_plan,(select value from jsonb_each(team_plans) order by key limit 1));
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
   values(p_date,coalesce((initial_plan->>'start_minute')::integer,480),coalesce((initial_plan->>'end_minute')::integer,900),
     coalesce((initial_plan->>'break_minutes')::integer,0),coalesce((initial_plan->>'next_day')::boolean,false)) returning * into wd;
 else
   update public.work_days set revision=revision+1,updated_at=clock_timestamp() where id=wd.id returning * into wd;
 end if;
 -- Varasemad üksikkirjed liidetakse päevaga ilma tunde või tasu muutmata.
 update public.payroll_entries set work_day_id=wd.id,job_id=null,day_time_override=true where work_date=p_date and work_day_id is null;
 update public.jobs set work_day_id=wd.id where planned_date=p_date and status<>'tuhistatud' and work_day_id is null;
 update public.jobs set work_day_id=wd.id,planned_date=p_date,
   start_planned=(p_date+planned_time) at time zone 'Europe/Tallinn',end_planned=(p_date+planned_end_time) at time zone 'Europe/Tallinn'
   where id=p_job_id;
 for person,worker_plan in
   select driver,p_plan where driver is not null
   union all select key::uuid,value from jsonb_each(team_plans) where key::uuid is distinct from driver and coalesce(j.customer_pricing->'team_ids','[]'::jsonb)?key
 loop
   select * into e from public.payroll_entries where work_date=p_date and employee_id=person;
   s:=(worker_plan->>'start_minute')::integer;f:=(worker_plan->>'end_minute')::integer+case when (worker_plan->>'next_day')::boolean then 1440 else 0 end;
   if e.id is null then
     insert into public.payroll_entries(employee_id,work_day_id,work_date,start_minute,end_minute,break_minutes,next_day,day_time_override,note)
     values(person,wd.id,p_date,s,f%1440,(worker_plan->>'break_minutes')::integer,f>=1440,true,'');
   elsif not exists(select 1 from public.operator_clock_days c where c.employee_id=person and c.work_date=p_date and c.ended_at is not null) then
     -- Üks tasustatud vahemik päevas: laiendame, mitte ei liida teist kirjet. Tegelikku kellaaega ei muudeta.
     old_f:=e.end_minute+case when e.next_day then 1440 else 0 end;
     s:=least(s,e.start_minute);f:=greatest(f,old_f);
     if f-s>1440 then raise exception 'Töölise tööpäev läheks üle 24 tunni. Kontrolli aegu.' using errcode='23514'; end if;
     if s<>e.start_minute or f<>old_f then
       update public.payroll_entries set start_minute=s,end_minute=f%1440,next_day=f>=1440,day_time_override=true where id=e.id;
     end if;
   end if;
 end loop;
 update public.jobs set customer_pricing=customer_pricing-'team_time_plans' where id=p_job_id and customer_pricing?'team_time_plans';
 insert into public.work_day_revisions(request_id,work_day_id,request_hash,previous_state)
 values(gen_random_uuid(),wd.id,md5('place:'||p_job_id::text||':'||p_date::text),snapshot);
 perform set_config('app.work_day_write','',true);
end $$;
revoke all on function private.place_job_on_day(uuid,date,jsonb) from public,anon;
grant execute on function private.place_job_on_day(uuid,date,jsonb) to authenticated;

create or replace function public.save_waiting_jobs(p_jobs jsonb,p_expected jsonb,p_day jsonb,p_workers jsonb,p_target_date date default null,p_reason text default '')
returns void language plpgsql set search_path='' as $$
declare j jsonb; w jsonb; old_job public.jobs%rowtype; expected_version timestamptz; plan jsonb; result_id uuid; member text; crew_plans jsonb; member_plan jsonb; sm integer; em integer; pause integer; span integer;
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
  crew_plans:='{}'::jsonb;
  for member in select distinct value from jsonb_array_elements_text(coalesce(j->'customer_pricing'->'team_ids','[]'::jsonb)) where value is distinct from nullif(j->>'driver_employee_id','') loop
    if not exists(select 1 from public.payroll_employees where id=member::uuid and active) and not (coalesce(old_job.customer_pricing->'team_ids','[]'::jsonb)?member) then raise exception 'Tööline puudub või on arhiveeritud.' using errcode='23514'; end if;
    member_plan:=null;
    select value into member_plan from jsonb_array_elements(p_workers) where value->>'id'=member;
    if member_plan is null then
      if p_target_date is not null then raise exception 'Täida kõigi objekti tööliste algus ja lõpp.' using errcode='23514'; end if;
      continue;
    end if;
    sm:=(member_plan->>'start_minute')::integer; em:=(member_plan->>'end_minute')::integer; pause:=(member_plan->>'break_minutes')::integer;
    span:=em+(case when (member_plan->>'next_day')::boolean then 1440 else 0 end)-sm;
    if sm is null or em is null or pause is null or jsonb_typeof(member_plan->'next_day') is distinct from 'boolean' or sm not between 0 and 1439 or em not between 0 and 1439 or pause<0 or span-pause not between 1 and 1440 or span>1440 then raise exception 'Kontrolli töölise tööaega ja pausi.' using errcode='23514'; end if;
    crew_plans:=crew_plans||jsonb_build_object(member,jsonb_build_object('start_minute',sm,'end_minute',em,'break_minutes',pause,'next_day',member_plan->'next_day'));
  end loop;
  j:=jsonb_set(j,'{customer_pricing,team_time_plans}',crew_plans,true);
  if nullif(btrim(j->>'address'),'') is null then raise exception 'Sisesta aadress.' using errcode='23514'; end if;
  perform private.customer_price(j->'customer_pricing',nullif(j->>'planned_time','')::time,nullif(j->>'planned_end_time','')::time);
  result_id:=public.save_simple_job((j->>'id')::uuid,expected_version,j||jsonb_build_object('planned_date',null,'driver_time_plan',plan),null,null);
  update public.jobs set customer_pricing=j->'customer_pricing',payer_name=nullif(btrim(j->>'payer_name'),''),waiting_reason=nullif(btrim(p_reason),'') where id=result_id;
  perform private.save_job_manager_note(j);
  if p_target_date is not null then perform private.place_job_on_day(result_id,p_target_date,plan); end if;
 end loop;
end $$;

