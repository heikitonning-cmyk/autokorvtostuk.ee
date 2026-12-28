import { JobNotificationFeedback } from '@/components/JobNotificationFeedback'
import { jobWithActualTime } from '@/lib/actual-work-time'
import Link from 'next/link'
import { JobCard } from '@/components/JobCard'
import { waitingJobForecast } from '@/lib/waiting-forecast'
import { getManagerJobs, getDispatchReferences, getPricingSettings } from '@/lib/queries'
import { requireUser } from '@/lib/session'
import { getDailyPayrollCosts } from '@/lib/work-day-queries'
import { tallinnDate,euros } from '@/lib/payroll'
import { workplanSale,workplanWage } from '@/lib/workplan-money'

export default async function ManagerPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  await requireUser('manager')
  const jobs=(await getManagerJobs()).map(jobWithActualTime).sort((a:any,b:any)=>String(a.planned_time??'').localeCompare(String(b.planned_time??''))),query=await searchParams,today=tallinnDate()
  const view=query.view==='history'?'history':query.view==='all'?'all':'active'
  const visible=jobs.filter((j:any)=>view==='all'||(j.status!=='tuhistatud'&&(view==='history'?j.planned_date&&j.planned_date<today:!j.planned_date||j.planned_date>=today)))
  const dates=[...new Set(visible.map((j:any)=>j.planned_date as string|null))].sort((a,b)=>!a?1:!b?-1:view==='history'?b.localeCompare(a):a.localeCompare(b))
  const [payroll,refs,pricing]=await Promise.all([getDailyPayrollCosts(dates.filter((date):date is string=>date!==null)),getDispatchReferences(),getPricingSettings()])
  return <div className="page stack-lg"><div className="page-title-row"><div><p className="eyebrow">Euro Kapital</p><h1>Tööplaan</h1></div><Link className="button primary" href="/manager/jobs/new">+ Lisa töö</Link></div>
    {query.deleted&&<p className="alert success">Töö kustutatud.</p>}
    <JobNotificationFeedback query={query}/>
    <nav className="segmented" aria-label="Tööde valik"><Link href="/manager" className={view==='active'?'active':''}>Tänased ja tulevased</Link><Link href="?view=history" className={view==='history'?'active':''}>Varasemad</Link><Link href="?view=all" className={view==='all'?'active':''}>Kõik</Link></nav>
    <div className="stack-lg">{dates.map(date=>{
      const grouped=visible.filter((j:any)=>j.planned_date===date)
      const dayJobs=date?jobs.filter((j:any)=>j.planned_date===date):[]
      const day=date?payroll[date]:undefined
      const multiple=dayJobs.filter((j:any)=>j.status!=='tuhistatud').length>1
      return <section className="stack" key={date??'undated'}>
        <div className="day-team-heading"><h2>{date===today?'Täna · ':''}{date?new Date(`${date}T12:00:00Z`).toLocaleDateString('et-EE',{weekday:'long',day:'numeric',month:'long'}):'Aeg määramata'}</h2>{date&&<Link className="text-button" href={`/manager/time/days/${date}`}>Muuda päeva →</Link>}</div>
        {multiple&&day&&day.entries>0&&<div className="workplan-day-pay"><span>Päeva palgakulu (kõik objektid)</span><strong>{day.completed?euros(day.cents):'Määramata'}{day.running?' · osa tunde puudu':''}</strong></div>}
        <div className="job-list">{grouped.map((job:any)=>{
          const forecast=waitingJobForecast(job,refs.employees.find(e=>e.id===job.driver_employee_id),pricing)
          return <JobCard key={job.id} job={job} sale={workplanSale(job,forecast)} wage={workplanWage(job,day,dayJobs,forecast)} href={`/manager/jobs/${job.id}`}/>
        })}</div>
      </section>
    })}{!visible.length&&<div className="empty">Selles vaates töid ei ole.</div>}</div>
  </div>
}
