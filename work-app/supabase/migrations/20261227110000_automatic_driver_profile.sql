-- Active app accounts can be selected as drivers immediately, independently
-- of their manager/operator permissions. An unset rate is 0 by user choice.
-- Never overwrite, reactivate or merge any existing payroll employee.
create function private.ensure_account_payroll_employee()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.active and new.role in ('manager','operator') then
    insert into public.payroll_employees(name,hourly_rate_cents,active,clock_user_id)
      select left(coalesce(nullif(btrim(new.name),''),'Kasutaja'),120),0,true,new.id
      where not exists (select 1 from public.payroll_employees e where e.clock_user_id=new.id)
      on conflict (clock_user_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.ensure_account_payroll_employee() from public,anon,authenticated;

create trigger users_ensure_account_payroll_employee
after insert or update of active,role on public.users
for each row execute function private.ensure_account_payroll_employee();

insert into public.payroll_employees(name,hourly_rate_cents,active,clock_user_id)
select left(coalesce(nullif(btrim(u.name),''),'Kasutaja'),120),0,true,u.id
from public.users u
where u.active and u.role in ('manager','operator')
  and not exists (select 1 from public.payroll_employees e where e.clock_user_id=u.id)
on conflict (clock_user_id) do nothing;
