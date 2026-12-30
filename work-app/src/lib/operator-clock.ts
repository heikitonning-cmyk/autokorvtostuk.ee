import { tallinnClock, tallinnDate, calculateTime } from './payroll.ts'
import type { TimeDraft } from './work-days.ts'
export type ClockDay = {
  employee_id:string; work_date:string; started_at:string; activity:string;
  returned_at:string|null; estimated_end_at:string|null; ended_at:string|null;
  resume_break_minutes?:number; applied_resume_break_minutes?:number;
  payroll_state?:'pending'|'applied'|'review'; payroll_detail?:string|null; payroll_applied_at?:string|null;
}
export type ClockState = {enabled:boolean; employeeId?:string; base?:string|null; day?:ClockDay|null; unavailable?:boolean}
export function canStartNavigation(state:ClockState,job:{driver_employee_id?:string|null;planned_date?:string|null;status?:string;address?:string|null},date:string) {
  return state.enabled && !state.day && !!state.employeeId && state.employeeId===job.driver_employee_id &&
    job.planned_date===date && !!job.address && !['tuhistatud','tehtud','completed','vajab_jareltegevust'].includes(job.status??'')
}
export function canResumeNavigation(state:ClockState,job:Parameters<typeof canStartNavigation>[1],date:string) {
  return !!state.day?.ended_at && canStartNavigation({...state,day:null},job,date)
}
export function canReturn(state:ClockState,job:{driver_employee_id?:string|null;planned_date?:string|null;status?:string;address?:string|null},date:string) {
  return state.enabled && !!state.day && !state.day.ended_at && !state.day.returned_at && !!state.base &&
    state.employeeId===job.driver_employee_id && job.planned_date===date && job.status!=='tuhistatud' && !!job.address
}
export function clockSuggestion(day:ClockDay,pause:string):TimeDraft|null {
  const end=day.ended_at??day.estimated_end_at
  if(!end)return null
  const started=new Date(day.started_at),finished=new Date(end)
  if(!Number.isFinite(+started)||!Number.isFinite(+finished)||finished<=started||tallinnDate(started)!==day.work_date)return null
  const date=tallinnDate(finished),next=new Date(day.work_date+'T12:00:00Z')
  next.setUTCDate(next.getUTCDate()+1)
  if(date!==day.work_date&&date!==next.toISOString().slice(0,10))return null
  const missingBreak=Math.max(0,(day.resume_break_minutes??0)-(day.applied_resume_break_minutes??0))
  const totalPause=missingBreak?String(Number(pause||'0')+missingBreak):pause
  const draft={start:tallinnClock(started),end:tallinnClock(finished),pause:totalPause,overnight:date!==day.work_date}
  try{calculateTime(draft.start,draft.end,draft.pause,draft.overnight);return draft}catch{return null}
}
export const activityLabel=(activity:string)=>(({job:'Tõstukitöö',manual:'Tööpäev',maintenance:'Tõstuki hooldus',cleaning:'Koristus',repair:'Remont',other:'Muu töö'} as Record<string,string>)[activity]??'Töö')
