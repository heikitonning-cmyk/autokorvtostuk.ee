import { notFound, redirect } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { getJobDetail } from '@/lib/queries'

export default async function ManagerJobEditPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser('manager')
  const { id } = await params
  let job: any
  try { job = await getJobDetail(id) } catch { notFound() }
  if(job.status==='tuhistatud')redirect(`/manager/jobs/${id}`)
  redirect(`/manager/jobs/${id}?edit=1`)
}
