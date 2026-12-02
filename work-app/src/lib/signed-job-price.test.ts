import test from 'node:test'
import assert from 'node:assert/strict'
import {actualTimesByJob,jobDisplayTotalCents} from './actual-work-time.ts'
const day=(jobId:string,minutes:number,total:number)=>({jobId,input:{date:'2026-12-02',start:'10:00',end:'12:15'},minutes,total,rows:[{label:'Töö',amount:total-4500},{label:'Sõit',amount:4500}]})
test('actual time and price use the same signed snapshot, not the old 225 euro plan',()=>{
 const times=actualTimesByJob([{job_id:'stardi',snapshot:{version:1,...day('stardi',135,18000)}},{job_id:'keemikute',snapshot:{version:1,...day('keemikute',165,21000)}}])
 assert.equal(jobDisplayTotalCents({actual_work_time:times.get('stardi'),estimated_total:225}),18000)
 assert.equal(jobDisplayTotalCents({actual_work_time:times.get('keemikute'),estimated_total:225}),21000)
 assert.equal(times.get('stardi')?.rows?.reduce((sum,row)=>sum+row.amount,0),18000)
})
test('multi-day jobs use each day total, never the series grand total',()=>{
 const times=actualTimesByJob([{job_id:'a',snapshot:{version:2,total:39000,days:[day('a',135,18000),day('b',165,21000)]}}])
 assert.equal(times.get('a')?.totalCents,18000);assert.equal(times.get('b')?.totalCents,21000)
})
test('zero signed price is retained, unsigned jobs keep estimates, missing signed prices do not show stale estimates',()=>{
 const time=actualTimesByJob([{job_id:'a',snapshot:{version:1,...day('a',135,0)}}]).get('a')!
 assert.equal(jobDisplayTotalCents({actual_work_time:time,estimated_total:225}),0)
 assert.equal(jobDisplayTotalCents({estimated_total:'225.00'}),22500)
 assert.equal(jobDisplayTotalCents({}),null)
 const {totalCents,...incomplete}=time
 assert.equal(jobDisplayTotalCents({actual_work_time:incomplete,estimated_total:225}),null)
})
