import { OperatorClock,JobClockActions } from '@/components/OperatorClock'
import { getClockState } from '@/app/operator/time/actions'
import { tallinnDate } from '@/lib/payroll'
import type { ClockState } from '@/lib/operator-clock'
import { workerTask } from '@/lib/worker-task'
import { JobDeliverySheet } from '@/components/JobDeliverySheet'
import { JobPhotos } from '@/components/JobPhotos'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireView } from '@/lib/session'
import { getOperatorJob } from '@/lib/queries'
import { SimpleJobDetails } from '@/components/SimpleJobDetails'

export default async function OperatorJobPage({ params }: { params: Promise<{ id: string }> }) {
  const user=await requireView('worker')
  const { id } = await params
  let job: any
  try { job = await getOperatorJob(id) } catch { notFound() }
  const clock=user.role==='operator'?await getClockState():{enabled:false} as ClockState
  const today=tallinnDate()
  const assigned=clock.enabled&&clock.employeeId===job.driver_employee_id&&job.planned_date===today
  return <div className="page narrow stack-lg"><Link className="back-link" href="/operator">← Tööplaani</Link><SimpleJobDetails job={{...job,description:workerTask(job.description)}} />{assigned&&<><OperatorClock state={clock}/><JobClockActions state={clock} job={job} date={today} showReturn/>{!clock.day&&<p className="alert">Tööpäeva algus on märkimata. Kui oled tööle asunud, registreeri algus enne saatelehe täitmist; varasema alguse parandab juhataja.</p>}</>}<JobDeliverySheet job={job}/><JobPhotos jobId={id} photos={job.job_photos??[]} /></div>
}
