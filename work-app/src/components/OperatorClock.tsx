'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { clockAction } from '@/app/operator/time/actions'
import { activityLabel,canStartNavigation,canReturn,type ClockState } from '@/lib/operator-clock'
import { tallinnClock } from '@/lib/payroll'
import { wazeUrl } from '@/lib/job-stops'
type Job={id:string;driver_employee_id?:string|null;planned_date?:string|null;status?:string;address?:string|null}
function time(value:string|null|undefined){return value?tallinnClock(new Date(value)):'—'}
export function OperatorClock({state}:{state:ClockState}){
  const router=useRouter(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[activity,setActivity]=useState('manual')
  const go=async(action:'start'|'end')=>{
    setBusy(true);setError('')
    try{const result=await clockAction(action,undefined,activity);if(result.error)setError(result.error);else router.refresh()}
    catch{setError('Ühendus puudub. Proovi uuesti.')}finally{setBusy(false)}
  }
  if(!state.enabled)return state.unavailable?<p className="muted">Tööaja registreerimine pole praegu saadaval. Tööplaan toimib edasi.</p>:null
  const day=state.day
  return <section className="detail-card stack">
    <h2>Tööpäev</h2>
    {!day?<><label>Töö liik<select value={activity} onChange={e=>setActivity(e.target.value)}><option value="manual">Tavaline tööpäev</option><option value="maintenance">Tõstuki hooldus</option><option value="cleaning">Koristus</option><option value="repair">Remont</option><option value="other">Muu töö</option></select></label><button className="button primary" disabled={busy} onClick={()=>go('start')}>Alusta tööpäeva</button></>:<>
      <strong>{activityLabel(day.activity)} · algus {time(day.started_at)}</strong>
      {day.ended_at?<><p>Lõpp {time(day.ended_at)} · salvestatud</p>{day.payroll_state==='applied'?<p>Palgaarvestus uuendatud.</p>:<p className="muted">{day.payroll_state==='review'?'Tunnid vajavad juhataja kontrolli.':'Palgaarvestuse kinnitus ootel.'}</p>}</>:<>
        {day.returned_at?<><p>Tagasisõit · lahkusid {time(day.returned_at)}. {day.estimated_end_at?'Eeldatav lõpp '+time(day.estimated_end_at):'Tegelik lõpp veel märkimata.'}</p>{state.base&&<a className="button secondary" href={wazeUrl(state.base)}>Ava Waze uuesti</a>}</>:<p>Tööpäev käib.</p>}
        <button className="button primary" disabled={busy} onClick={()=>go('end')}>{day.returned_at?'Jõudsin baasi · lõpeta tööpäev':'Lõpeta tööpäev'}</button>
      </>}
    </>}
    {error&&<p role="alert" className="alert danger">{error}</p>}
  </section>
}
export function JobClockActions({state,job,date,showReturn=false}:{state:ClockState;job:Job;date:string;showReturn?:boolean}){
  const router=useRouter(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[fallback,setFallback]=useState('')
  const start=canStartNavigation(state,job,date),back=showReturn&&canReturn(state,job,date)
  if(!start&&!back&&!fallback)return null
  const run=async(action:'start'|'return')=>{
    setBusy(true);setError('')
    try{
      const result=await clockAction(action,job.id)
      if(result.error){setError(result.error);return}
      const url=action==='start'&&job.address?wazeUrl(job.address):result.navigation
      if(url){setFallback(url);window.location.assign(url)}
      router.refresh()
    }catch{setError('Tööaja toiming ebaõnnestus. Proovi uuesti.')}finally{setBusy(false)}
  }
  return <div className="stack">
    {start&&<button type="button" disabled={busy} className="button primary wide" onClick={()=>run('start')}>Alusta tööpäeva ja navigeeri</button>}
    {back&&<button type="button" disabled={busy} className="button secondary wide" onClick={()=>run('return')}>Sõida koju</button>}
    {fallback&&<a className="button secondary" href={fallback}>Ava Waze</a>}
    {error&&<p className="alert danger" role="alert">{error}</p>}
  </div>
}
