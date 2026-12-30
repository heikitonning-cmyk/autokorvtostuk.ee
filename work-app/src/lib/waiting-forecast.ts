import { driverTimePreview, minuteTime } from './simple-dispatch.ts'
import { appointmentMinutes,initialCustomerPricing } from './customer-pricing.ts'
import type { PriceSettings } from './domain.ts'
import {estimateDuration,planningPrice} from './object-card.ts'
import {tallinnDate,wageCents} from './payroll.ts'
import {payrollRateForDate,type PayrollRate} from './payroll-rates.ts'
export type WaitingForecast={income:number|null;wage:number|null;wageWorkOnly?:boolean;wageMinutes?:number;crew?:number}
type RateEmployee={id:string;hourly_rate_cents:number;rate_history?:PayrollRate[]}
/** Hinnanguline palgakulu kogu objekti meeskonnale: juht koos sõiduga, teised tööaja järgi.
 *  Ainult kuvamiseks; palgakirjeid ei loo. Kinnitatud saatelehe või palgakirjete korral ei kasutata. */
export function crewForecast(job:any,employees:RateEmployee[],settings:PriceSettings):WaitingForecast|undefined {
 if(job.actual_work_time||job.status==='tuhistatud')return undefined
 const date=job.planned_date||tallinnDate()
 const person=(id:string|null|undefined)=>{const e=employees.find(x=>x.id===id);return e?{hourly_rate_cents:payrollRateForDate(e,date)}:undefined}
 const base=waitingJobForecast({...job,planned_date:null},person(job.driver_employee_id),settings)
 const pricing=initialCustomerPricing(job,settings)
 const others=(pricing.team_ids??[]).filter(id=>id!==job.driver_employee_id)
 const income=job.planned_date?null:base?.income??null
 if(!others.length)return base?{...base,income}:undefined
 const work=appointmentMinutes(job.planned_time??'',job.planned_end_time??'')??estimateDuration(pricing,job.description)
 const forecasts=others.map(id=>{const e=employees.find(x=>x.id===id);return e?helperForecast(job,pricing,e,date):null})
 if(forecasts.some(f=>!f)||(job.driver_employee_id&&base?.wage==null))return {income,wage:null}
 const wage=forecasts.reduce<number>((sum,f)=>sum+(f?.cents??0),base?.wage??0)
 return {income,wage,crew:others.length+(job.driver_employee_id?1:0),...(base?.wageWorkOnly?{wageWorkOnly:true}:{}),wageMinutes:work??undefined}
}
/** Ühe töölise hinnanguline tasu kuupäevata tööst: juhina koos sõiduga, meeskonnaliikmena töö kestuse järgi. Ainult kuvamiseks. */
export function employeeUndatedWage(job:any,employee:RateEmployee,settings:PriceSettings):{cents:number;minutes:number;partial:boolean}|null {
 if(job.planned_date||job.actual_work_time||['tuhistatud','completed','tehtud','vajab_jareltegevust'].includes(job.status))return null
 const rate={hourly_rate_cents:payrollRateForDate(employee,tallinnDate())}
 if(job.driver_employee_id===employee.id){
  const f=waitingJobForecast(job,rate,settings)
  return f?.wage!=null?{cents:f.wage,minutes:f.wageMinutes??0,partial:!!f.wageWorkOnly}:null
 }
 const pricing=initialCustomerPricing(job,settings)
 if(!(pricing.team_ids??[]).includes(employee.id))return null
 return helperForecast(job,pricing,employee,tallinnDate())
}
function helperForecast(job:any,pricing:ReturnType<typeof initialCustomerPricing>,employee:RateEmployee,date:string) {
 const rate=payrollRateForDate(employee,date)
 const p=pricing.team_time_plans?.[employee.id]
 const personal=p?driverTimePreview(minuteTime(p.start_minute),minuteTime(p.end_minute),p.next_day,String(p.break_minutes),rate):null
 if(personal)return {cents:personal.cents,minutes:personal.minutes,partial:false}
 const work=appointmentMinutes(job.planned_time??'',job.planned_end_time??'')??estimateDuration(pricing,job.description)
 return work===null?null:{cents:wageCents(work,rate),minutes:work,partial:false}
}
/** Display-only sum: dated jobs are already represented by their payroll entries. */
export function undatedWageTotal(jobs:any[],employee:RateEmployee,settings:PriceSettings) {
 return jobs.reduce((sum,j)=>sum+(employeeUndatedWage(j,employee,settings)?.cents??0),0)
}
export function waitingJobForecast(job:any,employee:{hourly_rate_cents:number}|undefined,settings:PriceSettings):WaitingForecast|undefined {
 if(job.planned_date||job.actual_work_time)return undefined
 const p=job.driver_time_plan
 const wage=p?.start_minute!=null&&p?.end_minute!=null&&employee?driverTimePreview(minuteTime(p.start_minute),minuteTime(p.end_minute),!!p.next_day,String(p.break_minutes??0),employee.hourly_rate_cents):null
 let income:number|null=null
 const pricing=initialCustomerPricing(job,settings)
 try {income=planningPrice(pricing,job.planned_time??'',job.planned_end_time??'',job.description).price.total} catch {}
 if(wage)return {income,wage:wage.cents,wageMinutes:wage.minutes}
 if(!p&&employee&&job.driver_employee_id){
   const work=appointmentMinutes(job.planned_time??'',job.planned_end_time??'')??estimateDuration(pricing,job.description)
   const before=pricing.driver_travel_before_minutes,after=pricing.driver_travel_after_minutes
   const completeTravel=before!==undefined&&after!==undefined
   const travel=(before??0)+(after??0)
   if(work!==null&&Number.isInteger(travel)&&travel>=0&&work+travel<=1440)
      return {income,wage:wageCents(work+travel,employee.hourly_rate_cents),wageWorkOnly:!completeTravel,wageMinutes:work+travel}
 }
 return {income,wage:null}
}
