import test from 'node:test'
import assert from 'node:assert/strict'
import { driverDayWithTravel } from './driver-travel.ts'
const job=(start:string,end:string,driver='sten')=>({driver_employee_id:driver,planned_time:start,planned_end_time:end})
test('45 minutes before first and after last object, independent of object order',()=>{
 assert.deepEqual(driverDayWithTravel([job('14:00','15:00'),job('10:00','13:00'),job('07:00','20:00','other')],'sten'),{start:'09:15',end:'15:45',overnight:false})
})
test('one object and repeated clicks use customer times, never accumulate padding',()=>{
 const jobs=[job('10:00','13:00')]
 const expected={start:'09:15',end:'13:45',overnight:false}
 assert.deepEqual(driverDayWithTravel(jobs,'sten'),expected)
 assert.deepEqual(driverDayWithTravel(jobs,'sten'),expected)
 assert.equal(jobs[0].planned_time,'10:00')
})
test('overnight and midnight arrival are represented correctly',()=>{
 assert.deepEqual(driverDayWithTravel([job('22:00','01:00')],'sten'),{start:'21:15',end:'01:45',overnight:true})
 assert.deepEqual(driverDayWithTravel([job('20:00','23:15')],'sten'),{start:'19:15',end:'00:00',overnight:true})
})
test('missing times and unsupported day boundaries fail without guessing',()=>{
 for(const jobs of [[],[job('10:00','')],[job('10:00','10:00')],[job('00:30','02:00')],[job('01:00','00:30')]]) assert.throws(()=>driverDayWithTravel(jobs,'sten'))
})

test('juhi sõidupuhvrid lähtuvad päeva esimesest ja viimasest objektist, mitte vormi järjekorrast',async()=>{
 const {driverDayFromPricing}=await import('./driver-travel.ts')
 const first={...job('10:00','12:00'),customer_pricing:{driver_travel_before_minutes:60,driver_travel_after_minutes:60}}
 const last={...job('14:00','16:00'),customer_pricing:{driver_travel_before_minutes:45,driver_travel_after_minutes:20}}
 const next={...job('12:45','13:30'),customer_pricing:{driver_travel_before_minutes:120,driver_travel_after_minutes:120}}
 assert.deepEqual(driverDayFromPricing([last,next,first],'sten'),{start:'09:00',end:'16:20',overnight:false})
 assert.deepEqual(driverDayFromPricing([first,last,next],'sten'),{start:'09:00',end:'16:20',overnight:false})
 assert.deepEqual(driverDayFromPricing([first],'sten'),{start:'09:00',end:'13:00',overnight:false})
})

test('equal earliest start uses the longest tied outward buffer regardless of selected object',async()=>{
 const {driverDayFromPricing}=await import('./driver-travel.ts')
 const a={...job('10:00','12:00'),customer_pricing:{driver_travel_before_minutes:60}}
 const b={...job('10:00','16:00'),customer_pricing:{driver_travel_before_minutes:15,driver_travel_after_minutes:30}}
 for(const jobs of [[a,b],[b,a]]) assert.deepEqual(driverDayFromPricing(jobs,'sten'),{start:'09:00',end:'16:30',overnight:false})
})

test('equal latest overnight end uses the longest tied return buffer regardless of selected object',async()=>{
 const {driverDayFromPricing}=await import('./driver-travel.ts')
 const a={...job('20:00','01:00'),customer_pricing:{driver_travel_before_minutes:45,driver_travel_after_minutes:10}}
 const b={...job('22:00','01:00'),customer_pricing:{driver_travel_after_minutes:60}}
 for(const jobs of [[a,b],[b,a]]) assert.deepEqual(driverDayFromPricing(jobs,'sten'),{start:'19:15',end:'02:00',overnight:true})
})
