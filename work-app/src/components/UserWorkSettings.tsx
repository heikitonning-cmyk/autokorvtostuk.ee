'use client'

import {useActionState,useEffect,useState} from 'react'
import {useRouter} from 'next/navigation'
import {saveUserAccess,linkUserPayroll} from '@/app/manager/users/actions'
import {EmployeeForm} from '@/components/PayrollWorkspace'
import {euros,type Employee} from '@/lib/payroll'

type User={id:string;name:string;email:string;role:string;active:boolean;updated_at:string}
type LinkedEmployee=Employee&{clock_user_id:string|null}
type State={success?:string;error?:string}
function Feedback({state}:{state:State}){
  return <>{state.error&&<p role="alert" className="alert danger">{state.error}</p>}{state.success&&<p role="status" className="alert success">{state.success}</p>}</>
}
export function UserWorkSettings({user,employee,available,self}:{user:User;employee?:LinkedEmployee;available:LinkedEmployee[];self:boolean}){
  const router=useRouter()
  const [access,accessAction,accessPending]=useActionState(saveUserAccess,{} as State)
  const [link,linkAction,linkPending]=useActionState(linkUserPayroll,{} as State)
  const [mode,setMode]=useState<'new'|'existing'>('new')
  useEffect(()=>{if(access.success||link.success)router.refresh()},[access.success,link.success,router])
  return <div className="stack">
    <h3>Konto ligipääs</h3>
    {self?<p className="muted">Juhataja · aktiivne. Oma ligipääsu ei saa kogemata sulgeda. Tööroll ja tunnihind on all eraldi muudetavad.</p>:<form action={accessAction} className="stack">
      <input type="hidden" name="userId" value={user.id}/><input type="hidden" name="version" value={user.updated_at}/>
      <fieldset disabled={accessPending} className="payroll-fields stack">
        <label>Ligipääsuroll<select name="role" defaultValue={user.role}><option value="operator">Töötaja</option><option value="manager">Juhataja</option></select></label>
        <label className="check-row"><input type="checkbox" name="active" defaultChecked={user.active}/> Aktiivne kasutajakonto</label>
        <button className="button secondary" disabled={accessPending}>{accessPending?'Salvestan…':'Salvesta konto õigused'}</button>
      </fieldset><Feedback state={access}/>
    </form>}
    <h3>Juhi valik ja palgaarvestus</h3>
    {employee?<><p className="muted">Seotud: {employee.name} · {euros(employee.hourly_rate_cents)}/h · {employee.active?'aktiivne juht/tööline':'mitteaktiivne juht/tööline'}</p><p className="muted">Aktiivne tööline on tööde juhi valikus. Tunnitasu 0 € registreerib töötunnid ilma palgakuluta.</p><EmployeeForm key={`${employee.id}-${employee.updated_at}`} employee={employee}/></>:<form action={linkAction} className="stack">
      <p className="muted">Konto ei ole veel töötajate nimekirjaga seotud.</p>
      <input type="hidden" name="userId" value={user.id}/>
      <fieldset disabled={linkPending} className="payroll-fields stack">
        <label>Lisa juhi/töölise seos<select name="mode" value={mode} onChange={e=>setMode(e.target.value as 'new'|'existing')}><option value="new">Loo uus tööline</option>{available.length>0&&<option value="existing">Seo olemasoleva töötajaga</option>}</select></label>
        {mode==='existing'?<><label>Tööline<select name="employeeId" required defaultValue=""><option value="">Vali töötaja</option>{available.map(e=><option key={e.id} value={e.id}>{e.name} · {euros(e.hourly_rate_cents)}/h{e.active?'':' (mitteaktiivne)'}</option>)}</select></label><small>Olemasolev tunnitasu ja ajaloolised kirjed säilivad. Pärast sidumist saad neid reeglitekohaselt muuta.</small></>:<><label>Nimi tööde juhi valikus<input name="name" maxLength={120} required defaultValue={user.name}/></label><label>Tunnihind, €/h<input name="rate" inputMode="decimal" required placeholder="Sisesta tunnitasu, ka 0 on lubatud"/></label><label className="check-row"><input name="employeeActive" type="checkbox" defaultChecked/> Aktiivne juht / tööline</label></>}
        <button className="button primary" disabled={linkPending}>{linkPending?'Salvestan…':'Salvesta töötaja seos'}</button>
      </fieldset><Feedback state={link}/>
    </form>}
  </div>
}
