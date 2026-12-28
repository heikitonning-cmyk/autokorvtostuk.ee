import { JobNotificationFeedback } from '@/components/JobNotificationFeedback'
import { JobDeliverySheet } from '@/components/JobDeliverySheet'
import { JobPhotos } from '@/components/JobPhotos'
import { ObjectCardLink,ObjectFinancialCard } from '@/components/ObjectFinancialCard'
import Link from 'next/link'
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
import { objectStage,jobCrew } from '@/lib/object-workflow'
import {waitingJobForecast} from '@/lib/waiting-forecast'
import { objectPriceView,editSection,photoContactEmail } from '@/lib/object-card'
import { hours } from '@/lib/payroll'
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
  const canEdit=!job.actual_work_time&&job.status!=='tuhistatud'&&(!invoice||invoice.status==='draft')
  const section=canEdit?editSection(query.edit):null
  const editing=section!==null
  const extraRequests=await getJobExtraRequests(id)
  const p=job.customer_pricing
  const crewIds=jobCrew(p,job.driver_employee_id)
  const crew=refs.employees.filter(e=>crewIds.includes(e.id)).map(e=>e.name)
  const wageRows=dayData?.entries.filter(e=>crewIds.length?crewIds.includes(e.employee_id):true)??[]
  // No invented allocation of whole-day wages across multiple jobs.
  const wage=dayData?.jobs.length===1&&wageRows.length&&wageRows.every(e=>e.wage_cents!=null)?wageRows.reduce((n,e)=>n+Number(e.wage_cents),0):null
  const forecast=waitingJobForecast(job,refs.employees.find(e=>e.id===job.driver_employee_id),pricing)
  const view=objectPriceView(job,invoice)
  const contactMail=photoContactEmail(job)
  const href=`/manager/jobs/${id}`
  const documentsHref=`${href}?show=documents#delivery-sheet`
  const label=objectStage(job,invoice)
  const title=section==='pricing'?'Muuda hinda ja tööridu':section==='contact'?'Muuda kontakti ja arve andmeid':'Muuda töö andmeid'
  const overview=<>
    <div className="row-between"><span className="object-stage">{label}</span>{p?.lift_enabled===false?<small>Tõstukita</small>:<small>Tõstukiga</small>}</div>
    <h1>{job.address||'Töö'}</h1>
    <p>{job.planned_date?job.planned_date.split('-').reverse().join('.'):'Kuupäev määramata'}{job.planned_time&&` · ${job.planned_time.slice(0,5)}${job.planned_end_time?`–${job.planned_end_time.slice(0,5)}`:''}`}</p>
    {job.actual_work_time&&<p><strong>Tegelik tööaeg:</strong> {hours(job.actual_work_time.minutes)}</p>}
    <p><strong>Meeskond:</strong> {crew.length?crew.join(', '):'Objektile määramata'}</p>
    {!crew.length&&wageRows.length>0&&<small>Päeva palgatunnid on olemas. Määra objekti meeskond töö andmetes.</small>}
    {job.description&&<p className="object-task">{job.description}</p>}
    {canEdit&&<span className="object-card-edit">Muuda töö andmeid ✎</span>}
  </>
  const contact=<>
    <div className="day-team-heading"><h2>Kontakt ja arve andmed</h2></div>
    <p><strong>{job.customer?.name||job.payer_name||'Tellija määramata'}</strong></p>
    {(job.contact_phone||job.customer?.phone)&&<p>{job.contact_phone||job.customer?.phone}</p>}
    {contactMail.recipient&&<p>{contactMail.recipient}</p>}
    {job.payer_name&&job.payer_name!==job.customer?.name&&<p><small>Maksja:</small> {job.payer_name}</p>}
    {p?.invoice_reference&&<p><small>Tellimus:</small> {p.invoice_reference}</p>}
    {p?.invoice_buyer&&<p><small>Ostja:</small> {p.invoice_buyer}</p>}
    <span className="object-card-edit">{canEdit?'Muuda kontakti ja arve andmeid ✎':'Vaata saatelehte / arvet →'}</span>
  </>
  return <div className="page day-page object-page stack-lg">
    <Link className="back-link" href={editing?href:'/manager'}>{editing?'← Objekti juurde':'← Tööde juurde'}</Link>
    {query.saved && <div className="alert success">Töö salvestatud.</div>}
    <JobNotificationFeedback query={query}/>
    {query.error && <div role="alert" className="alert danger">{query.error==='delete-detail'&&typeof query.message==='string'?query.message:query.error==='delete-sheet'?'Tööl on allkirjastatud saateleht. Proovitöö eemaldamiseks märgi kustutamise juures ka saatelehe ja allkirja kustutamine.':query.error==='delete-invoice'?'Tööga on seotud arve. Seda tööd ei saa jäädavalt kustutada; vajadusel tühista töö.':'Toiming ebaõnnestus. Proovi uuesti.'}</div>}
    {editing?<><section className="object-overview stack"><h1>{title}</h1><p>{job.address}</p></section><WorkDayForm key={`${section}-${job.updated_at}-${dayData?.day?.revision??0}-${dayData?.entries.map(e=>e.updated_at).join()??''}`} data={formData} waitingJob={!job.planned_date?job:undefined} focusJobId={id} section={section} contactEmailDefault={contactMail.recipient} extraRequests={extraRequests} pricing={pricing} {...refs} requestId={crypto.randomUUID()}/></>:<>
      <section className="object-overview stack">{canEdit?<ObjectCardLink href={`${href}?edit=work`} label="Muuda töö andmeid, aega ja meeskonda" className="stack">{overview}</ObjectCardLink>:overview}</section>
      <ObjectFinancialCard view={view} editHref={canEdit?`${href}?edit=pricing`:undefined} documentHref={documentsHref} wage={wage??forecast?.wage??null} wageEstimated={!job.planned_date&&forecast?.wage!=null} wageMinutes={forecast?.wageMinutes} wageWorkOnly={forecast?.wageWorkOnly} other={p?.other_cost_cents} dayHref={job.planned_date?`/manager/time/days/${job.planned_date}`:undefined} requests={extraRequests} rows={p?.work_rows??[]}/>
      {invoice?<div id="delivery-sheet" className="stack object-section"><JobDeliverySheet job={job} manager invoice={invoice}/></div>:!p?.non_billable&&<details id="delivery-sheet" className="detail-card object-section" open={query.show==='documents'}><summary>Saateleht {job.actual_work_time?'· olemas':'· täida'}</summary><div className="stack"><JobDeliverySheet job={job} manager invoice={invoice}/></div></details>}
      {!invoice&&!p?.non_billable&&(isActiveJob(job)||isCompletedJob(job))&&<section className="detail-card" aria-label="Töö ja arve olek"><StartInvoiceForm jobId={id} completed={isCompletedJob(job)}/></section>}
      <details className="detail-card object-section"><summary>Fotod ja tõendid{job.job_photos?.length?` (${job.job_photos.length})`:''}</summary><div className="top-gap"><JobPhotos manager embedded jobId={id} photos={job.job_photos??[]} /></div></details>
      <section className="detail-card stack object-contact-card"><ObjectCardLink href={canEdit?`${href}?edit=contact`:documentsHref} label={canEdit?'Muuda kontakti ja arve andmeid':'Vaata saatelehe ja arve andmeid'} className="stack">{contact}</ObjectCardLink><SimpleJobDetails contactOnly job={job}/></section>
      <details className="detail-card object-section" id="more-job-actions"><summary>⋯ Muud toimingud</summary><div className="stack top-gap">
        {canEdit&&<Link className="button secondary wide" href={`${href}?edit=1`}>Muuda kõiki töö andmeid</Link>}
        {!job.actual_work_time&&<Link className="button secondary wide" href={`${href}/manage`}>Tõsta teisele päevale</Link>}
        {!job.actual_work_time&&job.planned_date&&<Link className="button secondary wide" href={`/manager/jobs/new?continue=${id}`}>+ Lisa järgmine päev</Link>}
        <Link className="button secondary wide" href={`/manager/jobs/new?copy=${id}`}>Kopeeri uueks tööks</Link>
        {isActiveJob(job) && <form action={cancelJob}><input type="hidden" name="id" value={id} /><button className="button secondary wide">Tühista töö</button></form>}
        <details id="delete-job"><summary>Kustuta töö</summary><p className="muted">Teised objektid ja palgatunnid säilivad. Esitatud arvega tööd ei saa kustutada.</p><DeleteJobForm action={deleteJob} jobId={id} jobName={job.object_name || job.address || 'Töö'}/></details>
      </div></details>
    </>}
  </div>
}
