import { OperatorClock, JobClockActions } from '@/components/OperatorClock'
import { getClockState } from '@/app/operator/time/actions'
import type { ClockState } from '@/lib/operator-clock'
import { jobCrew } from '@/lib/object-workflow'
import { workerTask } from '@/lib/worker-task'
import { jobWithActualTime } from '@/lib/actual-work-time'
import Link from 'next/link'
import { requireView } from '@/lib/session'
import { getSharedLiftCalendar } from '@/lib/queries'
import { JobContactActions } from '@/components/JobContactActions'
import { jobPhoneHref } from '@/lib/job-contact'
import { wazeUrl } from '@/lib/job-stops'
import { operatorJobDate, operatorJobTime, operatorPlanJobs } from '@/lib/operator-plan'
import { tallinnDate } from '@/lib/payroll'
import { StatusBadge } from '@/components/StatusBadge'
import { orderWorkPlanDates } from '@/lib/dashboard'
import type { JobStatus } from '@/lib/domain'

function longDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('et-EE', {
    weekday: 'long', day: 'numeric', month: 'long',
  })
}

function PlanJobCard({ job, clock, today, showReturn }: { job: any; clock: ClockState; today: string; showReturn: boolean }) {
  return <div className="job-card worker-card-plan">
    {(()=>{const body=<><div className="job-card-top"><strong>{operatorJobTime(job)}</strong><StatusBadge status={job.status as JobStatus} /></div>
    {job.actual_work_time&&<small className="muted">Tegelik aeg · saatelehe järgi{job.actual_work_time.nextDay?' · lõpp järgmisel päeval':''}</small>}
    <div className="job-address"><strong>{job.address || 'Aadress määramata'}</strong></div>
    {job.customer_pricing?.lift_enabled===false?<p>Töö tõstukita {clock.employeeId&&jobCrew(job.customer_pricing,job.driver_employee_id).includes(clock.employeeId)?' · Minu töö':''}</p>:<p>Tõstukijuht: <strong>{job.driver_name || (!job.dispatch_managed && job.operator?.name) || 'määramata'}</strong></p>}
    {job.description && <p className="simple-job-description">{workerTask(job.description)}</p>}
    {!job.is_mine&&<small className="muted">Kolleegi töö · üksikasjad näeb meeskond</small>}</>
    return job.is_mine?<Link href={`/operator/jobs/${job.id}`} className="stack" style={{color:"inherit",textDecoration:"none"}} aria-label={`Ava töö: ${job.address || "Aadress määramata"}`}>{body}</Link>:<div className="stack">{body}</div>})()}
    {job.is_mine&&<div className="stack top-gap"><JobContactActions navigationUrl={job.address ? wazeUrl(job.address) : null} phoneUrl={jobPhoneHref(job)} />
      <JobClockActions state={clock} job={job} date={today} showReturn={showReturn}/>
    </div>}
  </div>
}

export default async function OperatorPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireView('worker')
  const [jobs, params, clock] = await Promise.all([
    getSharedLiftCalendar(true),
    searchParams,
    getClockState(),
  ])
  const errorText = Array.isArray(params.error) ? params.error[0] : params.error
  const view = params.view === 'history' ? 'history' : 'active'

  const today = tallinnDate()
  const assignedToday=jobs.filter(j=>j.planned_date===today&&j.driver_employee_id===clock.employeeId&&j.status!=='tuhistatud').sort((a,b)=>String(a.planned_time??'99:99').localeCompare(String(b.planned_time??'99:99')))
  const lastJob=assignedToday.at(-1)
  const lastId=lastJob?.id
  const filteredJobs = operatorPlanJobs(jobs.map(jobWithActualTime), view, today)
  const visibleJobs = filteredJobs.filter(job => operatorJobDate(job))

  const groups = new Map<string, any[]>()
  for (const job of visibleJobs) {
    const date = operatorJobDate(job)
    if (date) groups.set(date, [...(groups.get(date) ?? []), job])
  }

  const unscheduled = filteredJobs.filter(job => !operatorJobDate(job))

  return <div className="page stack-lg operator-page">
    <h1>Tööd</h1>
    {params.done && <div className="alert success">Töö lõpetatud ja salvestatud.</div>}
    {errorText && <div className="alert danger">{errorText}</div>}

    {view==='active'&&<OperatorClock state={clock}/>}
    {view==='active'&&lastJob&&!filteredJobs.some(job=>job.id===lastJob.id)&&<JobClockActions state={clock} job={lastJob} date={today} showReturn/>}
    <section>
      <div className="section-title"><h2>{view === 'history' ? 'Varasemad tööd' : 'Tööplaan'}</h2></div>
      <div className="segmented"><Link className={view === 'active' ? 'active' : ''} href="/operator">Tänased ja tulevased</Link><Link className={view === 'history' ? 'active' : ''} href="?view=history">Varasemad tööd</Link></div>
      <div className="calendar-list">{orderWorkPlanDates(groups.keys(), view, today).map(date => <section key={date}>
        <h2>{date === today ? 'Täna · ' : ''}{longDate(date)}</h2>
        <div className="job-list">{groups.get(date)?.map((job: any) => <PlanJobCard key={job.id} job={job} clock={clock} today={today} showReturn={job.id===lastId}/>)}</div>
      </section>)}
      {unscheduled.length > 0 && <section>
        <h2>Aeg määramata</h2>
        <div className="job-list">{unscheduled.map((job: any) => <PlanJobCard key={job.id} job={job} clock={clock} today={today} showReturn={job.id===lastId}/>)}</div>
      </section>}
      {visibleJobs.length === 0 && unscheduled.length === 0 && <div className="empty">{view === 'active' ? 'Tänaseks ja edaspidiseks töid praegu ei ole.' : 'Selles vaates töid praegu ei ole.'}</div>}</div>
    </section>
  </div>
}
