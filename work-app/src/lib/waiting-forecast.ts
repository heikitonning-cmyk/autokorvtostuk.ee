import { driverTimePreview, minuteTime } from './simple-dispatch.ts'
import { customerPrice, initialCustomerPricing } from './customer-pricing.ts'
import type { PriceSettings } from './domain.ts'
export function waitingJobForecast(job:any,employee:{hourly_rate_cents:number}|undefined,settings:PriceSettings) {
 if(job.planned_date||job.actual_work_time)return undefined
 const p=job.driver_time_plan
 const wage=p&&employee?driverTimePreview(minuteTime(p.start_minute),minuteTime(p.end_minute),!!p.next_day,String(p.break_minutes??0),employee.hourly_rate_cents):null
 let income:number|null=null
 try {income=customerPrice(initialCustomerPricing(job,settings),job.planned_time??'',job.planned_end_time??'').total} catch {}
 return {income,wage:wage?.cents??null}
}
