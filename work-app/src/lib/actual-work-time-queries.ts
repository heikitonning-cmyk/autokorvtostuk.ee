import { actualTimesByJob } from '@/lib/actual-work-time'
import { readAllPages } from '@/lib/pagination'

// Read the immutable signed source; do not overwrite planned prices or payroll.
export async function attachActualWorkTimes<T extends {id:string;continuation_root_id?:string|null}>(db:any,jobs:T[]) {
  const roots=[...new Set(jobs.map(j=>j.continuation_root_id||j.id))]
  const times=new Map()
  for(let offset=0;offset<roots.length;offset+=100) {
    const ids=roots.slice(offset,offset+100)
    const sheets=await readAllPages<any>((a,b)=>db.from('job_delivery_sheets').select('job_id,snapshot').in('job_id',ids).order('id').range(a,b))
    for(const [id,time] of actualTimesByJob(sheets)) times.set(id,time)
  }
  return jobs.map(job=>({...job,actual_work_time:times.get(job.id)??null}))
}
