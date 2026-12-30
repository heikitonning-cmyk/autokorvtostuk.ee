-- Optional no-charge visit flag in existing pricing JSON. Existing records are unchanged.
CREATE OR REPLACE FUNCTION public.save_work_day(p_request_id uuid, p_date date, p_expected jsonb, p_day jsonb, p_jobs jsonb, p_workers jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  wd public.work_days%rowtype; previous public.work_day_revisions%rowtype;
  j jsonb; w jsonb; old_job public.jobs%rowtype; kept public.payroll_entries%rowtype;
  job_id uuid; worker_id uuid; v_site_id uuid; v_customer_id uuid; driver_id uuid;
  job_start time; job_end time; current_jobs jsonb; current_entries jsonb; snapshot jsonb;
  request_hash text:=md5(jsonb_build_array(p_date,p_expected,p_day,p_jobs,p_workers)::text);
  worker_ids uuid[]; entry_sites uuid[]; start_value integer; end_value integer; break_value integer; next_value boolean;
begin
  if not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
  if p_request_id is null or p_date is null or p_date not between '2000-01-01' and '2099-12-31' or
    jsonb_typeof(p_day) is distinct from 'object' or jsonb_typeof(p_expected) is distinct from 'object' or
    jsonb_typeof(p_jobs) is distinct from 'array' or jsonb_typeof(p_workers) is distinct from 'array' then
    raise exception 'Päeva andmed ei ole korrektsed.' using errcode='23514';
  end if;
  if jsonb_array_length(p_jobs)>100 or jsonb_array_length(p_workers)>100 then raise exception 'Päevas võib olla kuni 100 objekti ja töölist.' using errcode='23514'; end if;
  perform pg_advisory_xact_lock(hashtextextended('work-day:'||p_date::text,0));
  select * into previous from public.work_day_revisions where request_id=p_request_id;
  if found then
    if previous.request_hash=request_hash then return previous.work_day_id; end if;
    raise exception 'See salvestus on juba tehtud. Ava päev uuesti.' using errcode='P0001';
  end if;
  select * into wd from public.work_days where work_date=p_date for update;
  if coalesce(wd.revision,0) is distinct from (p_expected->>'revision')::integer then
    raise exception 'Päeva on vahepeal muudetud. Ava päev uuesti.' using errcode='P0001';
  end if;
  -- Lock the complete date, not just the rows supplied by a potentially stale client.
  perform 1 from public.jobs where planned_date=p_date and status<>'tuhistatud' order by id for update;
  perform 1 from public.payroll_entries where work_date=p_date order by id for update;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at) order by id),'[]') into current_jobs
    from public.jobs where planned_date=p_date and status<>'tuhistatud';
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at) order by id),'[]') into current_entries
    from public.payroll_entries where work_date=p_date;
  -- Compare timestamps as timestamptz so equivalent +00:00 / Z encodings match.
  if exists(select 1 from jsonb_to_recordset(current_jobs) as c(id uuid,updated_at timestamptz)
      full join jsonb_to_recordset(p_expected->'jobs') as e(id uuid,updated_at timestamptz) using(id)
      where c.updated_at is distinct from e.updated_at) or
    exists(select 1 from jsonb_to_recordset(current_entries) as c(id uuid,updated_at timestamptz)
      full join jsonb_to_recordset(p_expected->'entries') as e(id uuid,updated_at timestamptz) using(id)
      where c.updated_at is distinct from e.updated_at) or
    jsonb_typeof(p_expected->'jobs') is distinct from 'array' or jsonb_typeof(p_expected->'entries') is distinct from 'array' then
    raise exception 'Päeva tööd või tunnid on vahepeal muutunud. Ava päev uuesti.' using errcode='P0001';
  end if;
  if exists(select 1 from public.payroll_entries where work_date=p_date and end_minute is null) then
    raise exception 'Lõpeta esmalt selle päeva käimasolevad tööajad.' using errcode='23514';
  end if;
  if exists(select 1 from public.payroll_entries e join public.jobs j on j.id=e.job_id
    where (j.planned_date=p_date and e.work_date<>p_date) or (e.work_date=p_date and j.planned_date is distinct from p_date)) then
    raise exception 'Varasema töö ja palgakirje kuupäevad erinevad. Paranda kõigepealt üksikkirje kuupäev.' using errcode='23514';
  end if;
  if exists(select 1 from public.payroll_entries where work_date=p_date group by employee_id having count(distinct hourly_rate_cents)>1) then
    raise exception 'Samal töölisel on sel päeval erinevad tunnihinnad. Neid ei saa üheks päevakirjeks ühendada.' using errcode='23514';
  end if;
  if exists(select 1 from public.jobs where planned_date=p_date and status<>'tuhistatud'
    and id not in (select (value->>'id')::uuid from jsonb_array_elements(p_jobs))) or
    (select count(distinct value->>'id') from jsonb_array_elements(p_jobs))<>jsonb_array_length(p_jobs) or
    (select count(distinct value->>'id') from jsonb_array_elements(p_workers))<>jsonb_array_length(p_workers) then
    raise exception 'Päeva objektide või tööliste nimekiri ei ole täielik.' using errcode='23514';
  end if;
  select coalesce(array_agg((value->>'id')::uuid),'{}'::uuid[]) into worker_ids from jsonb_array_elements(p_workers);
  snapshot:=jsonb_build_object('day',to_jsonb(wd),'jobs',(select coalesce(jsonb_agg(to_jsonb(snapshot_job)),'[]') from public.jobs snapshot_job where planned_date=p_date),
    'entries',(select coalesce(jsonb_agg(to_jsonb(e)),'[]') from public.payroll_entries e where work_date=p_date),
    'sites',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from public.payroll_entry_sites s join public.payroll_entries e on e.id=s.entry_id where e.work_date=p_date));
  perform set_config('app.work_day_write','yes',true);
  if wd.id is null then
    insert into public.work_days(work_date,start_minute,end_minute,break_minutes,next_day)
      values(p_date,(p_day->>'start_minute')::integer,(p_day->>'end_minute')::integer,(p_day->>'break_minutes')::integer,(p_day->>'next_day')::boolean) returning * into wd;
  else
    update public.work_days set start_minute=(p_day->>'start_minute')::integer,end_minute=(p_day->>'end_minute')::integer,
      break_minutes=(p_day->>'break_minutes')::integer,next_day=(p_day->>'next_day')::boolean,revision=revision+1,updated_at=clock_timestamp()
      where id=wd.id returning * into wd;
  end if;
  for w in select value from jsonb_array_elements(p_workers) loop
    worker_id:=(w->>'id')::uuid;
    if coalesce((w->>'is_new')::boolean,false) then
      insert into public.payroll_employees(id,name,hourly_rate_cents) values(worker_id,btrim(w->>'name'),(w->>'hourly_rate_cents')::integer);
    elsif not exists(select 1 from public.payroll_employees where id=worker_id and
      (active or exists(select 1 from public.payroll_entries where employee_id=worker_id and work_date=p_date))) then
      raise exception 'Tööline puudub või on arhiveeritud.' using errcode='23514';
    end if;
  end loop;
  for j in select value from jsonb_array_elements(p_jobs) loop
    job_id:=(j->>'id')::uuid; v_site_id:=nullif(j->>'site_id','')::uuid; driver_id:=nullif(j->>'driver_employee_id','')::uuid;
    select * into old_job from public.jobs where id=job_id for update;
    if old_job.id is not null and (old_job.planned_date is distinct from p_date or old_job.status='tuhistatud') then
      raise exception 'Objekt kuulub teisele päevale või on tühistatud.' using errcode='23514';
    end if;
    if nullif(btrim(j->>'address'),'') is null or length(j->>'address')>500 or length(j->>'description')>2000 or length(j->>'contact_phone')>50 then
      raise exception 'Sisesta objekti aadress ja kontrolli väljade pikkust.' using errcode='23514';
    end if;
    job_start:=nullif(j->>'planned_time','')::time; job_end:=case when j->'customer_pricing'->'non_billable'='true'::jsonb then null else nullif(j->>'planned_end_time','')::time end;
    if job_start='24:00'::time or job_end='24:00'::time or (job_end is not null and (job_start is null or job_end<=job_start)) then
      raise exception 'Objekti lõpp peab olema sama päeva algusest hilisem.' using errcode='23514';
    end if;
    if driver_id is not null and not (driver_id=any(worker_ids)) then raise exception 'Lisa juht ka päeva meeskonda.' using errcode='23514'; end if;
    v_customer_id:=old_job.customer_id;
    if v_site_id is not null then
      select customer_sites.customer_id into v_customer_id from public.customer_sites where id=v_site_id and (active or old_job.site_id=v_site_id);
      if not found then raise exception 'Salvestatud aadress puudub või on arhiveeritud.' using errcode='23514'; end if;
    end if;
    if old_job.id is null then
      insert into public.jobs(id,work_day_id,address,object_name,description,contact_phone,driver_employee_id,site_id,customer_id,
        planned_date,planned_time,planned_end_time,start_planned,end_planned,status,created_by,dispatch_managed)
      values(job_id,wd.id,btrim(j->>'address'),btrim(j->>'address'),nullif(btrim(j->>'description'),''),nullif(btrim(j->>'contact_phone'),''),driver_id,v_site_id,v_customer_id,
        p_date,job_start,job_end,(p_date+job_start) at time zone 'Europe/Tallinn',(p_date+job_end) at time zone 'Europe/Tallinn','kinnitatud',auth.uid(),true);
    else
      update public.jobs set work_day_id=wd.id,address=btrim(j->>'address'),object_name=btrim(j->>'address'),description=nullif(btrim(j->>'description'),''),
        contact_phone=nullif(btrim(j->>'contact_phone'),''),driver_employee_id=driver_id,site_id=v_site_id,customer_id=v_customer_id,
        planned_time=job_start,planned_end_time=job_end,start_planned=(p_date+job_start) at time zone 'Europe/Tallinn',
        end_planned=(p_date+job_end) at time zone 'Europe/Tallinn',dispatch_managed=true where id=job_id;
    end if;
  end loop;
  delete from public.payroll_entries where work_date=p_date and not(employee_id=any(worker_ids));
  for w in select value from jsonb_array_elements(p_workers) loop
    worker_id:=(w->>'id')::uuid;
    select * into kept from public.payroll_entries where work_date=p_date and employee_id=worker_id order by created_at,id limit 1;
    select coalesce(array_agg(distinct s.site_id),'{}'::uuid[]) into entry_sites from public.payroll_entry_sites s
      join public.payroll_entries e on e.id=s.entry_id where e.work_date=p_date and e.employee_id=worker_id;
    delete from public.payroll_entries where work_date=p_date and employee_id=worker_id and id<>kept.id;
    if coalesce((w->>'override')::boolean,false) then
      start_value:=(w->>'start_minute')::integer; end_value:=(w->>'end_minute')::integer;
      break_value:=(w->>'break_minutes')::integer; next_value:=(w->>'next_day')::boolean;
    else
      start_value:=wd.start_minute; end_value:=wd.end_minute; break_value:=wd.break_minutes; next_value:=wd.next_day;
    end if;
    if kept.id is null then
      insert into public.payroll_entries(employee_id,work_day_id,work_date,start_minute,end_minute,break_minutes,next_day,day_time_override,note)
      values(worker_id,wd.id,p_date,start_value,end_value,break_value,next_value,coalesce((w->>'override')::boolean,false),'') returning * into kept;
    else
      update public.payroll_entries set work_day_id=wd.id,job_id=null,start_minute=start_value,end_minute=end_value,
        break_minutes=break_value,next_day=next_value,day_time_override=coalesce((w->>'override')::boolean,false) where id=kept.id;
    end if;
    insert into public.payroll_entry_sites(entry_id,site_id) select kept.id,s from unnest(entry_sites) s on conflict do nothing;
  end loop;
  insert into public.work_day_revisions(request_id,work_day_id,request_hash,previous_state) values(p_request_id,wd.id,request_hash,snapshot);
  perform set_config('app.work_day_write','',true);
  return wd.id;
end; $function$;

CREATE OR REPLACE FUNCTION private.customer_price(p jsonb, p_start time without time zone, p_end time without time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare
  k text; n numeric; duration numeric; minutes numeric;
  lift numeric; driver numeric; operator_work numeric; helper numeric; drive numeric; distance numeric;
  base numeric; calculated numeric; total numeric;
begin
  if p ? 'non_billable' and jsonb_typeof(p->'non_billable') is distinct from 'boolean' then raise exception 'Kontrolli tühisõidu valikut.' using errcode='23514'; end if;
  if p->'non_billable'='true'::jsonb then return jsonb_build_object('actualMinutes',null,'minutes',null,'lift',0,'driver',0,'operator',0,'helper',0,'drive',0,'distance',0,'minimumTopUp',0,'calculated',0,'total',0); end if;
  if jsonb_typeof(p) is distinct from 'object' or p->'version' is distinct from '1'::jsonb
    or jsonb_typeof(p->'lift_enabled') is distinct from 'boolean' or jsonb_typeof(p->'operator_work') is distinct from 'boolean' then
    raise exception 'Kontrolli objekti hinnastamist.' using errcode='23514';
  end if;
  foreach k in array array['lift_rate','driver_rate','operator_rate','helper_rate','drive_rate','km_rate','minimum','helper_count','drive_minutes','km','adjustment'] loop
    if jsonb_typeof(p->k) is distinct from 'number' then raise exception 'Hinnast puudub korrektne väli: %',k using errcode='23514'; end if;
    n:=(p->>k)::numeric;
    if (k<>'adjustment' and n<0) or (k<>'km' and n<>trunc(n)) or
      (k in ('lift_rate','driver_rate','operator_rate','helper_rate','drive_rate','km_rate') and n>999999) or
      (k in ('minimum','adjustment') and abs(n)>999999999) or
      (k='helper_count' and n>50) or (k='drive_minutes' and n>1440) or
      (k='km' and (n>10000 or n<>round(n,2))) then
      raise exception 'Hinnastamise väli on lubatud piiridest väljas: %',k using errcode='23514';
    end if;
  end loop;
  foreach k in array array['billed_minutes','operator_minutes','helper_minutes','agreed_total'] loop
    if not(p ? k) then raise exception 'Hinnastamise väli puudub: %',k using errcode='23514'; end if;
    if p->k<>'null'::jsonb then
      if jsonb_typeof(p->k)<>'number' then raise exception 'Kontrolli arvestatavat aega või kokkuleppehinda.' using errcode='23514'; end if;
      n:=(p->>k)::numeric;
      if n<>trunc(n) or (k='agreed_total' and (n<0 or n>999999999)) or (k<>'agreed_total' and (n<1 or n>1440)) then
        raise exception 'Kontrolli arvestatavat aega või kokkuleppehinda.' using errcode='23514';
      end if;
    end if;
  end loop;
  if p_start is not null and p_end>p_start then duration:=nullif(floor(extract(epoch from p_end)/60)-floor(extract(epoch from p_start)/60),0); end if;
  minutes:=coalesce((p->>'billed_minutes')::numeric,duration);
  lift:=case when (p->>'lift_enabled')::boolean then round(coalesce(minutes,0)*(p->>'lift_rate')::numeric/60) else 0 end;
  driver:=round(coalesce(minutes,0)*(p->>'driver_rate')::numeric/60);
  operator_work:=case when (p->>'operator_work')::boolean then round(coalesce((p->>'operator_minutes')::numeric,minutes,0)*(p->>'operator_rate')::numeric/60) else 0 end;
  helper:=round(coalesce((p->>'helper_minutes')::numeric,minutes,0)*(p->>'helper_rate')::numeric*(p->>'helper_count')::numeric/60);
  drive:=round((p->>'drive_minutes')::numeric*(p->>'drive_rate')::numeric/60);
  distance:=round((p->>'km')::numeric*(p->>'km_rate')::numeric);
  base:=lift+driver+operator_work+helper+drive+distance+(p->>'adjustment')::numeric;
  if minutes is not null then calculated:=greatest((p->>'minimum')::numeric,base); end if;
  total:=coalesce((p->>'agreed_total')::numeric,calculated);
  if total>999999999 then raise exception 'Objekti hind ületab lubatud piiri.' using errcode='23514'; end if;
  return jsonb_build_object('actualMinutes',duration,'minutes',minutes,'lift',lift,'driver',driver,'operator',operator_work,'helper',helper,
    'drive',drive,'distance',distance,'minimumTopUp',greatest(0,(p->>'minimum')::numeric-base),'calculated',calculated,'total',total);
end; $function$;

CREATE OR REPLACE FUNCTION private.sync_customer_price()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare price jsonb; p jsonb:=new.customer_pricing;
begin
  if tg_op='UPDATE' and not coalesce(private.is_manager(),false) and
    (new.customer_pricing is distinct from old.customer_pricing or (p is not null and
     row(new.planned_time,new.planned_end_time,new.estimated_total,new.price_snapshot_json,new.operator_does_work,new.operator_work_surcharge)
     is distinct from row(old.planned_time,old.planned_end_time,old.estimated_total,old.price_snapshot_json,old.operator_does_work,old.operator_work_surcharge))) then
    raise exception 'Hindu saab muuta ainult juhataja.' using errcode='42501';
  end if;
  if p is null then return new; end if;
  if tg_op='INSERT' and not coalesce(private.is_manager(),false) then raise exception 'Hindu saab muuta ainult juhataja.' using errcode='42501'; end if;
  if tg_op='UPDATE' and coalesce(p->'non_billable','false'::jsonb) is distinct from coalesce(old.customer_pricing->'non_billable','false'::jsonb) then
    if exists(select 1 from public.job_invoices where job_id=new.id and status<>'draft') then raise exception 'Esitatud arvega töö arveldamist ei saa muuta.' using errcode='23514'; end if;
    if exists(select 1 from public.job_delivery_sheets where job_id=coalesce(new.continuation_root_id,new.id)) then raise exception 'Töö saateleht on juba allkirjastatud.' using errcode='23514'; end if;
  end if;
  price:=private.customer_price(p,new.planned_time,new.planned_end_time);
  new.estimated_total:=(price->>'total')::numeric/100;
  new.estimated_hours:=coalesce((price->>'minutes')::numeric/60,0);
  new.estimated_drive_hours:=(p->>'drive_minutes')::numeric/60;
  new.estimated_km:=(p->>'km')::numeric;
  new.estimated_helper_hours:=coalesce((p->>'helper_minutes')::numeric,(price->>'minutes')::numeric,0)*(p->>'helper_count')::numeric/60;
  new.helper_used:=(p->>'helper_count')::integer>0;
  new.operator_does_work:=(p->>'operator_work')::boolean;
  new.operator_work_surcharge:=(price->>'operator')::numeric/100;
  new.operator_work_hourly_rate:=(p->>'operator_rate')::numeric/100;
  new.manual_adjustment:=(p->>'adjustment')::numeric/100;
  new.price_snapshot_json:=jsonb_build_object('hourlyRate',(p->>'lift_rate')::numeric/100,'driverHourlyRate',(p->>'driver_rate')::numeric/100,
    'operatorWorkHourlyRate',(p->>'operator_rate')::numeric/100,'helperHourlyRate',(p->>'helper_rate')::numeric/100,
    'driveHourlyRate',(p->>'drive_rate')::numeric/100,'kmRate',(p->>'km_rate')::numeric/100,'minimumOrder',(p->>'minimum')::numeric/100,
    'capturedAt',coalesce(old.price_snapshot_json->>'capturedAt',clock_timestamp()::text));
  return new;
end; $function$;

CREATE OR REPLACE FUNCTION private.track_completed_job_invoice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.customer_pricing->'non_billable'='true'::jsonb then return new; end if;
  if new.status in ('completed','tehtud','vajab_jareltegevust') and
    (tg_op='INSERT' or old.status not in ('completed','tehtud','vajab_jareltegevust') or old.customer_pricing->'non_billable'='true'::jsonb) then
    insert into public.job_invoices(job_id) values(new.id) on conflict(job_id) do nothing;
  end if;
  -- Drafts follow the existing displayed job amount until overridden or issued.
  if tg_op='UPDATE' and new.estimated_total is distinct from old.estimated_total then
    update public.job_invoices set amount_cents=round(new.estimated_total*100)::bigint
      where job_id=new.id and status='draft' and not amount_override
        and amount_cents is distinct from round(new.estimated_total*100)::bigint;
  end if;
  return new;
end; $function$;

CREATE OR REPLACE FUNCTION private.prepare_job_invoice()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare j public.jobs%rowtype;
begin
  if (tg_op='INSERT' or new.status<>'draft') and exists(select 1 from public.jobs where id=new.job_id and customer_pricing->'non_billable'='true'::jsonb) then raise exception 'Tühisõidule arvet ei esitata.' using errcode='23514'; end if;
  if tg_op='INSERT' then
    select * into j from public.jobs where id=new.job_id;
    if not found or j.status not in ('completed','tehtud','vajab_jareltegevust') then
      raise exception 'Arvete jälgimise saab aktiveerida lõpetatud tööle.' using errcode='P0001';
    end if;
    if not new.amount_override then new.amount_cents:=round(j.estimated_total*100)::bigint; end if;
    new.payer_name:=coalesce(nullif(btrim(new.payer_name),''),j.payer_name);
    new.created_at:=clock_timestamp(); new.created_by:=auth.uid(); new.version:=1;
  else
    if new.job_id<>old.job_id then raise exception 'Arve seost tööga ei saa muuta.' using errcode='P0001'; end if;
    new.created_at:=old.created_at; new.created_by:=old.created_by; new.version:=old.version+1;
  end if;
  new.invoice_number:=nullif(btrim(new.invoice_number),'');
  new.updated_at:=clock_timestamp(); new.updated_by:=auth.uid();
  return new;
end; $function$;

-- Move only the appointment. Never copy, remove or recalculate employee wages.
create function public.move_single_job(p_job_id uuid,p_expected_updated_at timestamptz,p_target_date date)
returns void language plpgsql security invoker set search_path='' as $$
declare j public.jobs%rowtype; original_date date; target_day uuid; d date; wd public.work_days%rowtype;
begin
 if auth.uid() is null or not coalesce(private.is_manager(),false) then raise exception 'Puudub juhataja õigus.' using errcode='42501'; end if;
 if p_target_date is null or p_target_date not between '2000-01-01' and '2099-12-31' then raise exception 'Vali korrektne kuupäev.' using errcode='23514'; end if;
 select * into j from public.jobs where id=p_job_id;
 if not found then raise exception 'Tööd ei leitud.' using errcode='P0001'; end if;
 original_date:=j.planned_date;
 for d in select distinct x from unnest(array[original_date,p_target_date]) x where x is not null order by x loop
   perform pg_advisory_xact_lock(hashtextextended('work-day:'||d::text,0));
 end loop;
 perform pg_advisory_xact_lock(hashtextextended('job-series:'||coalesce(j.continuation_root_id,j.id)::text,0));
 select * into j from public.jobs where id=p_job_id for update;
 if j.updated_at is distinct from p_expected_updated_at or j.planned_date is distinct from original_date then raise exception 'Tööd on vahepeal muudetud. Ava vorm uuesti.' using errcode='P0001'; end if;
 if j.planned_date=p_target_date then return; end if;
 if j.status='tuhistatud' then raise exception 'Tühistatud tööd ei saa ümber tõsta.' using errcode='23514'; end if;
 if exists(select 1 from public.job_invoices where job_id=j.id and status<>'draft') or
    exists(select 1 from public.job_delivery_sheets where job_id=coalesce(j.continuation_root_id,j.id)) then
   raise exception 'Esitatud arve või allkirjastatud saatelehega töö kuupäeva ei saa muuta.' using errcode='23514';
 end if;
 if exists(select 1 from public.jobs where id<>j.id and coalesce(continuation_root_id,id)=coalesce(j.continuation_root_id,j.id) and planned_date=p_target_date and status<>'tuhistatud') then
   raise exception 'Selle töö päev on valitud kuupäeval juba olemas.' using errcode='23514';
 end if;
 if exists(select 1 from public.payroll_entries where job_id=j.id) then
   raise exception 'Salvesta esmalt lähtepäev ühise tööpäevana, et säilitada varasemad palgatunnid.' using errcode='23514';
 end if;
 select id into target_day from public.work_days where work_date=p_target_date;
 perform set_config('app.work_day_write','yes',true);
 for wd in select * from public.work_days where work_date in(original_date,p_target_date) order by work_date for update loop
   insert into public.work_day_revisions(request_id,work_day_id,request_hash,previous_state)
   values(gen_random_uuid(),wd.id,md5('move:'||j.id::text||':'||p_target_date::text),jsonb_build_object('operation','move_job','job',to_jsonb(j),'day',to_jsonb(wd),'target_date',p_target_date));
   update public.work_days set revision=revision+1,updated_at=clock_timestamp() where id=wd.id;
 end loop;
 update public.jobs set planned_date=p_target_date,work_day_id=target_day,
   start_planned=(p_target_date+planned_time) at time zone 'Europe/Tallinn',
   end_planned=(p_target_date+planned_end_time) at time zone 'Europe/Tallinn' where id=j.id;
 perform set_config('app.work_day_write','',true);
end $$;
revoke all on function public.move_single_job(uuid,timestamptz,date) from public,anon;
grant execute on function public.move_single_job(uuid,timestamptz,date) to authenticated;

-- A never-issued draft may be removed with its job; issued invoices remain protected.
create or replace function private.delete_job_with_sheet(p_job_id uuid,p_delete_sheet boolean) returns void language plpgsql security definer set search_path='' as $$
declare j public.jobs%rowtype; d date;
begin
 if auth.uid() is null or not coalesce(private.is_manager(),false) then raise exception 'Ainult juhataja saab tööd kustutada.' using errcode='42501'; end if;
 select planned_date into d from public.jobs where id=p_job_id;
 if d is not null then perform pg_advisory_xact_lock(hashtextextended('work-day:'||d::text,0)); end if;
 select * into j from public.jobs where id=p_job_id for update;
 if not found then return; end if;
 if j.planned_date is distinct from d then raise exception 'Tööd on muudetud. Ava töö uuesti.' using errcode='P0001'; end if;
 if exists(select 1 from public.job_invoices where job_id=p_job_id and status<>'draft') then raise exception 'delete-invoice' using errcode='23514'; end if;
 if exists(select 1 from public.jobs where continuation_root_id=p_job_id) then raise exception 'Eemalda kõigepealt selle töö jätkupäevad.' using errcode='23514'; end if;
 if exists(select 1 from public.job_delivery_sheets where job_id=p_job_id) and not coalesce(p_delete_sheet,false) then raise exception 'delete-sheet' using errcode='23514'; end if;
 if p_delete_sheet then delete from public.job_delivery_sheets where job_id=p_job_id; end if;
 delete from public.job_invoice_history where job_id=p_job_id;
 delete from public.job_invoices where job_id=p_job_id;
 delete from public.jobs where id=p_job_id;
end $$;
