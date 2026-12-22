import type { TrackedInvoice } from '@/lib/invoices'
import { InvoicePanel } from './InvoicePanel'
import { actualTimesByJob, jobWithActualTime } from '@/lib/actual-work-time'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { getJobSeries } from '@/lib/job-series-queries'
import { DeliverySheetForm } from './DeliverySheetForm'
import type { SheetJob, SavedSheet } from '@/lib/delivery-sheet'

export async function JobDeliverySheet({job,manager=false,invoice}:{job:SheetJob&{status?:string;continuation_root_id?:string|null};manager?:boolean;invoice?:TrackedInvoice|null}) {
  const supabase=await createClient()
  const {rootId,jobs}=await getJobSeries(job)
  if(jobs.length&&jobs.every(j=>j.customer_pricing?.non_billable)) return null
  const {data,error}=await supabase.from('job_delivery_sheets').select('*').eq('job_id',rootId).maybeSingle()
  if(error) return <section className="detail-card"><h2>Saateleht</h2><p>Saatelehe laadimine ebaõnnestus. Palun värskenda lehte.</p></section>
  if(job.status==='tuhistatud'&&!data) return null
  const actual=actualTimesByJob(data?[data]:[])
  const displayJobs=jobs.map(day=>jobWithActualTime({...day,actual_work_time:actual.get(day.id)}))
  const root=jobs.find(j=>j.id===rootId)??job
  return <>
    {manager&&invoice&&<InvoicePanel invoice={invoice} sheet={data as SavedSheet|null} job={root}/>}
    {(!manager||!data||jobs.length>1)&&<section className="detail-card stack"><div className="day-team-heading"><h2>Töö päevad</h2>{manager&&!data&&<Link className="button secondary" href={`/manager/jobs/new?continue=${job.id}`}>+ Lisa järgmine päev</Link>}</div>
      {displayJobs.map(day=><div className="day-pay-row" key={day.id}><Link href={`/${manager?'manager':'operator'}/jobs/${day.id}`}>{day.planned_date?.split('-').reverse().join('.')} · {day.planned_time?.slice(0,5)||'—'}–{day.planned_end_time?.slice(0,5)||'—'}{day.actual_work_time?' · tegelik aeg':''}{day.actual_work_time?.nextDay?' · lõpp järgmisel päeval':''}</Link>{manager&&<Link href={`/manager/time/days/${day.planned_date}`}>Muuda tunde</Link>}</div>)}
      {jobs.length>1&&<p className="muted">Iga päeva palgatunnid on eraldi. Saatelehel on kõik {jobs.length} päeva koos.</p>}
      {manager&&data&&<small className="muted">Saateleht on salvestatud. Uue päeva jaoks lisa uus töö.</small>}
    </section>}
    <DeliverySheetForm manager={manager} job={root} jobs={jobs} initial={data as SavedSheet|null}/>
  </>
}

