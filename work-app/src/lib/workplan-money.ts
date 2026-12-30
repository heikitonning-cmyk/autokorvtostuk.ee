import {objectPriceView} from './object-card.ts'
import {jobDisplayTotalCents} from './actual-work-time.ts'
import {billingMode} from './object-workflow.ts'

type PayrollRow={work_date:string;employee_id:string;job_id:string|null;wage_cents:number|null;end_minute:number|null}
type PayBucket={cents:number;entries:number;completed:number;running:number}
export type DayPayroll=PayBucket&{workers:Record<string,PayBucket>;jobs:Record<string,PayBucket>}
type Forecast={income:number|null;wage:number|null;wageWorkOnly?:boolean;wageMinutes?:number;crew?:number}
export type WorkplanWage={cents:number|null;running:number;scope:'day'|'job'|'shared'|'estimate'|'estimate_work_only'|'unknown';minutes?:number;crew?:number}
const bucket=():PayBucket=>({cents:0,entries:0,completed:0,running:0})
function add(b:PayBucket,e:PayrollRow){
 b.entries++
 if(e.end_minute===null||e.wage_cents===null||!Number.isFinite(Number(e.wage_cents)))b.running++
 else{b.completed++;b.cents+=Number(e.wage_cents)}
}
export function summarizeDailyPayroll(entries:PayrollRow[]){
 const costs:Record<string,DayPayroll>={}
 for(const e of entries){
  const day=costs[e.work_date]??={...bucket(),workers:{},jobs:{}}
  add(day,e);add(day.workers[e.employee_id]??=bucket(),e)
  if(e.job_id)add(day.jobs[e.job_id]??=bucket(),e)
 }
 return costs
}
export function workplanWage(job:{id:string;planned_date?:string|null;status?:string},day:DayPayroll|undefined,dayJobs:{id:string;status?:string}[],forecast?:Forecast):WorkplanWage{
 // Kuupäevata tööl ja päeval, kuhu palgatunde veel kantud ei ole, näitame selgelt märgistatud hinnangut.
 if(!job.planned_date||!day?.entries)return job.status!=='tuhistatud'&&forecast?.wage!=null?{cents:forecast.wage,running:0,scope:forecast.wageWorkOnly?'estimate_work_only':'estimate',...(forecast.wageMinutes!==undefined?{minutes:forecast.wageMinutes}:{}),...(forecast.crew!==undefined?{crew:forecast.crew}:{})}:{cents:null,running:0,scope:'unknown'}
 const active=dayJobs.filter(j=>j.status!=='tuhistatud')
 const direct=day.jobs[job.id]
 if(job.status!=='tuhistatud'&&active.length===1&&active[0].id===job.id)
  return {cents:day.completed?day.cents:null,running:day.running,scope:'day'}
 if(direct?.entries)return {cents:direct.completed?direct.cents:null,running:direct.running,scope:'job'}
 if(job.status!=='tuhistatud'&&active.length>1)return {cents:null,running:0,scope:'shared'}
 return {cents:null,running:0,scope:'unknown'}
}
export function workplanSale(job:any,forecast?:Forecast):{cents:number|null;estimated:boolean;unitHourlyRate:number|null}{
 // Keep actual signed daily amount authoritative; never invent a value from a quote for a signed sheet.
 if(job.actual_work_time)return {cents:jobDisplayTotalCents(job),estimated:false,unitHourlyRate:null}
 try{
  const view=objectPriceView(job)
  const amount=view.total??forecast?.income??null
  const estimated=amount!==null&&(view.title==='Eeldatav hind'||(job.customer_pricing&&!job.customer_pricing.non_billable&&billingMode(job.customer_pricing)==='hourly')||view.total===null)
  return {cents:amount,estimated:!!estimated,unitHourlyRate:amount===null?view.unitHourlyRate??null:null}
 }catch{return {cents:jobDisplayTotalCents(job),estimated:false,unitHourlyRate:null}}
}
