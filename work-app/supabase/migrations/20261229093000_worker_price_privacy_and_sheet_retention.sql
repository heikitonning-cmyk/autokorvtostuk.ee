-- Juhi otsused 28.12.2026:
-- 3) Tööline ei näe teiste tööde hindu: otse loeb ta ainult töid, kus ta on juht, tõstukijuht või meeskonnas.
--    Kogu tööplaan tuleb funktsioonist worker_plan(), milles hinnaandmeid ei ole.
-- 4) Saatelehte ja allkirja ei kustutata kunagi; saatelehega tööd saab ainult tühistada.
-- Olemasolevaid ridu ei muudeta.
begin;

drop policy if exists "operator can read all non-cancelled jobs" on public.jobs;
create policy "operator reads own crew jobs" on public.jobs for select to authenticated
using (private.current_app_role()='operator' and status<>'tuhistatud' and private.job_extra_access(id));

create or replace function public.worker_plan()
returns table(id uuid,continuation_root_id uuid,object_name text,address text,description text,status text,
 planned_date date,planned_time time,planned_end_time time,start_planned timestamptz,end_planned timestamptz,completed_at timestamptz,
 operator_id uuid,driver_employee_id uuid,driver_name text,dispatch_managed boolean,contact_phone text,
 customer_pricing jsonb,website_booking_details jsonb,operator jsonb,customer jsonb,work_type jsonb,is_mine boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or private.current_app_role() not in ('operator','manager') then
  raise exception 'Kasutajal puudub õigus tööplaani vaadata.' using errcode='42501';
 end if;
 return query
 select j.id,j.continuation_root_id,j.object_name,j.address,j.description,j.status,j.planned_date,j.planned_time,j.planned_end_time,
  j.start_planned,j.end_planned,j.completed_at,j.operator_id,j.driver_employee_id,j.driver_name,j.dispatch_managed,
  case when private.job_extra_access(j.id) then j.contact_phone end,
  -- Ainult tööplaani jaoks vajalik: tõstukiga või ilma ja meeskond. Hinnad, kulud ja arve andmed jäävad välja.
  jsonb_build_object('lift_enabled',coalesce(j.customer_pricing->'lift_enabled','true'::jsonb),'team_ids',coalesce(j.customer_pricing->'team_ids','[]'::jsonb)),
  case when private.job_extra_access(j.id) then jsonb_build_object('phone',j.website_booking_details->'phone') end,
  jsonb_build_object('name',u.name),
  case when private.job_extra_access(j.id) then jsonb_build_object('name',c.name,'phone',c.phone) end,
  jsonb_build_object('name',w.name),
  private.job_extra_access(j.id)
 from public.jobs j
 left join public.users u on u.id=j.operator_id
 left join public.customers c on c.id=j.customer_id
 left join public.work_types w on w.id=j.work_type_id
 where j.status<>'tuhistatud'
 order by j.planned_date asc nulls last,j.planned_time asc nulls last,j.id;
end $$;
revoke all on function public.worker_plan() from public,anon;
grant execute on function public.worker_plan() to authenticated;

create or replace function private.delete_job_with_sheet(p_job_id uuid,p_delete_sheet boolean)
returns void language plpgsql security definer set search_path='' as $$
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
 -- Allkirjastatud või salvestatud saatelehte ei kustutata, ka siis, kui vana vorm seda küsib.
 if exists(select 1 from public.job_delivery_sheets where job_id=coalesce(j.continuation_root_id,p_job_id)) then raise exception 'delete-sheet' using errcode='23514'; end if;
 delete from public.job_invoice_history where job_id=p_job_id;
 delete from public.job_invoices where job_id=p_job_id;
 delete from public.jobs where id=p_job_id;
end $$;

commit;
notify pgrst,'reload schema';
