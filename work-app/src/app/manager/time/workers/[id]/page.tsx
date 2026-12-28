import { WorkerStatement } from '@/components/WorkerStatement'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { createClient } from '@/lib/supabase/server'
import { readAllPages } from '@/lib/pagination'
import { euros, tallinnDate, type PayrollSite } from '@/lib/payroll'
import { dateLabel, type DayEntry, type DayJob } from '@/lib/work-days'
import type { PayrollBalance, PayrollPayment } from '@/lib/payroll-payments'
import { HoursTabs } from '@/components/HoursTabs'
import { EmployeeForm } from '@/components/PayrollWorkspace'
import { payrollPeriod } from '@/lib/payroll-period'
import { WorkerPayments } from '@/components/WorkerPayments'
import { employeeUndatedWage } from '@/lib/waiting-forecast'
import { getPricingSettings } from '@/lib/queries'

export default async function WorkerPage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  await requireUser('manager')
  const {id}=await params,query=await searchParams,db=await createClient()
  if(!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const employee=await db.from('payroll_employees').select('*').eq('id',id).maybeSingle()
  if(employee.error) throw employee.error
  if(!employee.data) notFound()
  const [entries,payments,balances,jobs,sites]=await Promise.all([
    readAllPages<DayEntry>((a,b)=>db.from('payroll_entries').select('*,sites:payroll_entry_sites(site_id),job:jobs!payroll_entries_job_id_fkey(address)').eq('employee_id',id).order('work_date',{ascending:false}).order('start_minute').order('id').range(a,b)),
    readAllPages<PayrollPayment>((a,b)=>db.from('payroll_payments').select('*').eq('employee_id',id).order('paid_date',{ascending:false}).order('id').range(a,b)),
    readAllPages<PayrollBalance>((a,b)=>db.rpc('payroll_balances').eq('employee_id',id).order('employee_id').range(a,b)),
    readAllPages<DayJob>((a,b)=>db.from('jobs').select('id,address,planned_date,planned_time,planned_end_time,work_day_id,contact_phone,description,driver_employee_id,site_id,updated_at').not('work_day_id','is',null).order('planned_time').order('id').range(a,b)),
    readAllPages<PayrollSite>((a,b)=>db.from('customer_sites').select('id,name,customer_id,active').order('id').range(a,b)),
  ])
  const [undatedJobs,pricing]=await Promise.all([
    readAllPages<any>((a,b)=>db.from('jobs').select('id,address,status,planned_date,planned_time,planned_end_time,description,driver_employee_id,driver_time_plan,customer_pricing,price_snapshot_json,estimated_total,estimated_hours,estimated_drive_hours,estimated_km,estimated_helper_hours,manual_adjustment,operator_does_work,operator_work_hourly_rate').is('planned_date',null).neq('status','tuhistatud').order('id').range(a,b)),
    getPricingSettings()])
  const rateRows=await db.from('payroll_rate_history').select('effective_from,hourly_rate_cents,previous_rate_cents').eq('employee_id',id)
  const undated=undatedJobs.map(j=>{const w=employeeUndatedWage(j,{...employee.data,rate_history:rateRows.data??[]},pricing);return w&&{id:j.id as string,address:(j.address??'Aadress määramata') as string,...w}}).filter((x):x is NonNullable<typeof x>=>!!x)
  const rateHistory=await db.from('payroll_rate_history').select('effective_from,hourly_rate_cents').eq('employee_id',id).order('effective_from',{ascending:false})
  if(rateHistory.error) throw rateHistory.error
  const balance=balances[0]??{employee_id:id,earned_cents:0,paid_cents:0,balance_cents:0}
  const today=tallinnDate(), period=payrollPeriod(query.from,query.to)
  const dayIds=new Set(entries.map(e=>e.work_day_id))
  return <div className="page day-page stack-lg"><Link href="/manager/time" className="back-link">← Kõik töölised</Link><div><p className="eyebrow">Tööline</p><h1>{employee.data.name}</h1></div><HoursTabs view="workers"/>
    {(query.saved||query.paymentSaved)&&<p className="alert success">Muudatus salvestatud. Palga jääk on uuendatud.</p>}
    <WorkerStatement key={id} undated={undated} initial={period} entries={entries} payments={payments} today={today}
      jobs={jobs.filter(j=>j.work_day_id&&dayIds.has(j.work_day_id)).map(({id,address,work_day_id,planned_time,planned_end_time})=>({id,address,work_day_id,planned_time,planned_end_time}))}
      sites={sites.map(({id,name})=>({id,name}))}>
      <WorkerPayments key={String(query.paymentSaved??'')} employee={employee.data} balance={balance} payments={payments} today={today} requestId={crypto.randomUUID()}/>
    </WorkerStatement>
    <details className="detail-card"><summary>Töölise andmed ja tunnihind</summary><div className="stack top-gap"><EmployeeForm employee={employee.data}/>{!!rateHistory.data?.length&&<div className="stack"><h3>Tunnihinna ajalugu</h3>{rateHistory.data.map(r=><div className="day-team-heading" key={r.effective_from}><span>Alates {dateLabel(r.effective_from)}</span><strong>{euros(r.hourly_rate_cents)}/h</strong></div>)}</div>}</div></details>
  </div>
}
