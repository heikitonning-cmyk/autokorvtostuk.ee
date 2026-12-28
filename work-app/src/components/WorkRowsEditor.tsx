'use client'
import {useState} from 'react'
import {billingMode,editableWorkRows,extraTotal,baseTotal,rowAmount,rowsTotal,proposalRow,proposalDecision,type ExtraRequest,type BillingMode,type WorkRow} from '@/lib/object-workflow'
import type {CustomerPricing} from '@/lib/customer-pricing'
import {euros} from '@/lib/payroll'
export function WorkRowsEditor({value,note,onChange,requests=[]}:{value:CustomerPricing;note:string;requests?:ExtraRequest[];onChange:(p:CustomerPricing)=>void}){
 const [expanded,setExpanded]=useState<string|null>(null)
 const mode=billingMode(value),rows=editableWorkRows(value,note)
 const change=(list:WorkRow[],m:BillingMode=mode)=>onChange({...value,billing_mode:m,work_rows:list,agreed_total:m==='fixed'?rowsTotal(list):null})
 const update=(id:string,patch:Partial<WorkRow>)=>change(rows.map(row=>row.id===id?{...row,...patch}:row))
 const add=(kind:WorkRow['kind'])=>{const id=crypto.randomUUID();change([...rows,{id,label:kind==='base'?'Uus töö':'Lisatöö',unit:kind==='base'?'kmpl':'inim-tund',quantity:1,rate:0,kind,approved:kind==='base'}]);setExpanded(id)}
 return <div className="work-lines stack">
  <label>Hinnastamisviis<select value={mode} onChange={e=>{const m=e.target.value as BillingMode;if(m==='hourly'&&rows.some(r=>r.kind==='base')&&!window.confirm('Tunnipõhisele hinnale üleminek eemaldab fikseeritud põhitöö read. Kas jätkata?'))return;const next=m==='fixed'?(rows.some(r=>r.kind==='base')?rows:[{id:crypto.randomUUID(),label:'Kokkulepitud töö',quantity:1,unit:'kmpl',rate:value.agreed_total??0,kind:'base' as const,approved:true},...rows]):rows.filter(r=>r.kind==='extra');change(next,m)}}><option value="hourly">Tegelikud tunnid ja sõit</option><option value="fixed">Kokkulepitud tööde summa</option></select></label>
  {value.work_rows===undefined&&value.agreed_total!=null&&mode==='hourly'&&<small>Varasem hinnang {euros(value.agreed_total)}. Saateleht arvutab tegeliku aja järgi; fikseeritud summa jaoks vali kokkulepitud tööde summa.</small>}
  {value.work_rows===undefined&&mode==='fixed'&&<small>Varasema kokkuleppe read on eeltäidetud. Muuda ja salvesta need, et need kanduksid eraldi ridadena saatelehele.</small>}
  {requests.filter(r=>!rows.some(row=>row.id===`proposal-${r.id}`)).map(r=><div className="work-line" key={r.id}><strong>Töötaja lisatöö: {r.label}</strong><p>{r.quantity} {r.unit} · ootab juhatajat</p><button type="button" className="button secondary" onClick={()=>{const row=proposalRow(r);change([...rows,row]);setExpanded(row.id)}}>Lisa hinnareaks</button></div>)}
  {rows.map((row,index)=><div className="work-line" key={row.id}>
   <button type="button" className="work-line-summary" aria-expanded={expanded===row.id} aria-label={`Muuda rida ${row.label}`} onClick={()=>setExpanded(old=>old===row.id?null:row.id)}><span><strong>{row.label||'Uus töö'}</strong><small>{row.quantity} {row.unit} × {euros(row.rate)}{row.kind==='extra'?(row.approved?' · Lisatöö kinnitatud':row.declined?' · Ei arveldata':' · Kinnitus ootel'):''}</small></span><strong>{euros(rowAmount(row))} <small>✎</small></strong></button>
   {expanded===row.id&&<div className="stack top-gap"><div className="row-between"><strong>{row.kind==='base'?`Töö ${index+1}`:'Lisatöö'}</strong><button type="button" className="text-button work-line-remove" aria-label={`Eemalda rida ${row.label}`} onClick={()=>{change(rows.filter(r=>r.id!==row.id));setExpanded(null)}}>Eemalda</button></div>
   <label>Nimetus<input value={row.label} maxLength={200} required onChange={e=>update(row.id,{label:e.target.value})}/></label>
   <div className="work-line-fields"><label>Kogus<input type="number" min="0.001" max="100000" step="0.001" inputMode="decimal" required value={row.quantity} onChange={e=>update(row.id,{quantity:Number(e.target.value)})}/></label><label>Ühik<input maxLength={30} required value={row.unit} onChange={e=>update(row.id,{unit:e.target.value})}/></label><label>Ühiku hind, €<input inputMode="decimal" type="number" min="0" max="999999.99" step="0.01" required value={row.rate/100} onChange={e=>update(row.id,{rate:Math.round(Number(e.target.value)*100)})}/></label></div>
   {row.kind==='extra'&&<label className="check-row"><input type="checkbox" checked={row.approved} onChange={e=>update(row.id,{approved:e.target.checked,declined:false})}/>Tellija lisatöö kokkulepe kinnitatud</label>}
   {row.kind==='extra'&&!row.approved&&<><small>{row.declined?'Arvelt välja jäetud.':'Ei lisandu arvele enne kinnitamist.'}</small>{row.id.startsWith('proposal-')&&!row.declined&&<button type="button" className="text-button" onClick={()=>update(row.id,{declined:true,approved:false})}>Jäta arvelt välja</button>}</>}
  <button type="button" className="button secondary" onClick={()=>setExpanded(null)}>Valmis</button></div>}</div>)}
  <div className="action-grid two">{mode==='fixed'&&<button type="button" className="button secondary" onClick={()=>add('base')}>+ Lisa töörida</button>}<button type="button" className="button secondary" onClick={()=>add('extra')}>+ Lisa lisatöö</button></div>
  {mode==='fixed'&&<div className="customer-charge-row"><span>Kokkulepitud tööd</span><strong>{euros(baseTotal({...value,work_rows:rows}))}</strong></div>}
  <div className="customer-charge-row"><span>Kinnitatud lisatööd</span><strong>{euros(extraTotal({...value,work_rows:rows}))}</strong></div>
  {mode==='fixed'&&<div className="customer-charge-row"><strong>Arvele kokku</strong><strong>{euros(rowsTotal(rows))}</strong></div>}
 </div>
}
