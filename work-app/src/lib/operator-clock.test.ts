import test from 'node:test'
import assert from 'node:assert/strict'
import {canStartNavigation,canResumeNavigation,canReturn,clockSuggestion,type ClockState,type ClockDay} from './operator-clock.ts'
const date='2026-12-27'
const state:ClockState={enabled:true,employeeId:'a',base:'Base'}
const job={driver_employee_id:'a',planned_date:date,status:'kinnitatud',address:'Test'}
const active:ClockDay={employee_id:'a',work_date:date,activity:'job',started_at:'2026-12-27T06:10:00Z',returned_at:null,ended_at:null,estimated_end_at:null}
test('only assigned current day may start from navigation',()=>{
  assert.equal(canStartNavigation(state,job,date),true)
  assert.equal(canStartNavigation(state,{...job,planned_date:'2026-12-28'},date),false)
  assert.equal(canStartNavigation(state,{...job,driver_employee_id:'b'},date),false)
  assert.equal(canStartNavigation(state,{...job,status:'completed'},date),false)
  assert.equal(canStartNavigation({...state,day:active},job,date),false)
  assert.equal(canStartNavigation({enabled:false},job,date),false)
})
test('return only after start and once; never from an unrelated job',()=>{
  assert.equal(canReturn(state,job,date),false)
  assert.equal(canReturn({...state,day:active},job,date),true)
  assert.equal(canReturn({...state,day:{...active,returned_at:'2026-12-27T15:00:00Z'}},job,date),false)
  assert.equal(canReturn({...state,day:active,base:null},job,date),false)
})
test('missing end stays missing; actual takes precedence over estimated; preserve break',()=>{
  assert.equal(clockSuggestion(active,'30'),null)
  const row={...active,returned_at:'2026-12-27T14:00:00Z',estimated_end_at:'2026-12-27T14:35:00Z'}
  assert.deepEqual(clockSuggestion(row,'30'),{start:'08:10',end:'16:35',pause:'30',overnight:false})
  assert.deepEqual(clockSuggestion({...row,ended_at:'2026-12-27T14:47:00Z'},'30'),{start:'08:10',end:'16:47',pause:'30',overnight:false})
  assert.equal(clockSuggestion({...row,ended_at:'2026-12-26T14:47:00Z'},'0'),null)
  assert.equal(clockSuggestion(row,'600'),null)
})
test('overnight interval follows Tallinn local date',()=>{
  assert.deepEqual(clockSuggestion({...active,started_at:'2026-12-27T20:00:00Z',ended_at:'2026-12-27T23:00:00Z'},'0'),{start:'22:00',end:'01:00',pause:'0',overnight:true})
})

test('closed day can be resumed on a current assigned job; active day, other user, completed job cannot',()=>{
  const ended={...state,day:{...active,ended_at:'2026-12-27T14:00:00Z'}}
  assert.equal(canResumeNavigation(ended,job,date),true)
  assert.equal(canStartNavigation(ended,job,date),false)
  assert.equal(canResumeNavigation({...state,day:active},job,date),false)
  assert.equal(canResumeNavigation(ended,{...job,driver_employee_id:'b'},date),false)
  assert.equal(canResumeNavigation(ended,{...job,status:'tehtud'},date),false)
  assert.equal(canResumeNavigation(ended,job,'2026-12-28'),false)
})
test('clock suggestion adds only the previously unapplied pause from a resumed shift',()=>{
  const ended={...active,ended_at:'2026-12-27T14:00:00Z',resume_break_minutes:50,applied_resume_break_minutes:20}
  assert.equal(clockSuggestion(ended,'30')?.pause,'60')
  assert.equal(clockSuggestion({...ended,applied_resume_break_minutes:50},'80')?.pause,'80')
})
