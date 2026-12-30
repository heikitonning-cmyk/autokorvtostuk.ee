'use client'
import Link from 'next/link'
import { clockSuggestion,activityLabel,type ClockDay } from '@/lib/operator-clock'
import { tallinnClock } from '@/lib/payroll'
import { continuationSchedule } from '@/lib/job-series'
import type { DayJob } from '@/lib/work-days'
import { driverDayFromPricing, unusedJobDraft } from '@/lib/driver-travel'
import { payrollRateForDate } from '@/lib/payroll-rates'
import type { PriceSettings } from '@/lib/domain'
import {editSectionVisibility,planningPrice,type ObjectEditSection} from '@/lib/object-card'
import { CustomerPriceSummary } from '@/components/CustomerPriceSummary'
import { CustomerPriceFields } from '@/components/CustomerPriceFields'
import { billingMode, continuationPricing, duplicatePricing, editableWorkRows, withWorkRows, jobCrew, priceTemplate, type JobTemplate,type ExtraRequest } from '@/lib/object-workflow'
import { customerPrice, newJobPricing as defaultCustomerPricing, initialCustomerPricing, type CustomerPricing } from '@/lib/customer-pricing'
import { startTransition, useActionState, useState } from 'react'
import {waitingJobForecast} from '@/lib/waiting-forecast'
import { saveWorkDay } from '@/app/manager/time/day-actions'
import { calculateTime, tallinnDate, euros, hours, parseRate, totals, wageCents, type ActionState } from '@/lib/payroll'
import { visibleDispatchSites, type DispatchEmployee, type DispatchSite } from '@/lib/simple-dispatch'
import { applySharedTime, dayDefaults, dayExpected, initialWorkers, timePayload, optionalWaitingTimePayload, timeDraft as timePayloadDraft, type DayData, type TimeDraft, type WorkerDraft } from '@/lib/work-days'

type JobDraft={customer_id?:string|null;manager_note:string;payer_name:string;id:string;address:string;planned_time:string;planned_end_time:string;contact_phone:string;description:string;driver_employee_id:string;site_id:string;customer_pricing:CustomerPricing}
function TimeInputs({value,onChange,prefix,optional=false}:{value:TimeDraft;onChange:(value:TimeDraft)=>void;prefix:string;optional?:boolean}) {
  return <><div className="form-grid two"><label>{prefix} algus<input type="time" required={!optional} value={value.start} onChange={e=>onChange({...value,start:e.target.value})}/></label><label>{prefix} lõpp<input type="time" required={!optional} value={value.end} onChange={e=>onChange({...value,end:e.target.value})}/></label></div>
    <details><summary>Paus ja öötöö{Number(value.pause)>0?` · ${value.pause} min`:''}{value.overnight?' · järgmine päev':''}</summary><div className="form-grid two top-gap"><label>Tasustamata paus, min<input type="number" min={0} max={1439} value={value.pause} onChange={e=>onChange({...value,pause:e.target.value})}/></label><label className="check-row"><input type="checkbox" checked={value.overnight} onChange={e=>onChange({...value,overnight:e.target.checked})}/> Lõpp järgmisel päeval</label></div></details></>
}
function SavedAddress({sites,onChoose}:{sites:DispatchSite[];onChoose:(site:DispatchSite)=>void}) {
  const [search,setSearch]=useState(''),[neste,setNeste]=useState(false)
  return <details><summary>Vali salvestatud aadress</summary><div className="stack top-gap"><input aria-label="Otsi aadressi" placeholder="Otsi aadressi" value={search} onChange={e=>setSearch(e.target.value)}/><label className="check-row"><input type="checkbox" checked={neste} onChange={e=>setNeste(e.target.checked)}/> Näita Neste aadresse</label><select aria-label="Salvestatud aadress" value="" onChange={e=>{const site=sites.find(s=>s.id===e.target.value);if(site) onChoose(site)}}><option value="">Vali aadress</option>{visibleDispatchSites(sites,neste,search).map(s=><option key={s.id} value={s.id}>{s.address||s.name}</option>)}</select></div></details>
}
export function WorkDayForm({data,employees,sites,requestId,newJobId,pricing,continuation,copyJob,waitingJob,focusJobId,section,contactEmailDefault,extraRequests=[],clockRows=[]}:{section?:ObjectEditSection;contactEmailDefault?:string;clockRows?:ClockDay[];data:DayData;employees:DispatchEmployee[];sites:DispatchSite[];requestId:string;newJobId?:string;pricing:PriceSettings;continuation?:{job:DayJob;data:DayData};copyJob?:DayJob;waitingJob?:any;focusJobId?:string;extraRequests?:ExtraRequest[]}) {
  const visible=editSectionVisibility(section)
  const [date,setDate]=useState(data.date)
  const [waiting,setWaiting]=useState(!data.date)
  const [waitingReason,setWaitingReason]=useState(waitingJob?.waiting_reason??'')
  const [state,action,pending]=useActionState(saveWorkDay,{} as ActionState)
  const [initialSchedule]=useState(()=>{
    if(continuation) return continuationSchedule(data,continuation.data)
    if(waitingJob) {
      const blank={start:'',end:'',pause:'0',overnight:false}
      const plan=waitingJob.driver_time_plan?.start_minute!=null&&waitingJob.driver_time_plan?.end_minute!=null?timePayloadDraft(waitingJob.driver_time_plan):blank
      const members=jobCrew(waitingJob.customer_pricing,waitingJob.driver_employee_id)
      return {day:plan,workers:members.map(id=>({id,...(id===waitingJob.driver_employee_id?plan:waitingJob.customer_pricing?.team_time_plans?.[id]?timePayloadDraft(waitingJob.customer_pricing.team_time_plans[id]):blank),override:true}))}
    }
    const workers=initialWorkers(data)
    const day=dayDefaults(data)
    // A single worker's saved effective time is the whole paid day. Keep their
    // exact hours and pause, without showing the same day as a separate override.
    if(workers.length===1&&workers[0].override) {
      const {start,end,pause,overnight}=workers[0]
      return {day:{start,end,pause,overnight},workers:[{...workers[0],override:false}]}
    }
    return {day,workers}
  })
  const [shared,setShared]=useState(initialSchedule.day),[workerDrafts,setWorkers]=useState<WorkerDraft[]>(initialSchedule.workers)
  const blank=(id:string):JobDraft=>({id,manager_note:'',payer_name:'',address:'',planned_time:'',planned_end_time:'',contact_phone:'',description:'',driver_employee_id:'',site_id:'',customer_pricing:defaultCustomerPricing(pricing)})
  const initialPrice=(j:DayJob)=>{const p=initialCustomerPricing(j,pricing);return visible.pricing&&j.id===focusJobId&&!j.actual_work_time&&p.work_rows===undefined&&billingMode(p)==='fixed'?withWorkRows(p,'fixed',editableWorkRows(p,j.manager_notes?.content??'')):p}
  const [allJobs,setJobs]=useState<JobDraft[]>(()=>[...data.jobs.map(j=>({id:j.id,customer_id:j.customer_id??'',manager_note:j.manager_notes?.content??'',payer_name:j.payer_name??'',address:j.address??'',planned_time:j.planned_time?.slice(0,5)??'',planned_end_time:j.planned_end_time?.slice(0,5)??'',contact_phone:j.contact_phone??'',description:j.description??'',driver_employee_id:j.driver_employee_id??'',site_id:j.site_id??'',customer_pricing:initialPrice(j)})),...(newJobId?[continuation?{...blank(newJobId),...continuation.job,id:newJobId,manager_note:continuation.job.manager_notes?.content??'',payer_name:continuation.job.payer_name??'',address:continuation.job.address??'',planned_time:continuation.job.planned_time?.slice(0,5)??'',planned_end_time:continuation.job.planned_end_time?.slice(0,5)??'',contact_phone:continuation.job.contact_phone??'',description:continuation.job.description??'',driver_employee_id:continuation.job.driver_employee_id??'',site_id:continuation.job.site_id??'',customer_pricing:continuationPricing(initialCustomerPricing(continuation.job,pricing))}:copyJob?{...blank(newJobId),address:copyJob.address??'',site_id:copyJob.site_id??'',contact_phone:copyJob.contact_phone??'',payer_name:copyJob.payer_name??'',description:copyJob.description??'',customer_pricing:duplicatePricing(initialCustomerPricing(copyJob,pricing))}:blank(newJobId)]:[])])
  const jobs=waiting&&!waitingJob?allJobs.filter(j=>!data.jobs.some(old=>old.id===j.id)):allJobs
  const actualTimes=new Map(data.jobs.map(j=>[j.id,j.actual_work_time]))
  // Automatic mode is always based on per-object travel buffers, never on a second
  // hard-coded offset. Already saved manual/clocked payroll is retained.
  const [autoTimes,setAutoTimes]=useState<Record<string,boolean>>(()=>Object.fromEntries(initialSchedule.workers.map(w=>{
    if(clockRows.some(c=>c.employee_id===w.id&&c.ended_at&&c.payroll_state==='applied'))return [w.id,false]
    if(waitingJob)return [w.id,w.id===waitingJob.driver_employee_id?!waitingJob.driver_time_plan:!waitingJob.customer_pricing?.team_time_plans?.[w.id]]
    if(!focusJobId&&!data.entries.length&&!continuation)return [w.id,true]
    if(focusJobId&&!waitingJob)return [w.id,false]
    const current=w.override?w:initialSchedule.day
    try {
      const derived=driverDayFromPricing(jobs.map(j=>{const t=actualTimes.get(j.id);return t?{...j,planned_time:t.start,planned_end_time:t.end}:j}),w.id)
      return [w.id,derived.start===current.start&&derived.end===current.end&&derived.overnight===current.overnight]
    }catch{return [w.id,false]}
  })))
  const savedIds=new Set(data.jobs.map(j=>j.id))
  const submittedJobs=jobs.filter(j=>savedIds.has(j.id)||!unusedJobDraft(j,defaultCustomerPricing(pricing)))
  const selectedWorkers=(waiting||waitingJob?workerDrafts.filter(w=>submittedJobs.some(j=>jobCrew(j.customer_pricing,j.driver_employee_id).includes(w.id))):workerDrafts).filter(w=>!autoTimes[w.id]||initialSchedule.workers.some(old=>old.id===w.id)||submittedJobs.some(j=>jobCrew(j.customer_pricing,j.driver_employee_id).includes(w.id)))
  let automaticError=''
  const generated:WorkerDraft[]=[]
  if(waitingJob||newJobId){
    for(const id of new Set(submittedJobs.flatMap(j=>jobCrew(j.customer_pricing,j.driver_employee_id)))){
      if(!selectedWorkers.some(w=>w.id===id))generated.push({id,start:'',end:'',pause:'0',overnight:false,override:true})
    }
  }
  const workers=[...selectedWorkers,...generated].map(w=>{
    const assigned=submittedJobs.filter(j=>jobCrew(j.customer_pricing,j.driver_employee_id).includes(w.id)).map(j=>{
      const t=actualTimes.get(j.id),clocks=t?{...j,planned_time:t.start,planned_end_time:t.end}:j
      return j.driver_employee_id===w.id?clocks:{...clocks,driver_employee_id:w.id,customer_pricing:{...clocks.customer_pricing,driver_travel_before_minutes:0,driver_travel_after_minutes:0}}
    })
    if(!(autoTimes[w.id]||generated.some(g=>g.id===w.id))||!assigned.length)return w
    if(waiting&&assigned.some(j=>!j.planned_time||!j.planned_end_time||j.customer_pricing.non_billable))return {...w,start:'',end:'',override:true}
    try {
      const times=driverDayFromPricing(assigned,w.id)
      return {...w,...times,override:true}
    } catch(e){automaticError=(e as Error).message;return {...w,start:'',end:'',override:true}}
  })
  const dayTime=workers.length===1&&workers[0].override?workers[0]:shared
  const [localError,setLocalError]=useState('')
  const [draftRequest]=useState(requestId)
  const [expected]=useState(()=>dayExpected(data))
  const updateJob=(id:string,patch:Partial<JobDraft>)=>setJobs(list=>list.map(j=>j.id===id?{...j,...patch}:j))
  const updateWorker=(id:string,patch:Partial<WorkerDraft>)=>setWorkers(list=>list.map(w=>w.id===id?{...w,...patch}:w))
  const workerName=(w:WorkerDraft)=>w.is_new?w.name||'Uus tööline':employees.find(e=>e.id===w.id)?.name??'Tööline'
  const rate=(w:WorkerDraft)=>w.is_new?parseRate(w.rate??''):payrollRateForDate(employees.find(e=>e.id===w.id)??{hourly_rate_cents:0},date||tallinnDate(),date===data.date?data.entries.find(e=>e.employee_id===w.id)?.hourly_rate_cents:undefined)
  let error='',preview:{id:string;name:string;minutes:number;cents:number}[]=[]
  try {
    if(automaticError)throw new Error(automaticError)
    if(!waitingJob&&!waiting)timePayload(dayTime)
    preview=workers.flatMap(w=>{
      const v=w.override?w:shared
      if(waiting&&!optionalWaitingTimePayload(v))return []
      const minutes=calculateTime(v.start,v.end,v.pause,v.overnight).paidMinutes
      return [{id:w.id,name:workerName(w),minutes,cents:wageCents(minutes,rate(w))}]
    })
  } catch(e) {error=(e as Error).message}
  const detailsOnly=!!focusJobId&&(section==='pricing'||section==='contact')
  if(detailsOnly)error=''
  let pricingError=''
  try {for(const j of jobs) customerPrice(j.customer_pricing,j.planned_time,j.planned_end_time)} catch(e){pricingError=(e as Error).message}
  const assignDriver=(job:JobDraft,id:string)=>{
    if(id&&!workerDrafts.some(w=>w.id===id)) {
      setWorkers(list=>[...list,{id,...shared,override:false}])
      setAutoTimes(old=>({...old,[id]:true}))
    }
    updateJob(job.id,{driver_employee_id:id,customer_pricing:{...job.customer_pricing,team_ids:(job.customer_pricing.team_ids??[]).filter(member=>member!==job.driver_employee_id&&member!==id)}})
  }
  const addTeamMember=(job:JobDraft,id:string)=>{
    const team=jobCrew(job.customer_pricing,job.driver_employee_id)
    if(!team.includes(id))updateJob(job.id,{customer_pricing:{...job.customer_pricing,team_ids:[...(job.customer_pricing.team_ids??[]),id]}})
    if(!workers.some(w=>w.id===id)){
      setWorkers(list=>[...list,{id,start:'',end:'',pause:'0',overnight:false,override:true}])
      setAutoTimes(old=>({...old,[id]:true}))
    }
  }
  const removeTeamMember=(job:JobDraft,id:string)=>{
    if(job.driver_employee_id===id)return
    updateJob(job.id,{customer_pricing:{...job.customer_pricing,team_ids:(job.customer_pricing.team_ids??[]).filter(x=>x!==id)}})
    if(!jobs.some(j=>j.id!==job.id&&jobCrew(j.customer_pricing,j.driver_employee_id).includes(id))&&!data.entries.some(e=>e.employee_id===id)){
      setWorkers(list=>list.filter(w=>w.id!==id));setAutoTimes(old=>({...old,[id]:false}))
    }
  }
  const crewEditor=(job:JobDraft,locked:boolean)=>{
    const team=jobCrew(job.customer_pricing,job.driver_employee_id)
    return <div className="stack direct-crew-editor"><strong>Töömehed objektil</strong>
      {job.customer_pricing.lift_enabled&&<label>Tõstukijuht<select aria-label="Tõstukijuht" value={job.driver_employee_id} disabled={locked} onChange={e=>assignDriver(job,e.target.value)}><option value="">Määran hiljem</option>{employees.filter(e=>e.active||team.includes(e.id)).map(e=><option key={e.id} value={e.id}>{e.name}</option>)}{workers.filter(w=>w.is_new).map(w=><option key={w.id} value={w.id}>{workerName(w)}</option>)}</select></label>}
      <div className="day-worker-choices">{employees.filter(e=>e.active||team.includes(e.id)).map(e=><label className="day-worker-chip" key={e.id}><input type="checkbox" checked={team.includes(e.id)} disabled={e.id===job.driver_employee_id||locked} onChange={event=>event.target.checked?addTeamMember(job,e.id):removeTeamMember(job,e.id)}/>{e.name}</label>)}</div>
      {!locked&&data.jobs.length===1&&data.entries.length>0&&<button type="button" className="text-button" onClick={()=>updateJob(job.id,{customer_pricing:{...job.customer_pricing,team_ids:[...new Set([...(job.customer_pricing.team_ids??[]),...data.entries.map(e=>e.employee_id).filter(id=>id!==job.driver_employee_id)])]}})}>Kasuta päeva töömehi</button>}
      {!locked&&team.filter(id=>!workers.some(w=>w.id===id)).map(id=><button type="button" className="button secondary" key={id} onClick={()=>addTeamMember(job,id)}>Lisa {employees.find(e=>e.id===id)?.name??'töölise'} palgatunnid</button>)}
      {!locked&&<small>Vali töömehed otse siit. Objektile lisatud töömehe aega saad all muuta. Eemaldamine ei kustuta juba salvestatud palgatunde.</small>}
    </div>
  }
  const manualTime=(worker:WorkerDraft,value:TimeDraft)=>{
    setAutoTimes(old=>({...old,[worker.id]:false}))
    setWorkers(list=>list.some(w=>w.id===worker.id)?list.map(w=>w.id===worker.id?{...w,...value,override:true}:w):[...list,{...worker,...value,override:true}])
  }
  const changeTravel=(job:JobDraft,patch:Partial<CustomerPricing>)=>{
    updateJob(job.id,{customer_pricing:{...job.customer_pricing,...patch}})
    if(job.driver_employee_id)setAutoTimes(old=>({...old,[job.driver_employee_id]:true}))
  }
  /** One reusable editor for new jobs, waiting jobs, day view and the quick-time card. */
  const driverEditor=(job:JobDraft,worker:WorkerDraft|undefined,locked:boolean)=>{
    if(!job.driver_employee_id)return null
    const p=job.customer_pricing,auto=!!autoTimes[job.driver_employee_id]
    const v=worker?(worker.override?worker:shared):null,pay=preview.find(w=>w.id===job.driver_employee_id)
    let estimate:ReturnType<typeof waitingJobForecast>
    if(waiting&&!pay){
      estimate=waitingJobForecast({...job,planned_date:null,driver_time_plan:null},employees.find(e=>e.id===job.driver_employee_id),pricing)
    }
    const travel=(minutes:number)=>changeTravel(job,{driver_travel_before_minutes:minutes,driver_travel_after_minutes:minutes})
    return <div className="stack driver-time-editor">
      <div className="day-team-heading"><strong>{workerName(worker??{id:job.driver_employee_id} as WorkerDraft)} · juhi tööaeg</strong>{pay&&<span>{hours(pay.minutes)} · {euros(pay.cents)}</span>}</div>
      {!locked&&<><div className="form-grid two">
        <label>Kohalesõit, min<input type="number" min="0" max="1440" step="1" value={p.driver_travel_before_minutes??''} placeholder="Määramata" onChange={e=>changeTravel(job,{driver_travel_before_minutes:e.target.value===''?undefined:Number(e.target.value)})}/></label>
        <label>Tagasisõit, min<input type="number" min="0" max="1440" step="1" value={p.driver_travel_after_minutes??''} placeholder="Määramata" onChange={e=>changeTravel(job,{driver_travel_after_minutes:e.target.value===''?undefined:Number(e.target.value)})}/></label>
      </div>
      <div className="driver-travel-presets"><button type="button" className="button secondary" onClick={()=>travel(45)}>+45 / +45 min</button><button type="button" className="button secondary" onClick={()=>travel(60)}>+1 / +1 h</button><button type="button" className="button secondary" onClick={()=>travel(0)}>Sõiduta</button></div>
      <small>Juhi palgale arvestatav sõit, mitte tellija transporditasu. Mitme objekti korral arvestatakse sõit üks kord päeva alguses ja lõpus.</small></>}
      {v&&worker&&<><TimeInputs prefix="Juhi tööaja" value={v} optional={waiting} onChange={value=>manualTime(worker,value)}/>
      <div className="row-between"><small>{auto?'Aeg arvutatakse objekti aja ja sõidu järgi.':'Juhi aeg on käsitsi määratud.'}</small><button type="button" className="text-button" onClick={()=>setAutoTimes(old=>({...old,[job.driver_employee_id]:true}))}>Arvuta automaatselt</button></div></>}
      {!v&&<small>Juhi ajad tekivad pärast objekti aja ja sõidu määramist.</small>}
      {estimate?.wage!=null&&<p><strong>Eeldatav palgakulu: {euros(estimate.wage)}</strong>{estimate.wageMinutes!=null?` · ${hours(estimate.wageMinutes)}`:''}{estimate.wageWorkOnly?' · sõiduaeg täpsustamata':''}</p>}
    </div>
  }
  const before=totals(data.entries),after=preview.reduce((s,w)=>s+w.cents,0)
  const running=detailsOnly?[]:data.entries.filter(e=>e.end_minute===null)
  return <form action={action} onSubmit={e=>{
    e.preventDefault();setLocalError('')
    try {
      if(newJobId&&!submittedJobs.length)throw new Error('Sisesta vähemalt ühe objekti aadress.')
      for(const j of submittedJobs) customerPrice(j.customer_pricing,j.planned_time,j.planned_end_time)
      const details=!!focusJobId&&(section==='pricing'||section==='contact')
      if(!details&&automaticError)throw new Error(automaticError)
      const payload={details,returnJobId:focusJobId,waiting,waitingOrigin:!!waitingJob,waitingReason,requestId:draftRequest,...(continuation?{continuation:{sourceId:continuation.job.id,newJobId,sourceUpdatedAt:continuation.job.updated_at}}:{}),expected,day:details||waitingJob||waiting?null:timePayload(dayTime),jobs:submittedJobs,workers:details?[]:workers.flatMap(w=>{
        const plan=waiting?optionalWaitingTimePayload(w.override?w:shared):timePayload(w.override?w:shared)
        return plan?[{id:w.id,override:w.override,...plan,...(w.is_new?{is_new:true,name:w.name,hourly_rate_cents:rate(w)}:{})}]:[]
      })}
      const form=new FormData();form.set('date',data.date);form.set('targetDate',waiting?'':date);form.set('payload',JSON.stringify(payload))
      const submitter=(e.nativeEvent as SubmitEvent).submitter
      if(submitter instanceof HTMLButtonElement&&submitter.value==='send'){
        const ids=submittedJobs.filter(j=>newJobId?!savedIds.has(j.id):focusJobId?j.id===focusJobId||!savedIds.has(j.id):true).map(j=>j.id)
        form.set('notifyJobIds',JSON.stringify(ids))
      }
      startTransition(()=>action(form))
    } catch(err){setLocalError((err as Error).message)}
  }} className="stack-lg">
    <fieldset disabled={pending} className="payroll-fields stack-lg">
      {(visible.work||(section==='times'&&!!waitingJob))&&<section className="form-card stack">
        {!waiting&&focusJobId&&!waitingJob&&<p><strong>Objekti kuupäev: {date.split('-').reverse().join('.')}</strong> · <Link href={`/manager/jobs/${focusJobId}/manage`}>Muuda kuupäeva</Link></p>}
        {!waiting&&(!focusJobId||waitingJob)&&<label>Kuupäev<input type="date" required min="2000-01-01" max="2099-12-31" value={date} onChange={e=>setDate(e.target.value)}/></label>}
        {!continuation&&(newJobId||waitingJob)&&<label className="check-row"><input type="checkbox" checked={waiting} onChange={e=>setWaiting(e.target.checked)}/>Tulevikus / kuupäev määramata</label>}
        {waiting&&visible.work&&<label>Ootel põhjus<input maxLength={300} placeholder="Näiteks ootab plusskraade" value={waitingReason} onChange={e=>setWaitingReason(e.target.value)}/></label>}
        {!waiting&&date!==data.date&&data.jobs.length>0&&<small className="muted">Kuupäeva muutmine viib kõik selle vormi objektid ja palgatunnid valitud päevale.</small>}
      </section>}
      {!focusJobId&&clockRows.length>0&&date===data.date&&!waiting&&!continuation&&<section className="form-card stack">
        <h2>Tööliste registreeritud tööajad</h2>
        {clockRows.map(row=>{
          const existing=workers.find(w=>w.id===row.employee_id)
          const pause=existing?(existing.override?existing.pause:shared.pause):'0'
          const suggestion=clockSuggestion(row,pause)
          const end=row.ended_at??row.estimated_end_at
          const existingTime=existing?(existing.override?existing:shared):null
          const matches=suggestion&&existingTime&&suggestion.start===existingTime.start&&suggestion.end===existingTime.end&&suggestion.overnight===existingTime.overnight&&suggestion.pause===existingTime.pause
          return <div key={row.employee_id} className="stack">
            <strong>{employees.find(e=>e.id===row.employee_id)?.name??'Tööline'} · {activityLabel(row.activity)}</strong>
            <p>{tallinnClock(new Date(row.started_at))}–{end?tallinnClock(new Date(end)):'—'} · {row.ended_at?'Töölise kinnitatud lõpp':row.estimated_end_at?'Hinnanguline sõidu lõpp':'Lõpp märkimata'}</p>
            {!!row.resume_break_minutes&&<small>Vahepealsed pausid: {row.resume_break_minutes} min</small>}
            {row.payroll_state==='applied'&&<small>Registreeritud tegelik aeg kanti automaatselt palgaarvestusse.</small>}
            {row.payroll_state==='review'&&<p className="alert">{row.payroll_detail??'Palgaarvestus vajab kontrolli.'}</p>}
            {suggestion?<button type="button" className="button secondary" onClick={()=>{
              setAutoTimes(old=>({...old,[row.employee_id]:false}))
              setWorkers(list=>list.some(w=>w.id===row.employee_id)?list.map(w=>w.id===row.employee_id?{...w,...suggestion,override:true}:w):[...list,{id:row.employee_id,...suggestion,override:true}])
            }}>{matches?'Ajad juba kattuvad':'Kasuta registreeritud aegu'}</button>:<small>Kontrolli päeva käsitsi; puuduvat lõppu ei oletata.</small>}
          </div>
        })}
        <small>Tegelik kinnitatud lõpp uuendab palgaarvestust automaatselt. Hinnanguline lõpp ja vastuolulised kirjed vajavad kontrolli. Varasem paus säilib ja jätkamiste vahelised pausid lisanduvad; aega saab parandada.</small>
      </section>}
      {section==='times'&&(()=>{
        const j=jobs.find(x=>x.id===focusJobId);if(!j)return null
        const actual=actualTimes.get(j.id)
        return <section className="form-card stack quick-times">
          <h2>Töö algus ja lõpp</h2>
          <div className="form-grid two"><label>Algus<input type="time" aria-label="Töö algus" readOnly={!!actual} value={actual?.start??j.planned_time} onChange={e=>updateJob(j.id,{planned_time:e.target.value})}/></label><label>Lõpp<input type="time" aria-label="Töö lõpp" readOnly={!!actual} value={actual?.end??j.planned_end_time} onChange={e=>updateJob(j.id,{planned_end_time:e.target.value})}/></label></div>
          {actual&&<small className="muted">Töö aeg on allkirjastatud saatelehel lukus. Tööliste aegu saab muuta.</small>}
          {crewEditor(j,!!actual)}
          <h2>{waiting?'Tööliste esialgsed ajad':'Tööliste ajad'}</h2>
          {waiting&&<small>Kuupäevata töö ajad on hinnangulised. Palgatunde ei salvestata enne kuupäeva määramist. Juhi aeg arvestab määratud kohale- ja tagasisõitu.</small>}
          {j.driver_employee_id&&driverEditor(j,workers.find(w=>w.id===j.driver_employee_id),!!actual)}
          {workers.filter(w=>w.id!==j.driver_employee_id).map(w=>{const v=w.override?w:shared,pay=preview.find(p=>p.id===w.id),onObject=jobCrew(j.customer_pricing,j.driver_employee_id).includes(w.id),otherJob=jobs.some(k=>k.id!==j.id&&jobCrew(k.customer_pricing,k.driver_employee_id).includes(w.id));return <div key={w.id} className="quick-worker stack">
            <div className="day-team-heading"><strong>{workerName(w)}{!onObject?' · päeva palgatunnid':''}</strong>{pay&&<span>{hours(pay.minutes)} · {euros(pay.cents)}</span>}</div>
            {!onObject&&!otherJob&&!waiting&&!actual&&<button type="button" className="button danger-outline" onClick={()=>{if(window.confirm('Eemaldada selle töölise kõik selle päeva palgatunnid?')){setWorkers(list=>list.filter(x=>x.id!==w.id));setAutoTimes(old=>({...old,[w.id]:false}))}}}>Eemalda päeva palgatunnid</button>}
            <TimeInputs prefix="Tööaja" value={v} optional={waiting} onChange={value=>manualTime(w,value)}/>
          </div>})}
          {!workers.length&&!j.driver_employee_id&&<p className="muted">Tööliste aegu ei ole. Vali töömees ülal.</p>}
          {jobs.length>1&&<small className="muted">Tööliste aeg kehtib kogu päeva kohta (sel päeval {jobs.length} objekti).</small>}
        </section>
      })()}
      {(section==='times'?[]:jobs.filter(j=>!focusJobId||j.id===focusJobId)).map((j,index)=>{
        const worker=workers.find(w=>w.id===j.driver_employee_id)
        const actual=actualTimes.get(j.id)
        const fixed=!actual&&!j.customer_pricing.non_billable&&billingMode(j.customer_pricing)==='fixed'
        const savedPricing=data.jobs.find(job=>job.id===j.id)?.customer_pricing
        const team=jobCrew(j.customer_pricing,j.driver_employee_id)
        const updatePricing=(patch:Partial<CustomerPricing>)=>updateJob(j.id,{customer_pricing:{...j.customer_pricing,...patch}})
        const title=actual?'Hind saatelehel':j.customer_pricing.non_billable?'Tühisõit':fixed?'Kokkuleppehind':j.customer_pricing.lift_enabled?'Hind tellijale':'Töö tõstukita'
        const noteEditor=<label>Juhi märkused · kasutaja ei näe<textarea rows={3} maxLength={10000} value={j.manager_note} onChange={e=>updateJob(j.id,{manager_note:e.target.value})}/></label>
        let total:number|null=null
        if(actual)total=actual.totalCents??null
        else try {total=planningPrice(j.customer_pricing,j.planned_time,j.planned_end_time,j.description).price.total} catch {}
        return <details className="form-card stack" key={j.id} id={`job-${j.id}`} open={j.id===focusJobId||!!waitingJob||jobs.length===1||!savedIds.has(j.id)}>
          <summary>{j.address||'Uus objekt'}</summary>
          <div className="stack top-gap">
            {visible.work&&<>
            {!savedIds.has(j.id)&&<label>Töömall<select aria-label="Töömall" value="" onChange={e=>{const template=e.target.value as JobTemplate;if(!template)return;const next=priceTemplate(pricing,template);updateJob(j.id,{customer_pricing:{...next,team_ids:team},...(template==='no_lift'?{driver_employee_id:''}:{})})}}><option value="">Vali vajadusel mall</option><option value="lift_rent">Tõstukirent</option><option value="lift_work">Tõstukiga remont</option><option value="no_lift">Töö tõstukita</option></select></label>}
            <label>Aadress<input required={savedIds.has(j.id)||!unusedJobDraft(j,defaultCustomerPricing(pricing))} maxLength={500} value={j.address} placeholder="Tänav, maja, linn" onChange={e=>updateJob(j.id,{address:e.target.value,site_id:''})}/></label>
            <SavedAddress sites={sites} onChoose={site=>updateJob(j.id,{address:site.address||site.name,site_id:site.id})}/>
            <div className="form-grid two">
              <label>Töö algus<input type="time" aria-label={`Objekt ${index+1} tellija algus`} readOnly={!!actual} disabled={j.customer_pricing.non_billable===true} value={actual?.start??j.planned_time} onChange={e=>updateJob(j.id,{planned_time:e.target.value})}/></label>
              <label>Töö lõpp<input type="time" aria-label={`Objekt ${index+1} tellija lõpp`} readOnly={!!actual} disabled={j.customer_pricing.non_billable===true} value={actual?.end??j.planned_end_time} onChange={e=>updateJob(j.id,{planned_end_time:e.target.value})}/></label>
            </div>
            {actual&&<small className="muted">Tegelik aeg saatelehe järgi{actual.nextDay?' · lõpp järgmisel päeval':''}</small>}
            <label className="check-row"><input type="checkbox" checked={j.customer_pricing.appointment_confirmed===true} onChange={e=>updatePricing({appointment_confirmed:e.target.checked})} disabled={waiting||!!actual}/>Aeg tellijaga kinnitatud</label>
            <label className="check-row"><input type="checkbox" checked={j.customer_pricing.lift_enabled} disabled={!!actual} onChange={e=>{const lift=e.target.checked;updateJob(j.id,{customer_pricing:{...j.customer_pricing,lift_enabled:lift,team_ids:team},...(!lift?{driver_employee_id:''}:{})})}}/>Töö tõstukiga</label>
            {crewEditor(j,!!actual)}
            {j.driver_employee_id&&driverEditor(j,worker,!!actual)}
            {focusJobId&&workers.filter(w=>w.id!==j.driver_employee_id&&team.includes(w.id)).map(w=><div key={w.id} className="quick-worker stack"><strong>{workerName(w)}</strong><TimeInputs prefix="Tööaja" optional={waiting} value={w.override?w:shared} onChange={value=>manualTime(w,value)}/></div>)}
            <label>Tööülesanne kasutajale<textarea rows={2} maxLength={2000} value={j.description} onChange={e=>updateJob(j.id,{description:e.target.value})}/></label>
            </>}
            {visible.pricing&&<>
              {section==='pricing'?<div className="stack">
                {actual?<CustomerPriceSummary job={{...j,actual_work_time:actual}}/>:j.customer_pricing.non_billable?<p>Tellijale 0 € · arvet ei esitata</p>:<CustomerPriceFields value={j.customer_pricing} start={j.planned_time} end={j.planned_end_time} note={j.manager_note} description={j.description} noteEditor={noteEditor} requests={extraRequests.filter(r=>r.job_id===j.id)} onChange={value=>updateJob(j.id,{customer_pricing:value})}/>}
              </div>:<details open={!actual&&(!!focusJobId||(!savedPricing?.non_billable&&savedPricing?.agreed_total!=null))}>
              <summary>{title} · {total==null?'määramata':euros(total)}</summary>
              <div className="top-gap">
                {actual?<CustomerPriceSummary job={{...j,actual_work_time:actual}}/>:
                  j.customer_pricing.non_billable?<p>Tellijale 0 € · arvet ei esitata</p>:
                  <CustomerPriceFields value={j.customer_pricing} start={j.planned_time} end={j.planned_end_time}
                    note={j.manager_note} description={j.description} noteEditor={noteEditor} requests={extraRequests.filter(r=>r.job_id===j.id)}
                    onChange={value=>updateJob(j.id,{customer_pricing:value})}/>}
              </div>
            </details>}
            <label>Objekti muud kulud kokku, € (materjal, sõit jm)<input type="number" min="0" max="999999.99" step="0.01" value={j.customer_pricing.other_cost_cents===undefined?'':j.customer_pricing.other_cost_cents/100} onChange={e=>updatePricing({other_cost_cents:e.target.value===''?undefined:Math.round(Number(e.target.value)*100)})}/></label>
            <small>Sisesta muud kulud ainult siis, kui need on teada. Palgatunnid jäävad eraldi.</small>
            </>}
            {visible.contact&&<details open={section==='contact'}><summary>Kontakt, maksja ja arve andmed</summary><div className="stack top-gap">
              <label>Tellija telefon<input type="tel" maxLength={50} value={j.contact_phone} onChange={e=>updateJob(j.id,{contact_phone:e.target.value})}/></label>
              <label>Tellija e-post fotodele<input type="email" maxLength={254} placeholder={contactEmailDefault||"tellija@ettevote.ee"} value={j.customer_pricing.contact_email??''} onChange={e=>updatePricing({contact_email:e.target.value.trim()})}/></label>
              <small>Objekti kontakt; ei muuda automaatselt arve saajat ega kliendikaarti.</small>
              <label>Arve saaja / maksja<input maxLength={200} value={j.payer_name} onChange={e=>updateJob(j.id,{payer_name:e.target.value})}/></label>
              <label>Ostutellimuse nr / arve viide<input maxLength={150} value={j.customer_pricing.invoice_reference??''} onChange={e=>updatePricing({invoice_reference:e.target.value})}/></label>
              <label>Ostja nimi arvele<input maxLength={150} value={j.customer_pricing.invoice_buyer??''} onChange={e=>updatePricing({invoice_buyer:e.target.value})}/></label>
              <label>Arve koopia (soovi korral)<input type="email" maxLength={254} value={j.customer_pricing.invoice_cc??''} onChange={e=>updatePricing({invoice_cc:e.target.value})}/></label>
              {j.customer_pricing.non_billable&&noteEditor}
            </div></details>}
            {visible.work&&<details><summary>Takistus ja muud toimingud</summary><div className="stack top-gap">
              <label className="check-row"><input type="checkbox" checked={j.customer_pricing.non_billable===true} onChange={e=>updateJob(j.id,{customer_pricing:{...j.customer_pricing,non_billable:e.target.checked}})}/>Tööd teha ei saanud / takistus</label>
              {j.customer_pricing.non_billable&&<p>Tellijale 0 €. Sisesta juhi tegelik tööaeg ja kirjuta takistus tööülesande väljale.</p>}
              {savedIds.has(j.id)?<>{!waiting&&<><Link className="button secondary" href={`/manager/jobs/${j.id}/manage`}>Tõsta teisele päevale</Link><Link className="button secondary" href={`/manager/jobs/new?continue=${j.id}`}>+ Lisa järgmine päev</Link><small>Enne teisele lehele minekut salvesta muudatused.</small></>}</>:<button type="button" className="text-button" onClick={()=>setJobs(list=>list.filter(x=>x.id!==j.id))}>Eemalda objekt</button>}
            </div></details>}
            {savedIds.has(j.id)&&j.id!==focusJobId&&<Link className="button danger-outline wide" href={`/manager/jobs/${j.id}/manage#delete-job`}>Kustuta töö</Link>}
          </div>
        </details>
      })}
      {!focusJobId&&<button type="button" className="button secondary" onClick={()=>setJobs(list=>list.some(j=>!savedIds.has(j.id)&&unusedJobDraft(j,defaultCustomerPricing(pricing)))?list:[...list,blank(crypto.randomUUID())])}>+ Lisa objekt</button>}
      {!focusJobId&&<details className="form-card"><summary>Päeva ühine tööaeg ja teised töölised</summary><div className="stack top-gap">
        <TimeInputs prefix="Tööpäeva" optional={waiting} value={dayTime} onChange={value=>{const {start,end,pause,overnight}=value;const next={start,end,pause,overnight};setShared(next);setWorkers(list=>applySharedTime(list,next));setAutoTimes({})}}/>
        <div className="day-worker-choices">{employees.filter(e=>e.active||workers.some(w=>w.id===e.id)).map(e=><label className="day-worker-chip" key={e.id}><input type="checkbox" checked={workers.some(w=>w.id===e.id)} onChange={event=>{
          if(event.target.checked)setWorkers(list=>[...list,{id:e.id,...shared,override:false}])
          else {setWorkers(list=>list.filter(w=>w.id!==e.id));setJobs(list=>list.map(j=>j.driver_employee_id===e.id?{...j,driver_employee_id:''}:j))}
        }}/>{e.name}</label>)}</div>
        {workers.filter(w=>!jobs.some(j=>j.driver_employee_id===w.id)).map(w=><div key={w.id}><TimeInputs prefix={workerName(w)} value={w.override?w:shared} onChange={value=>manualTime(w,value)}/></div>)}
        <Link href="/manager/time">Lisa või muuda töölist →</Link>
      </div></details>}
      <section className="detail-card stack">
        {!focusJobId&&<><strong>{waiting?'Eeldatav palgakulu':'Palgakulu kokku'}: {error?'täida tööajad':euros(after)}</strong>
        {workers.length>1&&<div className="payroll-preview-list">{preview.map(w=><div key={w.id}><span>{w.name} · {hours(w.minutes)}</span><strong>{euros(w.cents)}</strong></div>)}</div>}
        {waiting&&<small>Kuupäevata töö palgaarvestusse veel ei lähe.</small>}
        {data.entries.length>0&&<small className="muted"> Salvestamisel uuenevad selle päeva tunnid.</small>}</>}
        {focusJobId&&!waitingJob&&!detailsOnly&&workers.filter(w=>w.id===jobs.find(j=>j.id===focusJobId)?.driver_employee_id&&!data.entries.some(e=>e.employee_id===w.id)).map(w=>{const t=w.override?w:shared,pay=preview.find(p=>p.id===w.id);return <p key={w.id} className="alert">Salvestamisel lisatakse palgaarvestusse: {workerName(w)} {t.start}–{t.end}{pay?` · ${euros(pay.cents)}`:''}. Kontrolli Tunnid vaates.</p>})}
        {detailsOnly&&<small className="muted">Muutub ainult see töö. Päeva palgatunnid ja teised objektid jäävad samaks.</small>}
        {focusJobId&&!waitingJob&&!detailsOnly&&<small><Link href={`/manager/time/days/${data.date}`}>Palgatunnid ja tööpäeva andmed</Link></small>}
        {running.length>0&&<p className="alert danger">Lõpeta esmalt käimasolevad tööajad palgaarvestuses.</p>}
        {(state.error||localError||pricingError||error)&&<p className="alert danger" role="alert">{state.error||localError||pricingError||error}</p>}
        <div className={section&&section!=='all'?'stack':'form-grid two'}><button type="submit" name="saveMode" value="save" className={section&&section!=='all'?'button primary wide':'button secondary'} disabled={pending||!!error||!!pricingError||!!running.length}>{pending?'Salvestan…':waiting?'Salvesta ootele':'Salvesta'}</button>{(!section||section==='all'||section==='work')&&<button type="submit" name="saveMode" value="send" className="button primary" disabled={pending||!!error||!!pricingError||!!running.length||!submittedJobs.length}>{pending?'Palun oota…':'Salvesta ja saada'}</button>}</div>
        {(!section||section==='all'||section==='work')&&<small className="muted">Saada valitud töö(de) määratud juhile e-kirjaga tööinfo. Tavaline salvestamine kirja ei saada.</small>}
        <Link href={focusJobId?`/manager/jobs/${focusJobId}`:"/manager"} className="button secondary wide">Tagasi</Link>
      </section>
    </fieldset>
  </form>
}
