import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { getJobDetail } from '@/lib/queries'
import { MoveJobForm } from '@/components/MoveJobForm'
import { DeleteJobForm } from '@/components/DeleteJobForm'
import { deleteJob } from '../../actions'
export default async function ManageJobPage({params}:{params:Promise<{id:string}>}) {
  await requireUser('manager')
  const {id}=await params
  let job
  try {job=await getJobDetail(id)} catch {notFound()}
  return <div className="page day-page stack-lg">
    <Link href={job.planned_date?`/manager/time/days/${job.planned_date}`:'/manager'}>← Tagasi päeva juurde</Link>
    <h1>{job.address||'Töö'}</h1>
    <section className="detail-card stack"><h2>Tõsta teisele päevale</h2><MoveJobForm id={id} date={job.planned_date??''} version={job.updated_at}/></section>
    <section className="detail-card stack"><h2>Kustuta ainult see töö</h2><p className="muted">Päeva teised objektid ja palgatunnid säilivad. Kui töötunde samuti ei tekkinud, paranda need päeva vaates. Esitatud arvega tööd ei saa kustutada.</p><DeleteJobForm action={deleteJob} jobId={id} jobName={job.address||'Töö'}/></section>
  </div>
}
