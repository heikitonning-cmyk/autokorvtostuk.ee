import test from 'node:test'
import assert from 'node:assert/strict'
import { driverDayFromJobs, unusedJobDraft } from './driver-travel.ts'
const job=(start:string,end:string,driver='a')=>({driver_employee_id:driver,planned_time:start,planned_end_time:end})
test('checkbox adds 45 minutes once at each day boundary and updates from customer clocks',()=>{
 assert.deepEqual(driverDayFromJobs([job('10:00','12:00')],'a',0),{start:'10:00',end:'12:00',overnight:false})
 assert.deepEqual(driverDayFromJobs([job('10:00','12:00')],'a',45),{start:'09:15',end:'12:45',overnight:false})
 assert.deepEqual(driverDayFromJobs([job('10:00','12:00'),job('13:00','15:00'),job('08:00','18:00','b')],'a',45),{start:'09:15',end:'15:45',overnight:false})
 assert.deepEqual(driverDayFromJobs([job('11:00','13:00')],'a',45),{start:'10:15',end:'13:45',overnight:false})
})
test('missing clocks and non-billable jobs require explicit paid time',()=>{
 assert.throws(()=>driverDayFromJobs([job('','')],'a',45))
 assert.throws(()=>driverDayFromJobs([{...job('10:00','12:00'),customer_pricing:{non_billable:true}}],'a',45))
 assert.throws(()=>driverDayFromJobs([job('00:15','01:00')],'a',45))
})
test('only untouched placeholders can be ignored on save',()=>{
 const defaults={km:0};const blank={customer_pricing:defaults,address:''}
 assert.equal(unusedJobDraft(blank,defaults),true)
 for(const field of ['address','planned_time','planned_end_time','description','contact_phone','driver_employee_id','payer_name','manager_note','site_id']){
 assert.equal(unusedJobDraft({...blank,[field]:'x'},defaults),false)
 }
 assert.equal(unusedJobDraft({...blank,customer_pricing:{km:10}},defaults),false)
})
