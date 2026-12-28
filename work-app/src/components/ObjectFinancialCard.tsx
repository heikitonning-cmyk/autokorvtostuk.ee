import Link from 'next/link'
import {euros,hours} from '@/lib/payroll'
import {knownCostBalance,type objectPriceView} from '@/lib/object-card'
import {proposalDecision,type ExtraRequest,type WorkRow} from '@/lib/object-workflow'
import type {ReactNode} from 'react'

export function ObjectCardLink({href,children,label,className=''}:{href:string;children:ReactNode;label:string;className?:string}){
 return <Link href={href} className={`object-card-link ${className}`} aria-label={label}>{children}</Link>
}

export function ObjectFinancialCard({view,editHref,documentHref,wage,wageScope,wageCrew,wageEstimated=false,wageMinutes,wageWorkOnly=false,other,dayHref,requests=[],rows=[]}:{
 view:ReturnType<typeof objectPriceView>;editHref?:string;documentHref:string;wage:number|null;wageScope?:string;wageCrew?:number;wageEstimated?:boolean;wageMinutes?:number;wageWorkOnly?:boolean;other?:number;dayHref?:string;requests?:ExtraRequest[];rows?:WorkRow[]
}){
 const balance=knownCostBalance(view.total,wage,other)
 const waiting=requests.filter(r=>!rows.some(row=>row.id===`proposal-${r.id}`)&&proposalDecision(r,rows)==='pending')
 const content=<>
   <div className="day-team-heading"><h2>{view.title}</h2><strong className="object-total">{view.total===null?(view.unitHourlyRate!==undefined?`${euros(view.unitHourlyRate)}/h`:'Määramata'):euros(view.total)}</strong></div>
   {view.estimateMinutes!==undefined&&<small>Eeldatav kestus {hours(view.estimateMinutes)} · tegelik hind saatelehe järgi.</small>}
   {view.unitHourlyRate!==undefined&&<small>Koguhind selgub tööaja järgi; teadaolev transport allpool.</small>}
   {view.secondaryTotal!==null&&<div className="customer-charge-row"><small>Saatelehel</small><strong>{euros(view.secondaryTotal)}</strong></div>}
   {view.rows.map((r,i)=><div key={i} className="customer-charge-row"><span>{r.label}</span><strong>{euros(r.amount)}</strong></div>)}
   {view.pending.length>0&&<div className="object-pending"><strong>Kinnitamata lisatööd</strong>{view.pending.map((r,i)=><div key={i} className="customer-charge-row"><span>{r.label}</span><span>{euros(r.amount)}</span></div>)}<small>Ei sisaldu tellija hinnas.</small></div>}
   {waiting.length>0&&<div className="object-pending"><strong>Lisatööd ootavad kinnitamist</strong>{waiting.map(r=><p key={r.id}>{r.label} · {r.quantity} {r.unit}</p>)}</div>}
   <div className="object-cost-lines">
    <div className="customer-charge-row"><span>{wageEstimated?'Eeldatav palgakulu':wageScope==='job'?'Objektile kantud palgakulu':'Päeva palgakulu'}{wageMinutes!==undefined&&<small> · {hours(wageMinutes)}{wageWorkOnly?' (sõiduaeg täpsustamata)':wageCrew?` tööd · ${wageCrew} inimest`:' koos sõiduga'}</small>}</span><strong>{wage===null?(wageScope==='shared'?'Päeva ühine':'Määramata'):euros(wage)}</strong></div>
    <div className="customer-charge-row"><span>Muud kulud</span><strong>{other===undefined?'Sisestamata':euros(other)}</strong></div>
    <div className="customer-charge-row"><span>{wageEstimated?(balance.partial?'Eeldatav jääk enne muid kulusid':'Eeldatav jääk pärast kulusid'):(balance.partial?'Jääk enne muid kulusid':'Jääk pärast kulusid')}</span><strong>{balance.amount===null?'Määramata':euros(balance.amount)}</strong></div>
   </div>
   <span className="object-card-edit">{editHref?'Muuda tööridu, lisatöid ja kulusid ✎':'Vaata saatelehte / arvet →'}</span>
 </>
 return <section className="detail-card object-financial-card stack" aria-label="Objekti hind ja kulud">
   <ObjectCardLink href={editHref??documentHref} label={editHref?'Muuda hinda, tööridu, lisatöid ja kulusid':'Vaata saatelehte või arvet'} className="stack">{content}</ObjectCardLink>
   {dayHref&&<Link href={dayHref} className="object-cost-link text-button">Muuda tööpäeva palgatunde →</Link>}
   {wageScope==='shared'&&<small>Sel päeval on mitu objekti. Päevapalka ei jagata tööde vahel ega arvestata mitu korda.</small>}
 </section>
}
