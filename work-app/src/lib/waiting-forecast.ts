import { driverTimePreview, minuteTime } from './simple-dispatch.ts'
import { appointmentMinutes,initialCustomerPricing } from './customer-pricing.ts'
import type { PriceSettings } from './domain.ts'
import {estimateDuration,planningPrice} from './object-card.ts'
import {wageCents} from './payroll.ts'
export type WaitingForecast={income:number|null;wage:number|null;wageWorkOnly?:boolean;wageMinutes?:number}
export function waitingJobForecast(job:any,employee:{hourly_rate_cents:number}|undefined,settings:PriceSettings):WaitingForecast|undefined {
 if(job.planned_date||job.actual_work_time)return undefined
 const p=job.driver_time_plan
 const wage=p?.start_minute!=null&&p?.end_minute!=null&&employee?driverTimePreview(minuteTime(p.start_minute),minuteTime(p.end_minute),!!p.next_day,String(p.break_minutes??0),employee.hourly_rate_cents):null
 let income:number|null=null
 const pricing=initialCustomerPricing(job,settings)
 try {income=planningPrice(pricing,job.planned_time??'',job.planned_end_time??'',job.description).price.total} catch {}
 if(wage)return {income,wage:wage.cents}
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
