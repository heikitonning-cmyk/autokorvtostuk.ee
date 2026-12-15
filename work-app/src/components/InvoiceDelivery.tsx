'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import type { SheetInput } from '@/lib/delivery-sheet'

type Receipt={state:string;sent_at:string|null;method:string;invoice_number:string}
type Approval={id:string;rev:number;token:string;sheet_id:string;version:number;number:string;date:string;due:string;party:string;total:number;description:string;newClient?:boolean;code?:string;notes?:string;vat:number;destination:string}
const amount=(v:number)=>(v/100).toLocaleString('et-EE',{style:'currency',currency:'EUR'})
export function InvoiceDelivery({jobId,manager,input,initialCode}:{initialCode?:string|null;jobId:string;manager:boolean;input:SheetInput;total:number}) {
 const router=useRouter()
 const [receipt,setReceipt]=useState<Receipt|null>(null)
 const [preview,setPreview]=useState<Approval|null>(null)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const [method,setMethod]=useState<string>(input.deliveryMethod==='einvoice'?'einvoice':'email')
 const [email,setEmail]=useState(input.email||'')
 const [code,setCode]=useState(input.registryCode||initialCode||'')
 const emailField=useRef<HTMLInputElement>(null)
 const codeField=useRef<HTMLInputElement>(null)
 const dialog=useRef<HTMLDialogElement>(null)
 useEffect(()=>{
   if(preview&&!receipt)dialog.current?.showModal()
   else dialog.current?.close()
 },[preview,receipt])
 const latch=useRef(false)
 useEffect(()=>{
   let active=true
   const db=createClient()
   const check=async()=>{
     const {data}=await db.from('job_invoice_delivery').select('state,sent_at,method,invoice_number').eq('job_id',jobId).maybeSingle()
     if(active&&data)setReceipt(old=>old?.state==='sent'?old:data)
   }
   void check()
   const onFocus=()=>{if(!document.hidden)void check()}
   document.addEventListener('visibilitychange',onFocus)
   return ()=>{active=false;document.removeEventListener('visibilitychange',onFocus)}
 },[jobId,manager])
 async function perform(confirm:boolean){
   if(latch.current||(confirm&&!preview))return
   if(!confirm){
     if(method==='email'&&(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email.trim())||email.trim().length>100)){
       setMessage(email.trim()?'Kontrolli arve saaja e-posti aadressi.':'Sisesta arve saaja e-post.')
       emailField.current?.focus()
       return
     }
     if((method==='einvoice'||code.trim())&&!/^\d{8}$/.test(code.trim())){
       setMessage('Sisesta 8-kohaline registrikood.')
       codeField.current?.focus()
       return
     }
   }
   latch.current=true;setBusy(true);setMessage('')
   try{
     const r=await fetch('/api/jobs/'+encodeURIComponent(jobId)+'/invoice-delivery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(confirm?{confirm:true,approval:preview}:{confirm:false,destination:{method,email:email.trim(),code:code.trim()}})})
     const data=await r.json()
     if(!r.ok||data.error){
       if(!confirm&&/registrikood/i.test(data.error||''))requestAnimationFrame(()=>codeField.current?.focus())
       throw new Error(data.error||'Kontrolli arve andmeid.')
     }
     if(data.receipt){setReceipt(data.receipt);setPreview(null);router.refresh()}
     else if(!confirm&&data.approval)setPreview(data.approval)
     else throw new Error('Saatmine vajab kontrollimist e-arveldajas.')
   }catch(e){setPreview(null);setMessage(e instanceof Error?e.message:'Ühendus katkes. Kontrolli saatmist e-arveldajas.')}
   finally{latch.current=false;setBusy(false)}
 }
 if(receipt?.state==='sent'&&receipt.sent_at)return <p role="status" style={{color:'#085e42',fontWeight:700}}>✓ Arve {receipt.invoice_number} saadetud · {receipt.method==='email'?'e-post':'e-arve'} · {new Date(receipt.sent_at).toLocaleString('et-EE',{timeZone:'Europe/Tallinn'})}</p>
 if(receipt)return <p role="status">Saatmine vajab kontrolli. Topeltsaatmine on blokeeritud.</p>
 if(!manager)return <small>Arve saatmise kinnitab juhataja.</small>
 return <div className="stack" style={{overflowWrap:'anywhere'}}>
   {preview&&<dialog ref={dialog} aria-label="Arve eelvaade" onCancel={e=>{if(busy)e.preventDefault();else setPreview(null)}} style={{width:'min(92vw,26rem)',maxHeight:'85dvh',border:0,borderRadius:18,padding:20,margin:'auto',color:'inherit'}}>
    <div className="stack">
     <h2>Arve {preview.number} · {amount(preview.total)}</h2>
     <div><strong>{preview.party}</strong> {preview.code}<br/>{preview.destination}</div>
     <div>{preview.description}<br/>Arve kuupäev {preview.date.split('-').reverse().join('.')}<br/>Tähtaeg {preview.due.split('-').reverse().join('.')} · KM {amount(preview.vat)}</div>
     {preview.notes&&<small>{preview.notes}</small>}
     {preview.newClient&&<small>Lisame ettevõtte e-arveldajasse uue kliendina.</small>}
     <p>Kas kinnitad arve loomise ja saatmise e-arveldajas?</p>
     <div className="action-grid two">
      <button type="button" className="button secondary" disabled={busy} onClick={()=>setPreview(null)}>Tagasi</button>
      <button type="button" className="button primary" disabled={busy} onClick={()=>perform(true)}>{busy?'Saadan…':'Kinnitan'}</button>
     </div>
    </div>
   </dialog>}
   <div className="action-grid two" style={{alignItems:'end',gridTemplateColumns:'repeat(2,minmax(0,1fr))'}}>
     <label style={{minWidth:0}}>Saatmisviis<select style={{minWidth:0}} disabled={busy} value={method} onChange={e=>{setMethod(e.target.value);setMessage('')}}>
       <option value="email">E-post (PDF)</option><option value="einvoice">E-arve</option>
     </select></label>
     <label style={{minWidth:0}}>Registrikood<input style={{minWidth:0}} ref={codeField} inputMode="numeric" maxLength={8} placeholder={method==='email'?'Uuel kliendil':'8 numbrit'} disabled={busy||!!input.registryCode} value={code} onChange={e=>{setCode(e.target.value);setMessage('')}}/></label>
   </div>
   {method==='email'&&<label>Arve saaja e-post<input ref={emailField} type="email" autoCapitalize="none" disabled={busy} value={email} onChange={e=>{setEmail(e.target.value);setMessage('')}}/></label>}
   {message&&<p className="alert danger" role="alert">{message}</p>}
     <button className="button primary wide" type="button" disabled={busy} onClick={()=>perform(false)}>{busy?(preview?'Saadan…':'Kontrollin…'):'Saada arve'}</button>
 </div>
}
