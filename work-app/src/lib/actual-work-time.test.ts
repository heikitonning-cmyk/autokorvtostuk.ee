import test from 'node:test'
import assert from 'node:assert/strict'
import { actualTimesByJob, jobWithActualTime } from './actual-work-time.ts'
const day=(jobId:string,start='12:15',end='15:00')=>({jobId,input:{date:'2026-12-02',start,end,nextDay:false},minutes:165})
test('signed actual time replaces displayed schedule without mutating planned data or payroll',()=>{
 const original={id:'a',planned_time:'10:00',planned_end_time:'13:00',start_planned:'2026-12-02T08:00:00Z',estimated_total:180,wage_cents:2600}
 const time=actualTimesByJob([{job_id:'a',snapshot:{version:1,...day('a')}}]).get('a')
 const result=jobWithActualTime({...original,actual_work_time:time})
 assert.equal(result.planned_time,'12:15');assert.equal(result.planned_end_time,'15:00');assert.equal(result.start_planned,null)
 assert.equal(original.planned_time,'10:00');assert.equal(result.estimated_total,180);assert.equal(result.wage_cents,2600)
})
test('each continuation receives only its own signed day; unsiged jobs keep plan',()=>{
 const times=actualTimesByJob([{job_id:'a',snapshot:{version:2,days:[day('a','09:00','11:45'),day('b')]}}])
 assert.equal(times.get('a')?.start,'09:00');assert.equal(times.get('b')?.start,'12:15');assert.equal(times.has('c'),false)
 const planned={id:'c',planned_time:'08:00'};assert.equal(jobWithActualTime(planned),planned)
})
test('zero duration no-charge and malformed snapshots are not actual appointments',()=>{
 assert.equal(actualTimesByJob([{job_id:'a',snapshot:{version:2,days:[{...day('a'),minutes:0},{...day('b'),input:{start:'99:99'}}]}}]).size,0)
})
test('overnight end and duration survive display mapping',()=>{
 const times=actualTimesByJob([{job_id:'a',snapshot:{version:1,...day('a','23:30','01:00'),minutes:90,input:{date:'2026-12-02',start:'23:30',end:'01:00',nextDay:true}}}])
 assert.equal(times.get('a')?.nextDay,true);assert.equal(times.get('a')?.minutes,90)
})
