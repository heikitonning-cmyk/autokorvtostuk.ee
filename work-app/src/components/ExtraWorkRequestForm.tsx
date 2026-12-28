'use client'
import {useActionState,useEffect,useState} from 'react'
import {useRouter} from 'next/navigation'
import {requestExtraWork} from '@/app/operator/jobs/extra-actions'
import {proposalDecision,type ExtraRequest,type WorkRow} from '@/lib/object-workflow'
import type {ActionState} from '@/lib/payroll'
export function ExtraWorkRequestForm({jobId,requests,rows,canAdd}:{jobId:string;requests:ExtraRequest[];rows:WorkRow[];canAdd:boolean}){
 const router=useRouter(),[state,action,pending]=useActionState(requestExtraWork,{} as ActionState)
 const [id,setId]=useState(''),[open,setOpen]=useState(false)
 useEffect(()=>{setId(crypto.randomUUID())},[])
 useEffect(()=>{if(state.success){setOpen(false);setId(crypto.randomUUID());router.refresh()}},[state,router])
 return <section className="detail-card stack"><h2>Lisatööd</h2>{requests.map(r=><div key={r.id} className="customer-charge-row"><span>{r.label} · {r.quantity} {r.unit}</span><small>{proposalDecision(r,rows)==='approved'?'Kinnitatud':proposalDecision(r,rows)==='declined'?'Ei arveldata':'Ootab juhatajat'}</small></div>)}
 {canAdd&&(!open?<button type="button" className="button secondary wide" onClick={()=>setOpen(true)}>+ Lisa lisatöö</button>:<form className="stack" action={action}>
 <input type="hidden" name="jobId" value={jobId}/><input type="hidden" name="requestId" value={id}/><label>Lisatöö kirjeldus<input name="label" required maxLength={200}/></label><div className="form-grid two"><label>Kogus<input name="quantity" type="number" min="0.001" max="100000" step="0.001" defaultValue="1" required/></label><label>Ühik<select name="unit" defaultValue="inim-tund"><option>inim-tund</option><option>h</option><option>tk</option><option>m²</option><option>kmpl</option></select></label></div><small>Juhataja täpsustab hinna ja kinnitab tellijaga. See ei lisa automaatselt arvele summat.</small><button className="button primary" disabled={pending||!id}>{pending?'Salvestan…':'Saada juhatajale'}</button><button type="button" className="text-button" onClick={()=>setOpen(false)}>Loobu</button></form>)}
 {state.error&&<p role="alert" className="alert danger">{state.error}</p>}{state.success&&<p role="status" className="alert success">{state.success}</p>}</section>
}
