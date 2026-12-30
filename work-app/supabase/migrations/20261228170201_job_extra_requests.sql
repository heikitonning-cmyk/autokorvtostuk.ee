-- A worker may suggest additional work, but only a manager can price/approve it.
-- No customer-price, signed-sheet or payroll records are rewritten.
create function private.job_extra_access(p_job_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.users u join public.jobs j on j.id=p_job_id
  where u.id=auth.uid() and u.active and u.role in ('manager','operator') and j.status<>'tuhistatud' and
    (u.role='manager' or j.operator_id=u.id or exists(select 1 from public.payroll_employees e
      where e.active and e.clock_user_id=u.id and (j.driver_employee_id=e.id or (j.customer_pricing->'team_ids') ? (e.id::text)))))
$$;
revoke all on function private.job_extra_access(uuid) from public,anon;
grant execute on function private.job_extra_access(uuid) to authenticated;
create table public.job_extra_requests (
 id uuid primary key default gen_random_uuid(),job_id uuid not null references public.jobs(id) on delete cascade,
 requested_by uuid not null references public.users(id) default auth.uid(),
 label text not null check(length(btrim(label)) between 1 and 200),quantity numeric(12,3) not null check(quantity>0 and quantity<=100000),
 unit text not null check(length(btrim(unit)) between 1 and 30),created_at timestamptz not null default now()
);
create index job_extra_requests_job_idx on public.job_extra_requests(job_id,created_at);
create index job_extra_requests_requester_idx on public.job_extra_requests(requested_by);
alter table public.job_extra_requests enable row level security;
revoke all on public.job_extra_requests from public,anon,authenticated;
grant select on public.job_extra_requests to authenticated;
grant insert(id,job_id,requested_by,label,quantity,unit) on public.job_extra_requests to authenticated;
create policy job_extra_read on public.job_extra_requests for select to authenticated using (private.job_extra_access(job_id));
create policy job_extra_insert on public.job_extra_requests for insert to authenticated with check (
 requested_by=(select auth.uid()) and private.job_extra_access(job_id) and not exists (
  select 1 from public.jobs j join public.job_delivery_sheets s on s.job_id=coalesce(j.continuation_root_id,j.id) where j.id=job_extra_requests.job_id
 ));
-- Serialize final signing and newly requested extra work on the same series.
create function private.lock_extra_request() returns trigger language plpgsql security definer set search_path='' as $$
declare root uuid;
begin
  select coalesce(j.continuation_root_id,j.id) into root from public.jobs j where j.id=new.job_id;
  if root is null then raise exception 'Töö puudub.' using errcode='23514';end if;
  perform pg_advisory_xact_lock(hashtextextended('job-extra:'||root::text,0));
  if exists(select 1 from public.job_delivery_sheets s where s.job_id=root) then raise exception 'Saateleht on lukus.' using errcode='42501';end if;
  return new;
end $$;
revoke all on function private.lock_extra_request() from public,anon,authenticated;
create trigger lock_extra_before_insert before insert on public.job_extra_requests for each row execute function private.lock_extra_request();
create function private.check_extra_decisions() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('job-extra:'||new.job_id::text,0));
  if exists(select 1 from public.job_extra_requests r join public.jobs j on j.id=r.job_id
    where coalesce(j.continuation_root_id,j.id)=new.job_id and j.status<>'tuhistatud' and not exists (
      select 1 from jsonb_array_elements(coalesce(j.customer_pricing->'work_rows','[]'::jsonb)) row_data
      where row_data->>'id'='proposal-'||r.id::text and row_data->>'kind'='extra' and (row_data->'approved'='true'::jsonb or row_data->'declined'='true'::jsonb))) then
    raise exception 'Lisatöö ootab juhataja kinnitamist või arvelt väljajätmist.' using errcode='23514';
  end if;
  return new;
end $$;
revoke all on function private.check_extra_decisions() from public,anon,authenticated;
create trigger check_extra_before_delivery_sheet before insert on public.job_delivery_sheets for each row execute function private.check_extra_decisions();
