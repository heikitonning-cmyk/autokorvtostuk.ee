'use client'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { WorkRowsEditor } from './WorkRowsEditor'
import { billingMode,type ExtraRequest } from '@/lib/object-workflow'
import {planningPrice,estimateDuration,unitHourlyRate} from '@/lib/object-card'
import { customerPrice, type CustomerPricing } from '@/lib/customer-pricing'
import { euros, hours } from '@/lib/payroll'

function MoneyInput({label,value,onChange,optional=false,signed=false}:{label:string;value:number|null;onChange:(value:number|null)=>void;optional?:boolean;signed?:boolean}) {
  return <label>{label}<input type="number" min={signed?undefined:0} max={9999999.99} step="0.01" required={!optional} value={value===null?'':value/100} onChange={e=>onChange(e.target.value===''?null:Math.round(Number(e.target.value)*100))}/></label>
}
function MinutesInput({label,value,onChange,optional=false}:{label:string;value:number|null;onChange:(value:number|null)=>void;optional?:boolean}) {
  return <label>{label}<input type="number" min={optional?1:0} max={1440} step={1} required={!optional} placeholder={optional?'Objekti tööaja järgi':''} value={value??''} onChange={e=>onChange(e.target.value===''?null:Number(e.target.value))}/></label>
}
export function CustomerPriceFields({value:p,start,end,onChange,note,description,noteEditor,requests=[]}:{
  value:CustomerPricing;start:string;end:string;onChange:(p:CustomerPricing)=>void
  note:string;description:string;noteEditor:ReactNode;requests?:ExtraRequest[]
}) {
  const change=(patch:Partial<CustomerPricing>)=>onChange({...p,...patch})
  let price:ReturnType<typeof customerPrice>|undefined,error='',estimated=false
  const estimate=estimateDuration(p,description)
  try {const plan=planningPrice(p,start,end,description);price=plan.price;estimated=plan.estimated} catch(e){error=(e as Error).message}
  const lineTotal=(amount:number|undefined)=>price?.minutes==null?'—':euros(amount??0)
  const fixed=billingMode(p)==='fixed'
  const rates=<div className="stack hourly-visible">
    <h3>Tunnihinnad ja sõit</h3>
    {price?.actualMinutes==null&&p.billed_minutes===null&&<label>Eeldatav kestus, h<input type="number" min="0.016" max="24" step="any" inputMode="decimal" value={estimate==null?'':estimate/60} onChange={e=>change({estimate_minutes:e.target.value===''?null:Math.round(Number(e.target.value)*60)})}/><small>Hinnang ei määra arveldatavat tööaega.</small></label>}
    <div className="form-grid two">
      {p.lift_enabled&&<MoneyInput label={p.driver_rate===0?'Tõstuk koos juhiga, €/h':'Tõstuk, €/h'} value={p.lift_rate} onChange={v=>change({lift_rate:v as number})}/>}
      <MoneyInput label="Kilomeetrihind, €/km" value={p.km_rate} onChange={v=>change({km_rate:v as number})}/>
    </div>
    <div className="customer-charge-row"><label className="check-row"><input type="checkbox" checked={p.lift_enabled} onChange={e=>change({lift_enabled:e.target.checked})}/>{p.driver_rate===0?'Tõstuk koos juhiga':'Tõstuk'} <small>{euros(p.lift_rate)}/h</small></label><strong>{lineTotal(price?.lift)}</strong></div>
    {p.driver_rate>0&&<div className="customer-charge-row"><span>Juht · {euros(p.driver_rate)}/h</span><strong>{lineTotal(price?.driver)}</strong></div>}
    <div className="customer-charge-row"><label className="check-row"><input type="checkbox" checked={p.operator_work} onChange={e=>change({operator_work:e.target.checked})}/>Juht teeb töö <small>+{euros(p.operator_rate)}/h</small></label><strong>{lineTotal(price?.operator)}</strong></div>
    <div className="customer-charge-row"><label className="helper-count">Abiliste arv<input type="number" min={0} max={50} step={1} required value={p.helper_count} onChange={e=>change({helper_count:Number(e.target.value)})}/><small>{euros(p.helper_rate)}/h inimese kohta</small></label><strong>{lineTotal(price?.helper)}</strong></div>
    <div className="form-grid two">
      <label className="check-row"><input type="checkbox" checked={p.drive_minutes===60&&p.km===0} onChange={e=>change(e.target.checked?{drive_minutes:60,km:0}:{drive_minutes:0})}/>Tallinn — 1 h sõitu ({euros(p.drive_rate)})</label>
      <label>Väljaspool Tallinna: km kokku<input type="number" min={0} max={10000} step="0.01" required value={p.km} onChange={e=>{const km=Number(e.target.value);change(km>0?{km,drive_minutes:0}:{km})}}/><small className="muted">{euros(p.km_rate)}/km · sisesta arvestatav sõidumaa kokku</small></label>
    </div>
    <small className="muted">Vali Tallinna sõidutasu või sisesta kilomeetrid. Kilomeetrite sisestamine asendab Tallinna sõidutasu. Sõidule „Juht teeb töö” lisatasu ei rakendu.</small>
    {price?.minutes!=null&&price.minutes!==price.actualMinutes&&!estimated&&<small>Arvestatav aeg {hours(price.minutes)}</small>}
    {!!price?.drive&&<div className="customer-charge-row"><small>Sõiduaeg {hours(p.drive_minutes)}</small><strong>{euros(price.drive)}</strong></div>}
    {!!price?.distance&&<div className="customer-charge-row"><small>Transport {p.km} km</small><strong>{euros(price.distance)}</strong></div>}
    {!!p.adjustment&&<div className="customer-charge-row"><small>Hinnakorrektsioon</small><strong>{euros(p.adjustment)}</strong></div>}
    {price?.calculated!=null&&price.minimumTopUp>0&&<div className="customer-charge-row"><small>Miinimumtasu täitmine ({euros(p.minimum)})</small><strong>+{euros(price.minimumTopUp)}</strong></div>}
    <details><summary>Muuda selle objekti hindu ja arvestust</summary><div className="stack top-gap">
      <div className="form-grid two"><MoneyInput label="Juhi eraldi tasu, €/h" value={p.driver_rate} onChange={v=>change({driver_rate:v as number})}/><MoneyInput label="Juht teeb töö, lisatasu €/h" value={p.operator_rate} onChange={v=>change({operator_rate:v as number})}/><MoneyInput label="Abiline, €/h inimese kohta" value={p.helper_rate} onChange={v=>change({helper_rate:v as number})}/><MoneyInput label="Kogu tellimuse miinimumtasu, €" value={p.minimum} onChange={v=>change({minimum:v as number})}/><MinutesInput label="Arvestatav aeg, min" value={p.billed_minutes} optional onChange={v=>change({billed_minutes:v})}/></div>
      <small className="muted">Juhi eraldi tasu 0 € tähendab, et juht on tõstuki hinnas. Tühi arvestatav aeg kasutab objekti algust ja lõppu.</small>
      <div className="form-grid two"><MinutesInput label="Juhi tehtava töö aeg, min" optional value={p.operator_minutes} onChange={v=>change({operator_minutes:v})}/><MinutesInput label="Iga abilise tööaeg, min" optional value={p.helper_minutes} onChange={v=>change({helper_minutes:v})}/></div>
      <small className="muted">Siinsed hinnad kehtivad ainult sellele objektile. <Link href="/manager/settings" target="_blank">Ava üldhinnad</Link></small>
    </div></details>
    <details><summary>Sõit ja hinnakorrektsioon</summary><div className="form-grid two top-gap"><MinutesInput label="Sõiduaeg, min" value={p.drive_minutes} onChange={v=>change((v as number)>0?{drive_minutes:v as number,km:0}:{drive_minutes:v as number})}/><MoneyInput label="Sõit, €/h" value={p.drive_rate} onChange={v=>change({drive_rate:v as number})}/><MoneyInput signed label="Lisatasu / soodustus, €" value={p.adjustment} onChange={v=>change({adjustment:v as number})}/></div></details>
  </div>
  return <section className="customer-price stack" aria-label="Objekti hind tellijale">
    <div className="day-team-heading">
      <div>
        <h3>{fixed?'Kokkuleppehind':estimated?'Eeldatav hind':'Hind tellijale'}</h3>
        <small>{fixed?(p.lift_enabled?'Töö tõstukiga':'Töö tõstukita'):estimated&&estimate!==null?`Eeldatav kestus ${hours(estimate)} · tegelik aeg saatelehe järgi`:price?.actualMinutes!=null?`Tööaeg ${hours(price.actualMinutes)}`:'Tööaeg veel määramata'}</small>
      </div>
      <strong className="customer-price-total" aria-live="polite">{price?.total!=null?euros(price.total):fixed?'Hind määramata':`${euros(unitHourlyRate(p))}/h`}</strong>
    </div>
    {fixed&&price?.actualMinutes==null&&<label>Eeldatav kestus, h<input type="number" min="0.016" max="24" step="any" inputMode="decimal" value={estimate==null?'':estimate/60} onChange={e=>change({estimate_minutes:e.target.value===''?null:Math.round(Number(e.target.value)*60)})}/><small>Ainult palgakulu hinnanguks. Kokkuleppehinda ei muuda.</small></label>}
    <WorkRowsEditor value={p} note={note} onChange={onChange} requests={requests} beforeRows={!fixed?rates:null}/>
    <details><summary>Juhi märkused</summary><div className="top-gap">{noteEditor}</div></details>
    {error&&<p className="error-text" role="alert">{error}</p>}
  </section>
}
