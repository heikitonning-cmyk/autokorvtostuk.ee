import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { WorkDayForm } from '@/components/WorkDayForm'
import { getJobDetail, getDispatchReferences, getPricingSettings } from '@/lib/queries'
import { MoveJobForm } from '@/components/MoveJobForm'
import { DeleteJobForm } from '@/components/DeleteJobForm'
import { deleteJob } from '../../actions'
export default async function ManageJobPage({params}:{params:Promise<{id:string}>}) {
  await requireUser('manager')
  const {id}=await params
  let job
  try {job=await getJobDetail(id)} catch {notFound()}
  const waiting=!job.planned_date
  const refs=waiting?await getDispatchReferences():null
  const pricing=waiting?await getPricingSettings():null
  return <div className="page day-page stack-lg">
    <Link href={job.planned_date?`/manager/time/days/${job.planned_date}`:'/manager'}>← Tagasi tööde juurde</Link>
    <h1>{job.address||'Töö'}</h1>
    {waiting&&refs&&pricing?<WorkDayForm data={{date:'',day:null,jobs:[job],entries:[]}} waitingJob={job} pricing={pricing} requestId={crypto.randomUUID()} {...refs}/>:<><Link className="button primary" href={`/manager/jobs/${id}/edit`}>Muuda töö aegu ja hinda</Link><section className="detail-card stack"><h2>Tõsta teisele päevale</h2><MoveJobForm id={id} date={job.planned_date??''} version={job.updated_at}/></section></>}
    <section id="delete-job" className="detail-card stack"><h2>Kustuta ainult see töö</h2><p className="muted">Päeva teised objektid ja palgatunnid säilivad. Kui töötunde samuti ei tekkinud, paranda need päeva vaates. Esitatud arvega tööd ei saa kustutada.</p><DeleteJobForm action={deleteJob} jobId={id} jobName={job.address||'Töö'}/></section>
  </div>
}
