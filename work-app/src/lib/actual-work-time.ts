export type ActualWorkTime = { date:string; start:string; end:string; nextDay:boolean; minutes:number }
type Sheet = {job_id:string; snapshot:any}
export function actualTimesByJob(sheets:Sheet[]):Map<string,ActualWorkTime> {
  const result=new Map<string,ActualWorkTime>()
  for(const sheet of sheets) {
    const snapshot=sheet.snapshot
    const days=snapshot?.version===2? snapshot.days : [snapshot]
    if(!Array.isArray(days)) continue
    for(const day of days) {
      const id=day?.jobId, input=day?.input
      if(typeof id!=='string'||!input||!/^\d{4}-\d{2}-\d{2}$/.test(input.date??'')||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.start??'')||!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.end??'')||
        !Number.isInteger(day.minutes)||day.minutes<=0||day.minutes>1440) continue
      result.set(id,{date:input.date,start:input.start,end:input.end,nextDay:input.nextDay===true,minutes:day.minutes})
    }
  }
  return result
}
export function jobWithActualTime<T extends Record<string,any>>(job:T):T {
  const time=job.actual_work_time as ActualWorkTime|undefined
  if(!time) return job
  return {...job,start_planned:null,planned_date:time.date,planned_time:time.start,planned_end_time:time.end}
}
