import { OperatorClock } from '@/components/OperatorClock'
import { getClockState } from '@/app/operator/time/actions'
import { tallinnDate } from '@/lib/payroll'
import { workerTask } from '@/lib/worker-task'
import { JobDeliverySheet } from '@/components/JobDeliverySheet'
import { JobPhotos } from '@/components/JobPhotos'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireView } from '@/lib/session'
import { getOperatorJob } from '@/lib/queries'
import { getJobExtraRequests } from '@/lib/job-extra-queries'
import { jobCrew } from '@/lib/object-workflow'
import { ExtraWorkRequestForm } from '@/components/ExtraWorkRequestForm'
import { SimpleJobDetails } from '@/components/SimpleJobDetails'

export default async function OperatorJobPage({ params }: { params: Promise<{ id: string }> }) {
  await requireView('worker')
  const { id } = await params
  let job: any
  try { job = await getOperatorJob(id) } catch { notFound() }
  const clock=await getClockState()
  const today=tallinnDate()
  const requests=await getJobExtraRequests(id)
  const isCrew=clock.enabled&&!!clock.employeeId&&jobCrew(job.customer_pricing,job.driver_employee_id).includes(clock.employeeId)
  const assigned=clock.enabled&&clock.employeeId===job.driver_employee_id&&job.planned_date===today
  return <div className="page narrow stack-lg"><Link className="back-link" href="/operator">← Tööplaani</Link><SimpleJobDetails job={{...job,description:workerTask(job.description)}} />{(assigned||isCrew)&&job.planned_date===today&&<OperatorClock state={clock}/>}{isCrew&&<ExtraWorkRequestForm jobId={id} requests={requests} rows={job.customer_pricing?.work_rows??[]} canAdd={!job.actual_work_time&&job.status!=='tuhistatud'}/>}<JobDeliverySheet job={job}/><JobPhotos jobId={id} photos={job.job_photos??[]} /></div>
}
