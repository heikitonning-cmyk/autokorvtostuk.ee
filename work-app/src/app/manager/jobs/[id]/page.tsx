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
  const documents=<JobDeliverySheet job={job} manager invoice={invoice}/>
  const showFirst=!!invoice&&!!job.actual_work_time
  return <div className="page day-page stack-lg">
    <Link className="back-link" href="/manager">← Tööde juurde</Link>
    {query.saved && <div className="alert success">Töö salvestatud.</div>}
    <JobNotificationFeedback query={query}/>
    {query.error && <div role="alert" className="alert danger">{query.error==='delete-detail'&&typeof query.message==='string'?query.message:query.error==='delete-sheet'?'Tööl on allkirjastatud saateleht. Proovitöö eemaldamiseks märgi kustutamise juures ka saatelehe ja allkirja kustutamine.':query.error==='delete-invoice'?'Tööga on seotud arve. Seda tööd ei saa jäädavalt kustutada; vajadusel tühista töö.':'Toiming ebaõnnestus. Proovi uuesti.'}</div>}
    <div className="page-title-row"><h1>{job.address||'Töö'}</h1><Link className="button danger-outline" href="#delete-job">Kustuta töö</Link></div>
    {!invoice&&!job.customer_pricing?.non_billable&&(isActiveJob(job)||isCompletedJob(job))&&
      <section id="job-invoice" className="detail-card" aria-label="Töö ja arve olek">
        <StartInvoiceForm jobId={id} completed={isCompletedJob(job)}/>
      </section>}
    {showFirst&&documents}
    {job.status!=='tuhistatud'&&<WorkDayForm key={`${job.updated_at}-${dayData?.day?.revision??0}-${dayData?.entries.map(e=>e.updated_at).join()??''}`} data={formData} waitingJob={!job.planned_date?job:undefined} focusJobId={id} pricing={pricing} {...refs} requestId={crypto.randomUUID()}/>}
    {!showFirst&&documents}
    <JobPhotos manager jobId={id} photos={job.job_photos??[]} />
    <details className="detail-card"><summary>Töö andmed ja kontakt</summary><div className="top-gap"><SimpleJobDetails job={job} /></div></details>
    {!job.actual_work_time&&(invoice||job.status==='tuhistatud'||job.customer_pricing?.agreed_total==null)&&<CustomerPriceSummary job={job} invoice={invoice}/>}
    <details className="detail-card"><summary>Muud toimingud</summary><div className="stack top-gap">
      <Link className="button secondary wide" href={`/manager/jobs/${id}/manage`}>Tõsta teisele päevale</Link>
      {isActiveJob(job) && <form action={cancelJob}><input type="hidden" name="id" value={id} /><button className="button secondary wide">Tühista töö</button></form>}
    </div></details>
    <section id="delete-job" className="detail-card stack"><h2>Kustuta töö</h2><p className="muted">Teised objektid ja palgatunnid säilivad. Esitatud arvega tööd ei saa kustutada.</p><DeleteJobForm action={deleteJob} jobId={id} jobName={job.object_name || job.address || 'Töö'}/></section>
  </div>
}
