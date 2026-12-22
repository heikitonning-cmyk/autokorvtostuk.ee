import { notFound, redirect } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { getDispatchReferences, getJobDetail, getPricingSettings } from '@/lib/queries'
import { WorkDayForm } from '@/components/WorkDayForm'

export default async function ManagerJobEditPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser('manager')
  const { id } = await params
  let job: any
  try { job = await getJobDetail(id) } catch { notFound() }
  if(job.planned_date && job.status!=='tuhistatud') redirect(`/manager/time/days/${job.planned_date}#job-${id}`)
  const [refs, pricing] = await Promise.all([getDispatchReferences(), getPricingSettings()])
  return <div className="page narrow stack-lg"><div><p className="eyebrow">Tööplaan</p><h1>Muuda tööd</h1></div>
    <WorkDayForm data={{date:job.planned_date??'',day:null,jobs:[job],entries:[]}} waitingJob={job} pricing={pricing} requestId={crypto.randomUUID()} {...refs} />
  </div>
}
