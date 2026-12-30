import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultCustomerPricing,newJobPricing} from './customer-pricing.ts'
import {deliverySnapshot,sheetDefaults,transportNotice} from './delivery-sheet.ts'
import {rowAmount} from './object-workflow.ts'
import {initialWorkers} from './work-days.ts'
import {crewForecast} from './waiting-forecast.ts'
import {workplanWage} from './workplan-money.ts'
import {jobProgress} from './object-progress.ts'
const S={hourlyRate:45,driverHourlyRate:0,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35,operatorWorkHourlyRate:15}
const P=(x={})=>({...defaultCustomerPricing(S),...x})
test('töörea summa on sama mis andmebaasis (1,005 × 1,00 € = 1,01 €)',()=>{
 assert.equal(rowAmount({id:'a',label:'x',quantity:1.005,unit:'m',rate:100,kind:'base',approved:true}),101)
})
test('saateleht: kokkulepitud sõiduaeg säilib, sisekulu ei satu tellija dokumenti',()=>{
 const job={id:'j',planned_date:'2031-01-05',planned_time:'09:00',planned_end_time:'12:00',payer_name:'N',customer_pricing:P({drive_minutes:120,other_cost_cents:5000,driver_travel_before_minutes:30})}
 const s=deliverySnapshot(job,S,{...sheetDefaults(job),withoutSignature:true})
 assert.equal(s.total,13500+9000);assert.equal(s.pricing.other_cost_cents,undefined);assert.equal(s.pricing.driver_travel_before_minutes,undefined)
})
test('saateleht hoiatab, kui transport erineb plaanist',()=>{
 const job={id:'j',customer_pricing:P()}
 assert.match(transportNotice(job,{transport:'city',km:0}),/ei olnud/)
 assert.equal(transportNotice(job,{transport:'free',km:0}),'')
})
test('tõstetud töö juhi aeg tuleb tööst, mitte 08–15',()=>{
 const w=initialWorkers({date:'2031-01-06',day:null,entries:[],jobs:[{id:'j',driver_employee_id:'d',planned_time:'10:00:00',planned_end_time:'12:00:00',customer_pricing:P({driver_travel_before_minutes:30,driver_travel_after_minutes:30})} as any]})
 assert.deepEqual([w[0].start,w[0].end],['09:30','12:30'])
})
test('kuupäevata tõstukita töö palgahinnang arvestab kogu meeskonda; avaleht ja objekt sama loogikaga',()=>{
 const emp=[{id:'a',hourly_rate_cents:1200},{id:'b',hourly_rate_cents:1000}]
 const job={id:'j',planned_date:null,status:'kinnitatud',customer_pricing:P({lift_enabled:false,billing_mode:'fixed',work_rows:[],agreed_total:0,estimate_minutes:300,team_ids:['a','b']})}
 const f=crewForecast(job,emp,S)!
 assert.equal(f.wage,6000+5000);assert.equal(f.crew,2)
 assert.equal(workplanWage(job,undefined,[],f).cents,11000)
})
test('töövoo järgmine samm',()=>{
 const base={id:'j',status:'kinnitatud',planned_date:'2031-01-01',planned_time:'10:00',driver_employee_id:'d',customer_pricing:{lift_enabled:true}}
 assert.equal(jobProgress(base,null,1)?.next?.label,'Kinnita lisatööd (1)')
 assert.equal(jobProgress(base,null)?.next?.label,'Täida saateleht')
 assert.equal(jobProgress({...base,actual_work_time:{}},{status:'draft'})?.next?.label,'Kontrolli ja saada arve')
 assert.equal(jobProgress({...base,status:'completed',actual_work_time:{}},{status:'paid'})?.next,null)
 assert.equal(jobProgress({...base,status:'tuhistatud'},null),null)
})
test('kodulehe hinnakiri: uuel tõstukitööl on Tallinna 1 h sõit',()=>{
 const p=newJobPricing(S);assert.equal(p.drive_minutes,60);assert.equal(defaultCustomerPricing(S).drive_minutes,0)
 const job={id:'j',planned_date:'2031-01-05',planned_time:'10:00',planned_end_time:'12:00',payer_name:'N',customer_pricing:p}
 assert.equal(transportNotice(job,{transport:'city',km:0}),'')
 assert.equal(deliverySnapshot(job,S,{...sheetDefaults(job),withoutSignature:true}).total,13500)
})
test('kiire aegade muutmine: "times" avab ainult ajad',async()=>{
 const {editSection,editSectionVisibility}=await import('./object-card.ts')
 assert.equal(editSection('times'),'times')
 assert.deepEqual(editSectionVisibility('times'),{work:false,pricing:false,contact:false})
})
test('töölise kuupäevata tööde palgahinnang: juht sõiduga, meeskond töö ajaga',async()=>{
 const {employeeUndatedWage}=await import('./waiting-forecast.ts')
 const sten={id:'s',hourly_rate_cents:1300}
 const horizon={id:'h',planned_date:null,status:'kinnitatud',driver_employee_id:'s',description:'Eeldatav tööaeg 6 tundi.',customer_pricing:P({driver_travel_before_minutes:60,driver_travel_after_minutes:60})}
 assert.deepEqual(employeeUndatedWage(horizon,sten,S),{cents:10400,minutes:480,partial:false})
 const team={id:'t',planned_date:null,status:'kinnitatud',driver_employee_id:null,customer_pricing:P({lift_enabled:false,estimate_minutes:300,team_ids:['s']})}
 assert.deepEqual(employeeUndatedWage(team,sten,S),{cents:6500,minutes:300,partial:false})
 assert.equal(employeeUndatedWage({...team,planned_date:'2031-01-01'},sten,S),null)
 assert.equal(employeeUndatedWage({...team,customer_pricing:P({team_ids:[]})},sten,S),null)
})
test('transport: kilomeetrid asendavad Tallinna sõiduaja, mitte ei lisandu',async()=>{
 const {customerPrice}=await import('./customer-pricing.ts')
 const {calculatePrice}=await import('./pricing.ts')
 const both=customerPrice(P({drive_minutes:60,km:40}),'09:00','12:00'),km=customerPrice(P({drive_minutes:0,km:40}),'09:00','12:00')
 assert.equal(both.drive,0);assert.equal(both.total,km.total)
 assert.ok(customerPrice(P({drive_minutes:60,km:0}),'09:00','12:00').drive>0)
 const s={hourlyRate:45,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35,operatorWorkHourlyRate:15} as any
 const legacy=calculatePrice({liftHours:3,driveHours:1,km:40,helperHours:0,adjustment:0,operatorDoesWork:false},s)
 assert.equal(legacy.drive,0);assert.equal(legacy.total,135+40)
})

test('ajad kaart on saadaval ka ootel objektil, kuid mitte lukustatud kuupäevata tööl',async()=>{
 const {canEditJobTimes}=await import('./object-card.ts')
 assert.equal(canEditJobTimes({planned_date:null,status:'kinnitatud'},true),true)
 assert.equal(canEditJobTimes({planned_date:null,status:'kinnitatud'},false),false)
 assert.equal(canEditJobTimes({planned_date:'2031-01-01',status:'tehtud'},false),true)
 assert.equal(canEditJobTimes({planned_date:null,status:'tuhistatud'},true),false)
})
test('ootel juhi plaan ei oleta kellaaegu ja arvutab 1+1 h sõiduga ajad pärast objekti aja sisestamist',async()=>{
 const {waitingDriverDraft,optionalWaitingTimePayload}=await import('./work-days.ts')
 const job={driver_employee_id:'s',planned_time:'',planned_end_time:'',customer_pricing:P({driver_travel_before_minutes:60,driver_travel_after_minutes:60})}
 const blank=waitingDriverDraft(job)
 assert.equal(blank.start,'');assert.equal(blank.end,'')
 assert.equal(optionalWaitingTimePayload(blank),null)
 const draft=waitingDriverDraft({...job,planned_time:'10:00',planned_end_time:'16:00'})
 assert.deepEqual(optionalWaitingTimePayload(draft),{start_minute:540,end_minute:1020,break_minutes:0,next_day:false})
 assert.throws(()=>optionalWaitingTimePayload({...blank,start:'09:00'}))
})
test('kellaaegadega ootel töö palgaprognoos näitab ka tasustatud minuteid',async()=>{
 const {employeeUndatedWage}=await import('./waiting-forecast.ts')
 const job={id:'h',planned_date:null,status:'kinnitatud',driver_employee_id:'s',customer_pricing:P(),driver_time_plan:{start_minute:540,end_minute:1020,break_minutes:0,next_day:false}}
 assert.deepEqual(employeeUndatedWage(job,{id:'s',hourly_rate_cents:1300},S),{cents:10400,minutes:480,partial:false})
})
test('tööliste koondprognoos sisaldab ootel töid täpselt üks kord; kuupäeva saanud töö enam ootel summasse ei lähe',async()=>{
 const {undatedWageTotal}=await import('./waiting-forecast.ts')
 const sten={id:'s',hourly_rate_cents:1300}
 const horizon={id:'h',planned_date:null,status:'kinnitatud',driver_employee_id:'s',description:'Eeldatav tööaeg 6 tundi.',customer_pricing:P({driver_travel_before_minutes:60,driver_travel_after_minutes:60})}
 assert.equal(undatedWageTotal([horizon,{...horizon,id:'dated',planned_date:'2031-02-11'},{...horizon,id:'cancelled',status:'tuhistatud'},{...horizon,id:'done',status:'tehtud'}],sten,S),10400)
})
