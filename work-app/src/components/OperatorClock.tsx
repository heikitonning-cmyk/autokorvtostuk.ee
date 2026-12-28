'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { clockAction } from '@/app/operator/time/actions'
import { activityLabel,canStartNavigation,canResumeNavigation,canReturn,type ClockState } from '@/lib/operator-clock'
import { tallinnClock,tallinnDate } from '@/lib/payroll'
import { wazeUrl,wazeLaunchUrl } from '@/lib/job-stops'
import { WazeLink } from './WazeLink'
type Job={id:string;driver_employee_id?:string|null;planned_date?:string|null;status?:string;address?:string|null}
function time(value:string|null|undefined){return value?tallinnClock(new Date(value)):'—'}
export function OperatorClock({state}:{state:ClockState}){
  const router=useRouter(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[activity,setActivity]=useState('manual')
  const go=async(action:'start'|'resume'|'end')=>{
    setBusy(true);setError('')
    try{const result=await clockAction(action,undefined,activity);if(result.error)setError(result.error);else router.refresh()}
    catch{setError('Ühendus puudub. Proovi uuesti.')}finally{setBusy(false)}
  }
  if(!state.enabled)return state.unavailable?<p className="muted">Tööaja registreerimine pole praegu saadaval. Tööplaan toimib edasi.</p>:null
  const day=state.day
  return <section className="detail-card stack">
    <h2>Tööpäev</h2>
    {!day?<><label>Töö liik<select value={activity} onChange={e=>setActivity(e.target.value)}><option value="manual">Tavaline tööpäev</option><option value="maintenance">Tõstuki hooldus</option><option value="cleaning">Koristus</option><option value="repair">Remont</option><option value="other">Muu töö</option></select></label><button className="button primary" disabled={busy} onClick={()=>go('start')}>Alusta tööpäeva</button></>:<>
      {day.work_date!==tallinnDate()&&!day.ended_at&&<div className="alert"><p>Eile alustatud tööpäev on lõpetamata. Kui unustasid selle lõpetada, alusta uus päev ja teata juhatajale tegelik lõpp.</p><button type="button" className="button secondary" disabled={busy} onClick={()=>go('start')}>Alusta uut tööpäeva</button></div>}
      <strong>{activityLabel(day.activity)} · algus {time(day.started_at)}</strong>
      {!!day.resume_break_minutes&&<small className="muted">Vahepealsed pausid {day.resume_break_minutes} min</small>}
      {day.ended_at?<><p>Lõpp {time(day.ended_at)} · salvestatud</p>{day.payroll_state==='applied'?<p>Palgaarvestus uuendatud.</p>:<p className="muted">{day.payroll_state==='review'?'Tunnid vajavad juhataja kontrolli.':'Palgaarvestuse kinnitus ootel.'}</p>}<button type="button" className="button primary" disabled={busy} onClick={()=>go('resume')}>Jätka tööpäeva</button></>:<>
        {day.returned_at?<><p>Tagasisõit · lahkusid {time(day.returned_at)}. {day.estimated_end_at?'Eeldatav lõpp '+time(day.estimated_end_at):'Tegelik lõpp veel märkimata.'}</p>{state.base&&<WazeLink url={wazeUrl(state.base)}>Ava Waze uuesti</WazeLink>}</>:<p>Tööpäev käib.</p>}
        <button className="button primary" disabled={busy} onClick={()=>go('end')}>{day.returned_at?'Jõudsin baasi · lõpeta tööpäev':'Lõpeta tööpäev'}</button>
      </>}
    </>}
    {error&&<p role="alert" className="alert danger">{error}</p>}
  </section>
}
export function JobClockActions({state,job,date,showReturn=false}:{state:ClockState;job:Job;date:string;showReturn?:boolean}){
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[fallback,setFallback]=useState('')
  const start=canStartNavigation(state,job,date),resume=canResumeNavigation(state,job,date),back=showReturn&&canReturn(state,job,date)
  if(!start&&!resume&&!back&&!fallback)return null
  const run=async(action:'start'|'resume'|'return')=>{
    setBusy(true);setError('')
    try{
      const result=await clockAction(action,job.id)
      if(result.error){setError(result.error);return}
      const url=(action==='start'||action==='resume')&&job.address?wazeUrl(job.address):result.navigation
      if(!url){setError('Tööaeg salvestati, kuid Waze’i aadress puudub.');return}
      // The server action has already revalidated the plan. Starting another
      // router.refresh here races the mobile external-app handoff.
      setFallback(url)
      try{window.location.assign(wazeLaunchUrl(url,navigator.userAgent))}
      catch{setError('Tööaeg salvestati. Waze’i avamiseks vajuta allolevat nuppu.')}
    }catch{setError('Tööaja salvestamist ei saanud kinnitada. Kontrolli tööpäeva olekut.')}finally{setBusy(false)}
  }
  return <div className="stack">
    {start&&<button type="button" disabled={busy} className="button primary wide" onClick={()=>run('start')}>Alusta tööpäeva ja navigeeri</button>}
    {resume&&<button type="button" disabled={busy} className="button primary wide" onClick={()=>run('resume')}>Jätka tööpäeva ja navigeeri</button>}
    {back&&<button type="button" disabled={busy} className="button secondary wide" onClick={()=>run('return')}>Sõida koju</button>}
    {fallback&&<WazeLink url={fallback}>Ava Waze</WazeLink>}
    {error&&<p className="alert danger" role="alert">{error}</p>}
  </div>
}
