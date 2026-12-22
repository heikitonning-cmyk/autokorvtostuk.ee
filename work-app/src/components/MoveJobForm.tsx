'use client'
import { useActionState } from 'react'
import { moveSingleJob } from '@/app/manager/jobs/move-actions'
import type { ActionState } from '@/lib/payroll'
export function MoveJobForm({id,date,version}:{id:string;date:string;version:string}) {
  const [state,action,pending]=useActionState(moveSingleJob,{} as ActionState)
  return <form action={action} className="stack">
    <input type="hidden" name="id" value={id}/><input type="hidden" name="version" value={version}/>
    <label>Uus kuupäev<input type="date" name="date" required min="2000-01-01" max="2099-12-31" defaultValue={date}/></label>
    <p className="muted">Liigub ainult see objekt. Mõlema päeva olemasolevad palgatunnid säilivad. Pärast tõstmist saad sihtpäeva meeskonna ja tunnid üle vaadata.</p>
    <button className="button primary" disabled={pending}>{pending?'Tõstan…':'Tõsta ainult see töö'}</button>
    {state.error&&<p className="alert danger" role="alert">{state.error}</p>}
  </form>
}
