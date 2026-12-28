import { JobNotificationFeedback } from '@/components/JobNotificationFeedback'
import { JobDeliverySheet } from '@/components/JobDeliverySheet'
import { JobPhotos } from '@/components/JobPhotos'
import Link from 'next/link'
import { CustomerPriceSummary } from '@/components/CustomerPriceSummary'
import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { getJobDetail, getPricingSettings } from '@/lib/queries'
import { getWorkDay } from '@/lib/work-day-queries'
import { getDispatchReferences } from '@/lib/queries'
import { WorkDayForm } from '@/components/WorkDayForm'
import { SimpleJobDetails } from '@/components/SimpleJobDetails'
import { StartInvoiceForm } from '@/components/StartInvoiceForm'
import { getInvoice } from '@/lib/invoice-queries'
import { isActiveJob, isCompletedJob } from '@/lib/status'
import { cancelJob, deleteJob } from '../actions'
import { getJobExtraRequests } from '@/lib/job-extra-queries'
import { objectStage,jobCrew,jobCostSummary,proposalDecision } from '@/lib/object-workflow'
import { jobDisplayTotalCents } from '@/lib/actual-work-time'
import { euros,hours } from '@/lib/payroll'
import { DeleteJobForm } from '@/components/DeleteJobForm'

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser('manager')
  const { id } = await params
  const query = await searchParams
  let job: any
  try { job = await getJobDetail(id) } catch { notFound() }
  const invoice=await getInvoice(job.continuation_root_id||id)
  const [dayData,refs,pricing]=await Promise.all([job.planned_date?getWorkDay(job.planned_date):Promise.resolve(null),getDispatchReferences(),getPricingSettings()])
  const formData=dayData?{...dayData,jobs:[...dayData.jobs].sort((a,b)=>a.id===id?-1:b.id===id?1:0)}:{date:'',day:null,jobs:[job],entries:[]}
  const editing=query.edit==='1'&&!job.actual_work_time&&job.status!=='tuhistatud'&&(!invoice||invoice.status==='draft')
  const extraRequests=await getJobExtraRequests(id)
  const p=job.customer_pricing
  const crewIds=jobCrew(p,job.driver_employee_id)
  const crew=refs.employees.filter(e=>crewIds.includes(e.id)).map(e=>e.name)
  const wageRows=dayData?.entries.filter(e=>crewIds.length?crewIds.includes(e.employee_id):true)??[]
  // Whole-day payroll can't be assigned to one of several different jobs without a real split.
  const wage=dayData?.jobs.length===1&&wageRows.length&&wageRows.every(e=>e.wage_cents!=null)?wageRows.reduce((n,e)=>n+Number(e.wage_cents),0):null
  const income=invoice&&invoice.status!=='draft'&&invoice.amount_cents!=null?invoice.amount_cents:jobDisplayTotalCents(job)
  const financial=jobCostSummary(income,wage,p?.other_cost_cents)
  const documents=<JobDeliverySheet job={job} manager invoice={invoice}/>
  const label=objectStage(job,invoice)
  return <div className="page day-page object-page stack-lg">
    <Link className="back-link" href="/manager">← Tööde juurde</Link>
    {query.saved && <div className="alert success">Töö salvestatud.</div>}
    <JobNotificationFeedback query={query}/>
    {query.error && <div role="alert" className="alert danger">{query.error==='delete-detail'&&typeof query.message==='string'?query.message:query.error==='delete-sheet'?'Tööl on allkirjastatud saateleht. Proovitöö eemaldamiseks märgi kustutamise juures ka saatelehe ja allkirja kustutamine.':query.error==='delete-invoice'?'Tööga on seotud arve. Seda tööd ei saa jäädavalt kustutada; vajadusel tühista töö.':'Toiming ebaõnnestus. Proovi uuesti.'}</div>}
    <section className="object-overview stack">
      <div className="row-between"><span className="object-stage">{label}</span>{p?.lift_enabled===false?<small>Tõstukita</small>:<small>Tõstukiga</small>}</div>
      <h1>{job.address||'Töö'}</h1>
      <p>{job.planned_date?job.planned_date.split('-').reverse().join('.'):'Kuupäev määramata'}{job.planned_time&&` · ${job.planned_time.slice(0,5)}${job.planned_end_time?`–${job.planned_end_time.slice(0,5)}`:''}`}</p>
      {job.actual_work_time&&<p><strong>Tegelik tööaeg:</strong> {hours(job.actual_work_time.minutes)}</p>}
      <p><strong>Meeskond:</strong> {crew.length?crew.join(', '):'Objektile määramata'}</p>
      {!crew.length&&wageRows.length>0&&<small>Päeva töölistel on eraldi palgatunnid. Määra objekti meeskond töö muutmisel.</small>}
      {!editing&&job.description&&<p className="object-task">{job.description}</p>}
      <div className="action-grid two">
        {!job.actual_work_time&&job.status!=='tuhistatud'&&(!invoice||invoice.status==='draft')&&<Link className="button secondary" href={editing?`/manager/jobs/${id}`:`/manager/jobs/${id}?edit=1`}>{editing?'Sulge muutmine':'Muuda tööd'}</Link>}
        {!editing&&job.status!=='tuhistatud'&&!p?.non_billable&&<a className="button primary" href="#delivery-sheet">{job.actual_work_time?'Saateleht ja arve':'Täida saateleht'}</a>}
      </div>
    </section>
    {editing?<WorkDayForm key={`${job.updated_at}-${dayData?.day?.revision??0}-${dayData?.entries.map(e=>e.updated_at).join()??''}`} data={formData} waitingJob={!job.planned_date?job:undefined} focusJobId={id} extraRequests={extraRequests} pricing={pricing} {...refs} requestId={crypto.randomUUID()}/>:<>
      {!job.actual_work_time&&<CustomerPriceSummary job={job} invoice={invoice}/>}
      {extraRequests.length>0&&<section className="detail-card stack"><h2>Töötajate lisatööd</h2>{extraRequests.map(r=><div className="customer-charge-row" key={r.id}><span>{r.label} · {r.quantity} {r.unit}</span><small>{proposalDecision(r,p?.work_rows??[])==='approved'?'Kinnitatud':proposalDecision(r,p?.work_rows??[])==='declined'?'Ei arveldata':'Kinnituse ootel'}</small></div>)}{!job.actual_work_time&&<Link className="button secondary wide" href={`/manager/jobs/${id}?edit=1`}>Kinnita ja hinnasta lisatööd</Link>}</section>}
      <section className="detail-card stack object-money"><h2>Objekti rahaline ülevaade</h2><div className="customer-charge-row"><span>Kliendile {job.actual_work_time?'tegelik':'hinnanguline'} hind</span><strong>{income==null?'määramata':euros(income)}</strong></div><div className="customer-charge-row"><span>Päeva palgakulu{dayData?.jobs.length!==1?' (eraldi arvestus)':''}</span><strong>{wage==null?'määramata':euros(wage)}</strong></div><div className="customer-charge-row"><span>Muud sisestatud kulud</span><strong>{p?.other_cost_cents===undefined?'määramata':euros(p.other_cost_cents)}</strong></div><div className="customer-charge-row"><span>Jääk teadaolevate kulude järel</span><strong>{financial.remainder==null?'määramata':euros(financial.remainder)}</strong></div><small>Palgaarvestus jääb eraldi. Mitme objekti päevakulude jagamist ei oletata.</small>{job.planned_date&&<Link className="text-button" href={`/manager/time/days/${job.planned_date}`}>Vaata tööpäeva ja palgatunde →</Link>}</section>
      <div id="delivery-sheet" className="stack object-section">{documents}{!invoice&&!p?.non_billable&&(isActiveJob(job)||isCompletedJob(job))&&<section className="detail-card" aria-label="Töö ja arve olek"><StartInvoiceForm jobId={id} completed={isCompletedJob(job)}/></section>}</div>
      <details className="detail-card"><summary>Fotod ja tõendid{job.job_photos?.length?` (${job.job_photos.length})`:''}</summary><div className="top-gap"><JobPhotos manager jobId={id} photos={job.job_photos??[]} /></div></details>
      <details className="detail-card"><summary>Kontakt ja töö andmed</summary><div className="top-gap"><SimpleJobDetails job={job} /></div></details>
      <details className="detail-card" id="more-job-actions"><summary>⋯ Muud toimingud</summary><div className="stack top-gap">
        {!job.actual_work_time&&<Link className="button secondary wide" href={`/manager/jobs/${id}/manage`}>Tõsta teisele päevale</Link>}
        {!job.actual_work_time&&job.planned_date&&<Link className="button secondary wide" href={`/manager/jobs/new?continue=${id}`}>+ Lisa järgmine päev</Link>}
        <Link className="button secondary wide" href={`/manager/jobs/new?copy=${id}`}>Kopeeri uueks tööks</Link>
        {isActiveJob(job) && <form action={cancelJob}><input type="hidden" name="id" value={id} /><button className="button secondary wide">Tühista töö</button></form>}
        <details id="delete-job"><summary>Kustuta töö</summary><p className="muted">Teised objektid ja palgatunnid säilivad. Esitatud arvega tööd ei saa kustutada.</p><DeleteJobForm action={deleteJob} jobId={id} jobName={job.object_name || job.address || 'Töö'}/></details>
      </div></details>
    </>}
  </div>
}
