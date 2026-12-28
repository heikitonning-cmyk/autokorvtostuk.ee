import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultCustomerPricing} from './customer-pricing.ts'
import {waitingJobForecast} from './waiting-forecast.ts'
import {summarizeDailyPayroll,workplanWage,workplanSale} from './workplan-money.ts'
const settings={hourlyRate:45,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35}
const date='2027-01-03'
const kalamaja={id:'k',planned_date:date,status:'kinnitatud',customer_pricing:{...defaultCustomerPricing(settings),lift_enabled:false,agreed_total:20900}}
const horizon={id:'h',planned_date:null,status:'kinnitatud',description:'Tõstukirent. Eeldatav tööaeg 6 tundi.',customer_pricing:{...defaultCustomerPricing(settings),lift_rate:4000,km:97}}
const entries=[{work_date:date,employee_id:'sven',job_id:null,wage_cents:2600,end_minute:720},{work_date:date,employee_id:'sten',job_id:null,wage_cents:2600,end_minute:720}]
test('Horizon card shows the 337 estimate even without a date or driver; wage stays unknown',()=>{
 const forecast=waitingJobForecast(horizon,undefined,settings)
 assert.equal(forecast?.income,33700)
 assert.equal(forecast?.wage,null)
 assert.deepEqual(workplanSale(horizon,forecast),{cents:33700,estimated:true,unitHourlyRate:null})
 assert.deepEqual(workplanWage(horizon,undefined,[],forecast),{cents:null,running:0,scope:'unknown'})
})
test('one active no-lift job shows both workers day wages, not just assigned driver',()=>{
 const payroll=summarizeDailyPayroll(entries)
 assert.equal(payroll[date].cents,5200)
 assert.deepEqual(workplanSale(kalamaja),{cents:20900,estimated:false,unitHourlyRate:null})
 assert.deepEqual(workplanWage(kalamaja,payroll[date],[kalamaja]),{cents:5200,running:0,scope:'day'})
})
test('multiple jobs do not each inherit the same day wages; explicit job-linked entries are shown separately',()=>{
 const other={id:'other',planned_date:date,status:'kinnitatud'}
 const payroll=summarizeDailyPayroll(entries)
 for(const job of [kalamaja,other])assert.deepEqual(workplanWage(job,payroll[date],[kalamaja,other]),{cents:null,running:0,scope:'shared'})
 const assigned=summarizeDailyPayroll([{...entries[0],job_id:'k'},entries[1]])
 assert.deepEqual(workplanWage(kalamaja,assigned[date],[kalamaja,other]),{cents:2600,running:0,scope:'job'})
 assert.deepEqual(workplanWage(other,assigned[date],[kalamaja,other]),{cents:null,running:0,scope:'shared'})
})
test('draft unknown and running payroll do not appear as complete zero; canceled jobs do not inherit wages',()=>{
 const running=summarizeDailyPayroll([{...entries[0],wage_cents:null,end_minute:null}])
 assert.deepEqual(workplanWage(kalamaja,running[date],[kalamaja]),{cents:null,running:1,scope:'day'})
 assert.deepEqual(workplanWage({...kalamaja,status:'tuhistatud'},summarizeDailyPayroll(entries)[date],[kalamaja]),{cents:null,running:0,scope:'unknown'})
})
test('signed actual amount remains authoritative; unknown hourly duration shows the hourly rate',()=>{
 const signed={...kalamaja,actual_work_time:{date,start:'10:00',end:'11:00',nextDay:false,minutes:60,totalCents:19000}}
 assert.deepEqual(workplanSale(signed),{cents:19000,estimated:false,unitHourlyRate:null})
 const unknown={...horizon,description:'Aeg määramata'}
 assert.deepEqual(workplanSale(unknown),{cents:null,estimated:false,unitHourlyRate:4000})
})
test('assigned driver gets a clearly work-only wage estimate without an invented schedule or driving duration',()=>{
 const assigned={...horizon,driver_employee_id:'sten'}
 const forecast=waitingJobForecast(assigned,{hourly_rate_cents:1300},settings)
 assert.equal(forecast?.wage,7800)
 assert.equal(forecast?.wageWorkOnly,true)
 assert.deepEqual(workplanWage(assigned,undefined,[],forecast),{cents:7800,running:0,scope:'estimate_work_only',minutes:360})
})

test('Horizon 6 hours plus 1+1 hours of separately agreed travel gives 104 euros wages, not extra customer billing',()=>{
 const assigned={...horizon,driver_employee_id:'sten',customer_pricing:{...horizon.customer_pricing,driver_travel_before_minutes:60,driver_travel_after_minutes:60}}
 const forecast=waitingJobForecast(assigned,{hourly_rate_cents:1300},settings)
 assert.equal(forecast?.income,33700)
 assert.equal(forecast?.wage,10400)
 assert.equal(forecast?.wageMinutes,480)
 assert.deepEqual(workplanWage(assigned,undefined,[],forecast),{cents:10400,running:0,scope:'estimate',minutes:480})
})
test('when date and appointment are later set, explicit before/after travel yields the planned 8-hour driver span',async()=>{
 const {driverDayWithBuffers}=await import('./driver-travel.ts')
 assert.deepEqual(driverDayWithBuffers([{driver_employee_id:'sten',planned_time:'10:00',planned_end_time:'16:00'}],'sten',60,60),{start:'09:00',end:'17:00',overnight:false})
 assert.throws(()=>driverDayWithBuffers([{driver_employee_id:'sten',planned_time:'',planned_end_time:''}],'sten',60,60))
})
