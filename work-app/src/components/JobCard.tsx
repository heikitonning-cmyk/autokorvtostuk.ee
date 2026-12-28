import { jobWithActualTime } from '@/lib/actual-work-time'
import Link from 'next/link'
import { InvoiceBadge } from '@/components/InvoiceBadge'
import { tallinnDate, euros, hours } from '@/lib/payroll'
import { appointmentMinutes } from '@/lib/customer-pricing'
import { formatPlannedTime } from '@/lib/jobs'
import { isActiveJob } from '@/lib/status'
import type {workplanSale,WorkplanWage} from '@/lib/workplan-money'

const wageLabels:Record<WorkplanWage['scope'],string>={day:'Päeva palk',job:'Palk',shared:'Palk',estimate:'Palk, hinnang',estimate_work_only:'Palk, hinnang',unknown:'Palk'}
export function JobCard({ job, href, sale, wage }: { job: any; href: string; sale:ReturnType<typeof workplanSale>; wage:WorkplanWage }) {
  job=jobWithActualTime(job)
  const photoCount=Number(job.photo_stats?.[0]?.count??0)
  const invoice=Array.isArray(job.invoice)?job.invoice[0]:job.invoice
  const time=formatPlannedTime(job.start_planned,job.planned_time),known=time!=='Aeg määramata'
  const duration=job.actual_work_time?.minutes??appointmentMinutes(job.planned_time??'',job.planned_end_time??'')
  const free=job.customer_pricing?.non_billable===true,lift=job.customer_pricing?.lift_enabled!==false
  const driver=job.driver_name||(!job.dispatch_managed&&job.operator?.name)
  return <Link href={href} className={`job-card plan-card${job.status==='tuhistatud'?' cancelled':''}`}>
    <div className="plan-time">{known?<><strong>{time}</strong>{job.planned_end_time&&<span>{job.planned_end_time.slice(0,5)}</span>}</>:<span>Kell<br/>lahtine</span>}{duration!==null&&<small>{hours(duration)}</small>}</div>
    <div className="plan-main">
      <strong className="plan-address">{job.address||'Aadress määramata'}</strong>
      {job.description&&<p className="plan-work">{job.description}</p>}
      <div className="plan-meta">
        {lift?driver?<span>Juht: {driver}</span>:isActiveJob(job)&&<span className="needs">Juht määramata</span>:<span>Tõstukita{driver?` · ${driver}`:''}</span>}
        {photoCount>0&&<span>{photoCount} {photoCount===1?'foto':'fotot'}</span>}
        {job.actual_work_time&&<span>Tegelik aeg{job.actual_work_time.nextDay?', lõpp järgmisel päeval':''}</span>}
        {!job.planned_date&&job.waiting_reason&&<span>{job.waiting_reason}</span>}
        {job.status==='tuhistatud'&&<span>Tühistatud</span>}
        {free&&<span>Tühisõit, arvet ei esitata</span>}
        {!free&&invoice&&<InvoiceBadge invoice={invoice} today={tallinnDate()}/>}
      </div>
    </div>
    <div className="plan-money">
      <small>{sale.estimated?'Hind, hinnang':'Hind'}</small>
      <strong>{sale.cents!==null?euros(sale.cents):sale.unitHourlyRate!==null?`${euros(sale.unitHourlyRate)}/h`:'Määramata'}</strong>
      <small>{wageLabels[wage.scope]}</small>
      <span>{wage.cents!==null?euros(wage.cents):wage.scope==='shared'?'Päeva ühine':'Määramata'}</span>
      {wage.scope==='estimate_work_only'&&<small>sõiduta</small>}
      {wage.running>0&&<small>osa tunde puudu</small>}
    </div>
  </Link>
}
