import { InvoiceForm } from '@/components/InvoiceForm'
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
import { DeleteJobForm } from '@/components/DeleteJobForm'
import { InvoiceBadge } from '@/components/InvoiceBadge'
import { StartInvoiceForm } from '@/components/StartInvoiceForm'
import { getInvoice } from '@/lib/invoice-queries'
import { tallinnDate } from '@/lib/payroll'
import { isActiveJob, isCompletedJob } from '@/lib/status'
import { cancelJob, deleteJob } from '../actions'

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser('manager')
  const { id } = await params
  const query = await searchParams
  let job: any
  try { job = await getJobDetail(id) } catch { notFound() }
  const invoice=await getInvoice(id)
  const [dayData,refs,pricing]=await Promise.all([job.planned_date?getWorkDay(job.planned_date):Promise.resolve(null),getDispatchReferences(),getPricingSettings()])
  const formData=dayData?{...dayData,jobs:[...dayData.jobs].sort((a,b)=>a.id===id?-1:b.id===id?1:0)}:{date:'',day:null,jobs:[job],entries:[]}
  return <div className="page day-page stack-lg">
    <Link className="back-link" href="/manager">← Tööde juurde</Link>
    {query.saved && <div className="alert success">Töö salvestatud.</div>}
    {query.error && <div role="alert" className="alert danger">{query.error==='delete-detail'&&typeof query.message==='string'?query.message:query.error==='delete-sheet'?'Tööl on allkirjastatud saateleht. Proovitöö eemaldamiseks märgi kustutamise juures ka saatelehe ja allkirja kustutamine.':query.error==='delete-invoice'?'Tööga on seotud arve. Seda tööd ei saa jäädavalt kustutada; vajadusel tühista töö.':'Toiming ebaõnnestus. Proovi uuesti.'}</div>}
    <h1>{job.address||'Töö'}</h1>
    {job.status!=='tuhistatud'&&<WorkDayForm key={`${job.updated_at}-${dayData?.day?.revision??0}-${dayData?.entries.map(e=>e.updated_at).join()??''}`} data={formData} waitingJob={!job.planned_date?job:undefined} focusJobId={id} pricing={pricing} {...refs} requestId={crypto.randomUUID()}/>}
    <nav className="action-grid two"><a className="button secondary" href="#job-documents">Saateleht ja fotod</a><a className="button secondary" href="#job-invoice">Arve</a></nav>
    <section id="job-documents" className="stack"><SimpleJobDetails job={job} /><JobDeliverySheet job={job} manager/><JobPhotos manager jobId={id} photos={job.job_photos??[]} /></section>
    <CustomerPriceSummary job={job} invoice={invoice}/>
    <section id="job-invoice" className="detail-card stack"><h2>Arve</h2>
      {job.customer_pricing?.non_billable?<p>Tühisõit – tellijale arvet ei esitata.</p>:invoice?<><InvoiceBadge invoice={invoice} today={tallinnDate()}/><InvoiceForm key={invoice.version} invoice={invoice} today={tallinnDate()}/><Link className="button secondary wide" href={`/manager/invoices/${id}`}>Ava arve · esitatud / makstud</Link></>:(isActiveJob(job)||isCompletedJob(job))?<><p className="muted">{isCompletedJob(job)?'Selle varasema töö arvete jälgimine pole aktiveeritud.':'Lõpetatud töö ilmub automaatselt jaotusesse „Arve tegemata”.'}</p><StartInvoiceForm jobId={id} completed={isCompletedJob(job)}/></>:<p className="muted">Tühistatud tööle arvet automaatselt ei lisata.</p>}
    </section>
    <Link className="button secondary wide" href={`/manager/jobs/${id}/manage`}>Tõsta teisele päevale / kustuta</Link>
    <details className="detail-card"><summary>Muud toimingud</summary><div className="stack top-gap">
      {isActiveJob(job) && <form action={cancelJob}><input type="hidden" name="id" value={id} /><button className="button secondary wide">Tühista töö</button></form>}
      <DeleteJobForm action={deleteJob} jobId={id} jobName={job.object_name || job.address || 'Töö'} />
    </div></details>
  </div>
}
