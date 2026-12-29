type JobTime = { driver_employee_id:string; planned_time:string; planned_end_time:string; customer_pricing?:{non_billable?:boolean;driver_travel_before_minutes?:number;driver_travel_after_minutes?:number} }
export function driverDayWithTravel(jobs:JobTime[],driverId:string,buffer=45) {
  if(buffer!==0&&buffer!==45)throw new Error('Vigane sõiduaja valik.')
  return driverDayWithBuffers(jobs,driverId,buffer,buffer)
}
export function driverDayWithBuffers(jobs:JobTime[],driverId:string,before:number,after:number) {
  if([before,after].some(n=>!Number.isInteger(n)||n<0||n>1440))throw new Error('Vigane sõiduaeg.')
  const assigned=jobs.filter(job=>job.driver_employee_id===driverId)
  if(!assigned.length) throw new Error('Määra juhile kõigepealt objekt.')
  if(assigned.some(job=>job.customer_pricing?.non_billable)) throw new Error('Tühisõidu korral sisesta tegelik tööpäeva algus ja lõpp käsitsi.')
  const minute=(value:string)=>{
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error('Sisesta juhile määratud töö algus ja lõpp.')
    const [h,m]=value.split(':').map(Number)
    return h*60+m
  }
  const ranges=assigned.map(job=>{
    const start=minute(job.planned_time),end=minute(job.planned_end_time)
    if(start===end) throw new Error('Objekti algus ja lõpp peavad olema erinevad.')
    return {start,end:end<start?end+1440:end}
  })
  const start=Math.min(...ranges.map(r=>r.start))-before
  const end=Math.max(...ranges.map(r=>r.end))+after
  if(start<0||end-start>=1440) throw new Error('See sõiduaeg ületab tööpäeva piiri. Täpsusta juhi tööpäev käsitsi.')
  const clock=(n:number)=>String(Math.floor(n/60)%24).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
  return {start:clock(start),end:clock(end),overnight:end>=1440}
}

/** One paid day, even for multiple objects: only outward travel of the first and return of the last. */
export function driverDayFromPricing(jobs:JobTime[],driverId:string) {
  const assigned=jobs.filter(j=>j.driver_employee_id===driverId)
  const minute=(v:string)=>Number(v.slice(0,2))*60+Number(v.slice(3,5))
  const end=(j:JobTime)=>minute(j.planned_end_time)+(minute(j.planned_end_time)<minute(j.planned_time)?1440:0)
  const before=(j:JobTime)=>j.customer_pricing?.driver_travel_before_minutes??0
  const after=(j:JobTime)=>j.customer_pricing?.driver_travel_after_minutes??0
  // When boundary times tie, take the longer tied buffer: one conservative
  // planned span, independent of which object card is open. Manual times remain editable.
  const first=[...assigned].sort((a,b)=>minute(a.planned_time)-minute(b.planned_time)||before(b)-before(a))[0]
  const last=[...assigned].sort((a,b)=>end(b)-end(a)||after(b)-after(a))[0]
  return driverDayWithBuffers(assigned,driverId,first?before(first):0,last?after(last):0)
}

/** Treat only untouched, unsaved placeholders as empty; never discard partial work. */
export function unusedJobDraft(job:{address?:string;planned_time?:string;planned_end_time?:string;driver_employee_id?:string;description?:string;contact_phone?:string;payer_name?:string;manager_note?:string;site_id?:string;customer_pricing?:unknown},defaults:unknown) {
 return ![job.address,job.planned_time,job.planned_end_time,job.driver_employee_id,job.description,job.contact_phone,job.payer_name,job.manager_note,job.site_id].some(value=>value?.trim()) &&
 JSON.stringify(job.customer_pricing)===JSON.stringify(defaults)
}
/** A single paid span per driver: travel is added once at each end of the day. */
export function driverDayFromJobs(jobs:JobTime[],driverId:string,buffer:number) {
 const result=driverDayWithTravel(jobs,driverId,buffer)
 return result
}
