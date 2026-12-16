CREATE OR REPLACE FUNCTION public.payroll_balances()
 RETURNS TABLE(employee_id uuid, earned_cents bigint, paid_cents bigint, balance_cents bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select e.id,coalesce(w.earned,0),coalesce(p.paid,0),coalesce(w.earned,0)-coalesce(p.paid,0)
  from public.payroll_employees e
  left join (select t.employee_id,sum(t.wage_cents) earned from public.payroll_entries t
    where t.end_minute is not null and t.work_date <= (now() at time zone 'Europe/Tallinn')::date group by t.employee_id) w on w.employee_id=e.id
  left join (select t.employee_id,sum(t.amount_cents) paid from public.payroll_payments t
    where t.voided_at is null and t.paid_date <= (now() at time zone 'Europe/Tallinn')::date group by t.employee_id) p on p.employee_id=e.id
  where (select private.is_manager());
$function$;
