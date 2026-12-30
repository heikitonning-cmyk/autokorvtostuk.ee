import test from 'node:test'
import assert from 'node:assert/strict'
import { waitingJobForecast } from './waiting-forecast.ts'
import { defaultCustomerPricing } from './customer-pricing.ts'
const defaultPricing={hourlyRate:45,driverHourlyRate:0,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35,operatorWorkHourlyRate:15}
test('undated income and wages use their respective hours without posting payroll',()=>{
 const job={planned_date:null,planned_time:'10:00',planned_end_time:'14:00',customer_pricing:{...defaultCustomerPricing(defaultPricing),lift_rate:4500,driver_rate:0,operator_rate:1500,operator_work:true,drive_rate:4500,drive_minutes:60},driver_time_plan:{start_minute:555,end_minute:885,break_minutes:0,next_day:false}}
 assert.deepEqual(waitingJobForecast(job,{hourly_rate_cents:1300},defaultPricing),{income:28500,wage:7150,wageMinutes:330})
 assert.equal(waitingJobForecast({...job,planned_date:'2026-12-10'},{hourly_rate_cents:1300},defaultPricing),undefined)
 assert.deepEqual(waitingJobForecast({...job,planned_time:null,planned_end_time:null,driver_time_plan:null},{hourly_rate_cents:1300},defaultPricing),{income:null,wage:null})
})

test('helper forecast uses personal tentative times rather than the customer appointment',async()=>{
 const {employeeUndatedWage,crewForecast}=await import('./waiting-forecast.ts')
 const employee={id:'helper',hourly_rate_cents:1200}
 const job={planned_date:null,status:'kinnitatud',planned_time:'10:00',planned_end_time:'16:00',customer_pricing:{...defaultCustomerPricing(defaultPricing),team_ids:['helper'],team_time_plans:{helper:{start_minute:540,end_minute:1020,break_minutes:30,next_day:false}}}}
 assert.deepEqual(employeeUndatedWage(job,employee,defaultPricing),{cents:9000,minutes:450,partial:false})
 assert.equal(crewForecast(job,[employee],defaultPricing)?.wage,9000)
})
