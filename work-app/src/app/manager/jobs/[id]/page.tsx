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
import { objectStage,jobCrew,unresolvedProposals } from '@/lib/object-workflow'
import {crewForecast} from '@/lib/waiting-forecast'
import {summarizeDailyPayroll,workplanWage} from '@/lib/workplan-money'
import {jobProgress} from '@/lib/object-progress'
import {JobSteps,NextStep} from '@/components/JobProgress'
import {CancelJobForm} from '@/components/CancelJobForm'
import { objectPriceView,editSection,photoContactEmail,canEditJobTimes } from '@/lib/object-card'
import { hours, clock } from '@/lib/payroll'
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
  // Aegu saab kiiresti muuta ka pärast saatelehte: töö aeg on siis lukus, tööliste palgatunnid mitte.
  const timesEditable=canEditJobTimes(job,canEdit)
  const requested=editSection(query.edit)
  const section=requested==='times'?(timesEditable?'times':null):canEdit?requested:null
  const editing=section!==null
  const extraRequests=await getJobExtraRequests(id)
  const p=job.customer_pricing
  const crewIds=jobCrew(p,job.driver_employee_id)
  const crew=refs.employees.filter(e=>crewIds.includes(e.id)).map(e=>e.name)
  const wageRows=dayData?.entries.filter(e=>crewIds.length?crewIds.includes(e.employee_id):true)??[]
  // Sama arvestus nagu avalehel, et kaks vaadet ei näitaks eri palgakulu. Päeva palka mitme töö vahel ei jagata.
  const forecast=crewForecast(job,refs.employees,pricing)
  const dayWage=workplanWage(job,dayData?summarizeDailyPayroll(dayData.entries)[dayData.date]:undefined,dayData?.jobs??[],forecast)
  const wageEstimated=dayWage.scope==='estimate'||dayWage.scope==='estimate_work_only'
  const view=objectPriceView(job,invoice)
  const progress=jobProgress(job,invoice,unresolvedProposals(extraRequests,p?.work_rows??[]).length)
  const contactMail=photoContactEmail(job)
  const href=`/manager/jobs/${id}`
  const documentsHref=`${href}?show=documents#delivery-sheet`
  const label=objectStage(job,invoice)
  const title=section==='times'?'Muuda aegu':section==='pricing'?'Muuda hinda ja tööridu':section==='contact'?'Muuda kontakti ja arve andmeid':'Muuda töö andmeid'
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
    {query.error && <div role="alert" className="alert danger">{query.error==='delete-detail'&&typeof query.message==='string'?query.message:query.error==='delete-sheet'?'Saatelehega tööd ei kustutata, et allkiri ja saateleht säiliksid. Vajadusel tühista töö.':query.error==='delete-invoice'?'Tööga on seotud arve. Seda tööd ei saa jäädavalt kustutada; vajadusel tühista töö.':'Toiming ebaõnnestus. Proovi uuesti.'}</div>}
    {editing?<><section className="object-overview stack"><h1>{title}</h1><p>{job.address}</p>{section==='pricing'&&timesEditable&&<><Link href={href+'?edit=times'} className="button secondary wide">Muuda kellaaegu →</Link><small>Kui muutsid hinda, salvesta see enne aegade juurde minekut.</small></>}</section><WorkDayForm key={`${section}-${job.updated_at}-${dayData?.day?.revision??0}-${dayData?.entries.map(e=>e.updated_at).join()??''}`} data={formData} waitingJob={!job.planned_date?job:undefined} focusJobId={id} section={section} contactEmailDefault={contactMail.recipient} extraRequests={extraRequests} pricing={pricing} {...refs} requestId={crypto.randomUUID()}/></>:<>
      <section className="object-overview stack">{canEdit?<ObjectCardLink href={`${href}?edit=work`} label="Muuda töö andmeid, aega ja meeskonda" className="stack">{overview}</ObjectCardLink>:overview}</section>
      <Link href={`${href}?show=photos#job-photos`} className="button secondary wide">Fotod ({job.job_photos?.length??0}) · Vaata ja saada tellijale →</Link>
      {timesEditable&&<section className="detail-card quick-times-card"><ObjectCardLink href={`${href}?edit=times`} label="Muuda töö ja tööliste algus- ja lõpuaega" className="stack">
        <div className="day-team-heading"><h2>Ajad</h2><span className="object-card-edit">Muuda ✎</span></div>
        {!job.planned_date&&<small>Kuupäev määramata · ajad on esialgsed</small>}
        <div className="customer-charge-row"><span>Töö</span><strong>{job.actual_work_time?`${job.actual_work_time.start}–${job.actual_work_time.end}`:job.planned_time?`${job.planned_time.slice(0,5)}–${job.planned_end_time?.slice(0,5)??'—'}`:'Määramata'}</strong></div>
        {(dayData?.entries??[]).map(e=><div key={e.id} className="customer-charge-row"><span>{refs.employees.find(x=>x.id===e.employee_id)?.name??'Tööline'}</span><strong>{clock(e.start_minute)}–{e.end_minute===null?'…':clock(e.end_minute)}{e.paid_minutes!=null?` · ${hours(e.paid_minutes)}`:''}</strong></div>)}
        {!job.planned_date&&job.driver_time_plan?.start_minute!=null&&job.driver_time_plan?.end_minute!=null&&<div className="customer-charge-row"><span>{refs.employees.find(x=>x.id===job.driver_employee_id)?.name??'Juht'} (hinnang)</span><strong>{clock(job.driver_time_plan.start_minute)}–{clock(job.driver_time_plan.end_minute)}</strong></div>}
        {!dayData?.entries.length&&job.driver_time_plan?.start_minute==null&&<small className="muted">Tööliste aegu pole veel sisestatud.</small>}
      </ObjectCardLink></section>}
      {progress&&<JobSteps steps={progress.steps}/>}
      <SimpleJobDetails contactOnly job={job}/>
      <ObjectFinancialCard view={view} editHref={canEdit?`${href}?edit=pricing`:undefined} documentHref={documentsHref} wage={dayWage.cents} wageScope={dayWage.scope} wageEstimated={wageEstimated} wageMinutes={dayWage.minutes} wageCrew={dayWage.crew} wageWorkOnly={dayWage.scope==='estimate_work_only'} other={p?.other_cost_cents} dayHref={job.planned_date?`/manager/time/days/${job.planned_date}`:undefined} requests={extraRequests} rows={p?.work_rows??[]}/>
      {invoice?<div id="delivery-sheet" className="stack object-section"><JobDeliverySheet job={job} manager invoice={invoice}/></div>:!p?.non_billable&&<details id="delivery-sheet" className="detail-card object-section" open={query.show==='documents'}><summary>Saateleht {job.actual_work_time?'· olemas':'· täida'}</summary><div className="stack"><JobDeliverySheet job={job} manager invoice={invoice}/></div></details>}
      {!invoice&&!p?.non_billable&&(isActiveJob(job)||isCompletedJob(job))&&<section id="start-invoice" className="detail-card" aria-label="Töö ja arve olek"><StartInvoiceForm jobId={id} completed={isCompletedJob(job)}/></section>}
      <section id="job-photos" className="detail-card object-section stack"><h2>Töö fotod ({job.job_photos?.length??0})</h2><JobPhotos manager embedded jobId={id} photos={job.job_photos??[]} /></section>
      <section className="detail-card stack object-contact-card"><ObjectCardLink href={canEdit?`${href}?edit=contact`:documentsHref} label={canEdit?'Muuda kontakti ja arve andmeid':'Vaata saatelehe ja arve andmeid'} className="stack">{contact}</ObjectCardLink></section>
      <details className="detail-card object-section" id="more-job-actions"><summary>⋯ Muud toimingud</summary><div className="stack top-gap">
        {canEdit&&<Link className="button secondary wide" href={`${href}?edit=1`}>Muuda kõiki töö andmeid</Link>}
        {!job.actual_work_time&&<Link className="button secondary wide" href={`${href}/manage`}>Tõsta teisele päevale</Link>}
        {!job.actual_work_time&&job.planned_date&&<Link className="button secondary wide" href={`/manager/jobs/new?continue=${id}`}>+ Lisa järgmine päev</Link>}
        <Link className="button secondary wide" href={`/manager/jobs/new?copy=${id}`}>Kopeeri uueks tööks</Link>
        {isActiveJob(job) && <CancelJobForm action={cancelJob} jobId={id} jobName={job.address||'Töö'}/>}
        <details id="delete-job"><summary>Kustuta töö</summary><p className="muted">Teised objektid ja palgatunnid säilivad. Saatelehe või esitatud arvega tööd ei saa kustutada, neid saab tühistada.</p><DeleteJobForm action={deleteJob} jobId={id} jobName={job.object_name || job.address || 'Töö'}/></details>
      </div></details>
      {progress&&<NextStep next={progress.next}/>}
    </>}
  </div>
}
