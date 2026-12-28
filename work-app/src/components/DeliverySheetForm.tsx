'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { sheetDefaults, transportNotice, type SheetJob, type SheetInput, type SheetDayInput, type SavedSheet, type DeliverySnapshot, type Signature } from '@/lib/delivery-sheet'
import { billingMode } from '@/lib/object-workflow'
import { InvoiceDelivery } from './InvoiceDelivery'
import { DeliveryInvoiceLine } from './DeliveryInvoiceLine'
import { SignaturePad } from './SignaturePad'
import styles from './DeliverySheetForm.module.css'

const money=(c:number)=>(c/100).toLocaleString('et-EE',{style:'currency',currency:'EUR'})
const quantity=(n:number)=>n.toLocaleString('et-EE',{maximumFractionDigits:2})
function SignatureImage({value}:{value:Signature}) {
  return <>{value.map((stroke,i)=><polyline key={i} points={stroke.map(p=>p.join(',')).join(' ')} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>)}</>
}
function SheetReview({sheet,number}:{sheet:DeliverySnapshot;number?:string}) {
  const {input}=sheet
  return <div className="stack">
    <div><h3>ARVE-SAATELEHT{number?` nr ${number}`:''}</h3><strong>{sheet.supplier.name}</strong><p>Reg. {sheet.supplier.registry} · {sheet.supplier.address}<br/>Tel. {sheet.supplier.phone}</p></div>
    <div><strong>Tellija / maksja: {input.customer}</strong>{input.registryCode&&<div>Registrikood {input.registryCode}</div>}<div>{input.deliveryMethod==='einvoice'?'E-arve':input.deliveryMethod==='email'?'Arve e-postiga':'Arve saatmine eraldi'}</div><p>{input.billingAddress}<br/>{input.contact}{input.email&&` · ${input.email}`}</p></div>
    <div><strong>{sheet.object}</strong>{sheet.address!==sheet.object&&<p>{sheet.address}</p>}<p>{sheet.description}</p></div>
    {sheet.days? <div className="stack">{sheet.days.map(day=><div className="day-pay-row" key={day.jobId}><strong>{day.input.date.split('-').reverse().join('.')} · {day.pricing.non_billable?'Tühisõit':`${day.input.start}–${day.input.end}${day.input.nextDay?' (+1 päev)':''}`}</strong><span>{Math.floor(day.minutes/60)} h {day.minutes%60} min</span><strong>{money(day.total)}</strong></div>)}<p>Kokku {Math.floor(sheet.minutes/60)} h {sheet.minutes%60} min · {sheet.vehicle==='Tõstukita'?'Tõstukita':`Masin ${sheet.vehicle}`}</p></div>:
      <p><strong>{input.date.split('-').reverse().join('.')} · {input.start}–{input.end}{input.nextDay?' (+1 päev)':''}</strong><br/>Tööaeg {Math.floor(sheet.minutes/60)} h {sheet.minutes%60} min · {sheet.vehicle==='Tõstukita'?'Tõstukita':`Masin ${sheet.vehicle}`}</p>}
    <div className={styles.rows}>{sheet.rows.map((row,i)=><div className={styles.row} key={i}><div><strong>{row.label}</strong><small>{quantity(row.quantity)} {row.unit} × {money(row.rate)}</small></div><strong>{money(row.amount)}</strong></div>)}</div>
    <div className={styles.total}><strong>Kokku</strong><strong>{money(sheet.total)}</strong></div>
    {(sheet.pricing.invoice_reference||sheet.pricing.invoice_buyer||sheet.pricing.invoice_cc)&&<div><strong>Arve andmed</strong>{sheet.pricing.invoice_reference&&<p>Tellimus: {sheet.pricing.invoice_reference}</p>}{sheet.pricing.invoice_buyer&&<p>Ostja: {sheet.pricing.invoice_buyer}</p>}{sheet.pricing.invoice_cc&&<p>Arve koopia: {sheet.pricing.invoice_cc}</p>}</div>}
    <small>Hind vastavalt kinnitatud tööridadele ja töö hinnastusele. See saateleht ei märgi arvet esitatuks ega tasutuks.</small>
  </div>
}
function transportOptions(job:SheetJob) {
  const p=job.customer_pricing,s=job.price_snapshot_json
  const drive=p?Math.round((p.drive_minutes||60)*p.drive_rate/60):Math.round((s?.driveHourlyRate??45)*100),km=p?.km_rate??Math.round((s?.kmRate??1)*100)
  return <><option value="city">Tallinn · 1 kmpl × {money(drive)}</option><option value="km">Väljaspool Tallinna · {money(km)}/km</option></>
}
function TransportNotice({job,input}:{job:SheetJob;input:Pick<SheetInput,'transport'|'km'>}) {
  const text=transportNotice(job,input)
  return text?<p className="alert" role="status">{text}</p>:null
}
export function DeliverySheetForm({job,jobs=[job],initial,manager=false}:{manager?:boolean;job:SheetJob;jobs?:SheetJob[];initial:SavedSheet|null}) {
  const router=useRouter()
  const [input,setInput]=useState<SheetInput>(()=>({...sheetDefaults(job),deliveryMethod:'email'})),[open,setOpen]=useState(false)
  const [days,setDays]=useState<SheetDayInput[]>(()=>jobs.map(j=>({jobId:j.id,...sheetDefaults(j)})))
  const multiple=jobs.length>1
  const fixed=!!job.customer_pricing&&billingMode(job.customer_pricing)==='fixed'
  const fixedDay=(id:string)=>{const p=jobs.find(j=>j.id===id)?.customer_pricing;return !!p&&billingMode(p)==='fixed'}
  const unsigned=input.withoutSignature===true
  const [preview,setPreview]=useState<DeliverySnapshot|null>(null),[saved,setSaved]=useState(initial)
  const savedUnsigned=saved?.snapshot.input.withoutSignature===true
  const [signature,setSignature]=useState<Signature>([]),[confirmed,setConfirmed]=useState(false)
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  const timeEditor=useRef<HTMLDivElement>(null)
  const [focusTime,setFocusTime]=useState(false)
  useEffect(()=>{
    if(!focusTime||!open||preview||saved) return
    const field=timeEditor.current?.querySelector<HTMLInputElement>('input[type="time"]')
    if(field){field.focus({preventScroll:true});field.scrollIntoView({block:'center',behavior:'smooth'})}
    setFocusTime(false)
  },[focusTime,open,preview,saved])
  function editWorkTime() {
    setOpen(true);setPreview(null);setSignature([]);setConfirmed(false);setError('');setFocusTime(true)
  }
  const change=<K extends keyof SheetInput>(key:K,value:SheetInput[K])=>{setInput(s=>({...s,...(key==='customer'?{registryCode:'',email:'',billingAddress:''}:{}),[key]:value}));setPreview(null);setSignature([]);setConfirmed(false);setError('')}
  const changeDay=(id:string,patch:Partial<SheetDayInput>)=>{setDays(list=>list.map(d=>d.jobId===id?{...d,...patch}:d));setPreview(null);setSignature([]);setConfirmed(false);setError('')}
  async function submit(action:'preview'|'sign') {
    setBusy(true);setError('')
    try {
      const response=await fetch(`/api/jobs/${encodeURIComponent(job.id)}/delivery-sheet`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,input:input.deliveryMethod==='email'&&!input.email.trim()?{...input,deliveryMethod:'later'}:input,...(multiple?{days}:{}),snapshot:preview,signature,confirmed})})
      const data=await response.json()
      if(!response.ok) throw new Error(data.error||'Salvestamine ebaõnnestus.')
      if(action==='preview'){setPreview(data.snapshot);setSignature([]);setConfirmed(false)}else{setSaved(data.saved);setPreview(null);setSignature([]);router.refresh()}
    }catch(e){setError(e instanceof Error?e.message:'Ühendus katkes. Proovi uuesti.')}finally{setBusy(false)}
  }
  return <section className="detail-card stack" aria-label="Saateleht">
    <div className="day-team-heading"><h2>{saved?`Saateleht nr ${saved.sheet_number}`:'Saateleht ja tellija allkiri'}</h2>{saved&&<strong>{money(saved.snapshot.total)}</strong>}</div>
    <p>{saved?(savedUnsigned?'Salvestatud ilma tellija allkirjata':`Allkirjastatud · ${saved.snapshot.input.signer}`):'Kontrolli tegelikku tööaega ning tööde summat. Tellija kinnitab telefoni ekraanil sõrmega.'}</p>
    <div className={styles.actions}>
      <button type="button" className="button secondary wide" disabled={busy} aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Peida saateleht':saved?'Vaata saatelehte':'Täida saateleht'}</button>
      {!saved&&<button type="button" className="text-button" disabled={busy} onClick={editWorkTime}>Muuda tegelikku aega</button>}
    </div>
    {!manager&&saved&&!savedUnsigned&&<InvoiceDelivery jobId={saved.job_id} manager={manager} input={saved.snapshot.input} total={saved.snapshot.total}/>}
    {open&&(saved?<><SheetReview sheet={saved.snapshot} number={saved.sheet_number}/><DeliveryInvoiceLine number={saved.sheet_number} total={saved.snapshot.total}/>{!savedUnsigned&&<><strong>Tellija allkiri: {saved.snapshot.input.signer}</strong><svg className={styles.signature} viewBox="0 0 600 200" preserveAspectRatio="none" role="img" aria-label="Tellija salvestatud allkiri"><SignatureImage value={saved.signature}/></svg></>}<small>{savedUnsigned?'Salvestatud ilma tellija allkirjata':'Allkirjastatud'} {new Date(saved.signed_at).toLocaleString('et-EE',{timeZone:'Europe/Tallinn'})}. Salvestatud lehe andmed on lukustatud.</small></>:preview?<>
      <SheetReview sheet={preview}/>
      <button type="button" disabled={busy} className="button secondary" onClick={()=>{setPreview(null);setSignature([]);setConfirmed(false);setError('')}}>Tagasi andmeid muutma</button>
      {!unsigned&&<><h3>Tellija allkiri</h3><p>{input.signer} — kontrolli tööaega, sõitu ja kogusummat ning ava allkirjastamiseks suur kirjutuspind.</p>
      {signature.length>0&&<svg className={styles.signature} viewBox="0 0 600 200" role="img" aria-label="Tellija allkirja eelvaade"><SignatureImage value={signature}/></svg>}
      <SignaturePad disabled={busy} hasSignature={signature.length>0} onDone={value=>{setSignature(value);setConfirmed(false)}}/></>}
      {unsigned&&<p>Saateleht salvestatakse ilma tellija allkirjata. Tellija ei ole seda kinnitanud.</p>}
      <label className={styles.check}><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>{unsigned?'Kinnitan sisestatud tööaja, teenused ja summa':'Kinnitan tellijana ülal näidatud tööaja, teenused ja summa'} {money(preview.total)}.</label>
      <button type="button" className="button primary wide" disabled={busy||!confirmed||(!unsigned&&!signature.length)} onClick={()=>submit('sign')}>{busy?'Salvestan…':unsigned?'Salvesta ilma tellija allkirjata':'Kinnita ja salvesta allkirjastatud saateleht'}</button>
    </>:<form className="stack" onSubmit={e=>{e.preventDefault();submit('preview')}}>
      <fieldset disabled={busy} className={styles.fields}>
        <div className="stack" ref={timeEditor}>
          <h3>Tegelik tööaeg</h3>
          <small>Muuda algus- ja lõpuaega tegeliku töö järgi. Fikseeritud töödel kantakse üle kokkulepitud read ja kinnitatud lisatööd; tunnitöö hind arvutatakse tegeliku aja järgi.</small>
        {multiple?<div className="stack">{days.map((day,index)=><div className="form-card stack" key={day.jobId}>
          <h3>{index+1}. päev · {day.date.split('-').reverse().join('.')}</h3>
          {jobs.find(j=>j.id===day.jobId)?.customer_pricing?.non_billable?<p>Tühisõit · 0 € · tellija tööaega ei arvestata.</p>:<><div className={styles.times}><label>Tegelik algus<input required type="time" value={day.start} onChange={e=>changeDay(day.jobId,{start:e.target.value})}/></label><label>Tegelik lõpp<input required type="time" value={day.end} onChange={e=>changeDay(day.jobId,{end:e.target.value})}/></label></div>
          <label className={styles.check}><input type="checkbox" checked={day.nextDay} onChange={e=>changeDay(day.jobId,{nextDay:e.target.checked})}/>Lõpp järgmisel päeval</label>
          {fixedDay(day.jobId)?<small>Kokkulepitud tööd ja transport sisalduvad hinnaridades.</small>:<><label>Objektile ja tagasisõit<select value={day.transport} onChange={e=>changeDay(day.jobId,{transport:e.target.value as 'city'|'km'|'free'})}><option value="free">Tasuta transport · 0 €</option>{transportOptions(jobs.find(j=>j.id===day.jobId)??job)}</select></label>
          <TransportNotice job={jobs.find(j=>j.id===day.jobId)??job} input={day}/>
          {day.transport==='km'&&<label>Edasi-tagasi kilomeetrid<input required type="number" min="0.01" max="10000" step="0.01" inputMode="decimal" value={day.km||''} onChange={e=>changeDay(day.jobId,{km:Number(e.target.value)})}/></label>}
          <label className={styles.check}><input type="checkbox" checked={day.operatorWork} onChange={e=>changeDay(day.jobId,{operatorWork:e.target.checked})}/>Operaator teostab tööd</label></>}</>}
        </div>)}</div>:<>
        <label>Töö kuupäev<input required type="date" value={input.date} onChange={e=>change('date',e.target.value)}/></label>
        <div className={styles.times}><label>Tegelik algus<input required type="time" value={input.start} onChange={e=>change('start',e.target.value)}/></label><label>Tegelik lõpp<input required type="time" value={input.end} onChange={e=>change('end',e.target.value)}/></label></div>
        <label className={styles.check}><input type="checkbox" checked={input.nextDay} onChange={e=>change('nextDay',e.target.checked)}/>Lõpp järgmisel päeval</label>
        {fixed?<small>Kokkulepitud tööd ja transport sisalduvad hinnaridades.</small>:<><label>Objektile ja tagasisõit<select value={input.transport} onChange={e=>change('transport',e.target.value as 'city'|'km'|'free')}><option value="free">Tasuta transport · 0 €</option>{transportOptions(job)}</select></label>
        <TransportNotice job={job} input={input}/>
        {input.transport==='km'&&<label>Edasi-tagasi kilomeetrid<input required type="number" min="0.01" max="10000" step="0.01" inputMode="decimal" value={input.km||''} onChange={e=>change('km',Number(e.target.value))}/></label>}
        <label className={styles.check}><input type="checkbox" checked={input.operatorWork} onChange={e=>change('operatorWork',e.target.checked)}/>Operaator teostab tööd</label></>}
        </>}
        </div>
        <small>Tellimuse andmed täidetakse ette. Kontrolli neid ja lisa puuduv e-post või registrikood.</small>
        <label>Tellija / maksja<input required maxLength={300} value={input.customer} onChange={e=>change('customer',e.target.value)}/></label>
        <label>Maksja registrikood{input.deliveryMethod!=='einvoice'?' (ettevõttel)':''}<input inputMode="numeric" pattern="[0-9]{8}" placeholder="8 numbrit" required={input.deliveryMethod==='einvoice'} maxLength={8} value={input.registryCode??''} onChange={e=>change('registryCode',e.target.value)}/></label>
        <label>Kuhu saata arve?<select value={input.deliveryMethod??'email'} onChange={e=>change('deliveryMethod',e.target.value as SheetInput['deliveryMethod'])}>
          <option value="email">E-postile (PDF)</option><option value="einvoice">E-arve</option><option value="later">Otsustan hiljem</option>
        </select></label>
        {input.deliveryMethod==='einvoice'?<small>Enne saatmist kontrollime e-arve võimalust maksja registrikoodi järgi.</small>:<label>{input.deliveryMethod==='email'?'Arve saaja e-post':'Kontaktmeil (valikuline)'}<input type="email" autoCapitalize="none" maxLength={254} value={input.email} onChange={e=>change('email',e.target.value)}/>{input.deliveryMethod==='email'&&!input.email.trim()&&<small>Juhataja saab e-posti lisada enne arve saatmist.</small>}</label>}
        <details><summary>Tellija kontaktandmed</summary><div className="stack top-gap"><label>Tellija aadress<input maxLength={300} value={input.billingAddress} onChange={e=>change('billingAddress',e.target.value)}/></label><label>Telefon / kontaktisik<input maxLength={300} value={input.contact} onChange={e=>change('contact',e.target.value)}/></label></div></details>
        <label className={styles.check}><input type="checkbox" checked={unsigned} onChange={e=>change('withoutSignature',e.target.checked)}/>Salvesta ilma tellija allkirjata</label>
        {!unsigned&&<label>Tellija allkirjastaja nimi<input required maxLength={300} autoComplete="name" value={input.signer} onChange={e=>change('signer',e.target.value)}/></label>}
      </fieldset>
      <button className="button primary wide" disabled={busy}>{busy?'Koostan…':unsigned?'Vaata üle ja salvesta':'Näita tellijale ja võta allkiri'}</button>
    </form>)}
    {error&&<p role="alert" className="alert danger">{error}</p>}
  </section>
}

