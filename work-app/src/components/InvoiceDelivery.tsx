'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import type { SheetInput } from '@/lib/delivery-sheet'

type Receipt={state:string;sent_at:string|null;method:string;invoice_number:string}
type Approval={id:string;rev:number;token:string;sheet_id:string;version:number;number:string;date:string;due:string;party:string;total:number;description:string;notes?:string;vat:number;destination:string}
const amount=(v:number)=>(v/100).toLocaleString('et-EE',{style:'currency',currency:'EUR'})
export function InvoiceDelivery({jobId,manager,input,total}:{jobId:string;manager:boolean;input:SheetInput;total:number}) {
 const router=useRouter()
 const [receipt,setReceipt]=useState<Receipt|null>(null)
 const [preview,setPreview]=useState<Approval|null>(null)
 const [enabled,setEnabled]=useState<boolean|null>(null)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const latch=useRef(false)
 useEffect(()=>{
   let active=true
   const db=createClient()
   const check=async()=>{
     const {data}=await db.from('job_invoice_delivery').select('state,sent_at,method,invoice_number').eq('job_id',jobId).maybeSingle()
     if(active&&data)setReceipt(old=>old?.state==='sent'?old:data)
   }
   void check()
   if(manager)void fetch('/api/jobs/'+encodeURIComponent(jobId)+'/invoice-delivery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({statusOnly:true})})
    .then(r=>r.ok?r.json():null).then(result=>{if(active)setEnabled(result?.send===true)}).catch(()=>{if(active)setEnabled(false)})
   const onFocus=()=>{if(!document.hidden)void check()}
   document.addEventListener('visibilitychange',onFocus)
   return ()=>{active=false;document.removeEventListener('visibilitychange',onFocus)}
 },[jobId,manager])
 async function perform(confirm:boolean){
   if(latch.current||(confirm&&!preview))return
   latch.current=true;setBusy(true);setMessage('')
   try{
     const r=await fetch('/api/jobs/'+encodeURIComponent(jobId)+'/invoice-delivery',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(confirm?{confirm:true,approval:preview}:{confirm:false})})
     const data=await r.json()
     if(!r.ok||data.error)throw new Error(data.error||'Kontrolli arve andmeid.')
     if(data.receipt){setReceipt(data.receipt);setPreview(null);router.refresh()}
     else if(!confirm&&data.approval)setPreview(data.approval)
     else throw new Error('Saatmine vajab kontrollimist e-arveldajas.')
   }catch(e){setPreview(null);setMessage(e instanceof Error?e.message:'Ühendus katkes. Kontrolli saatmist e-arveldajas.')}
   finally{latch.current=false;setBusy(false)}
 }
 if(receipt?.state==='sent'&&receipt.sent_at)return <p role="status" style={{color:'#085e42',fontWeight:700}}>✓ Arve {receipt.invoice_number} saadetud · {receipt.method==='email'?'e-post':'e-arve'} · {new Date(receipt.sent_at).toLocaleString('et-EE',{timeZone:'Europe/Tallinn'})}</p>
 if(receipt)return <p role="status">Saatmine vajab kontrolli. Topeltsaatmine on blokeeritud.</p>
 if(!manager)return <small>Arve saatmise kinnitab juhataja.</small>
 const selected=input.deliveryMethod==='email'||input.deliveryMethod==='einvoice'
 return <div className="form-card stack" style={{overflowWrap:'anywhere'}}>
   <strong>Arve · {amount(total)}</strong>
   <div>{input.customer} {input.registryCode||''} · {selected?(input.deliveryMethod==='email'?input.email:'E-arve'):'Saatmisviis valimata'}</div>
   {preview?<><strong>Arve {preview.number} · {preview.party}</strong>
    <p>{preview.description}<br/>Arve kuupäev {preview.date} · Tähtaeg {preview.due}<br/>Kokku {amount(preview.total)}, sh KM {amount(preview.vat)}<br/>Saaja {preview.destination}</p>
    {preview.notes&&<p>{preview.notes}</p>}
    <p>Kinnitan selle arve loomise, registreerimise ja saatmise e-arveldajas.</p>
    <button type="button" className="button primary wide" disabled={busy} onClick={()=>perform(true)}>{busy?'Saadan…':'Kinnita ja saada arve'}</button>
    <button type="button" className="button secondary" disabled={busy} onClick={()=>setPreview(null)}>Katkesta</button>
    </>:<>
     {!selected&&<><button type="button" className="button primary wide" disabled>Kontrolli arvet enne saatmist</button><p role="status">Saatelehel on saatmisviis valimata. Selle saatelehe arvet automaatselt saata ei saa; arve tuleb koostada ja saata e-arveldajas käsitsi.</p><a className="button secondary" href="https://e-arveldaja.rik.ee/" target="_blank" rel="noopener noreferrer">Ava e-arveldaja</a></>}
     {selected&&!enabled&&<><button type="button" className="button primary wide" disabled>Kinnita ja saada arve</button><small>{enabled===null?'Kontrollin saatmisõigust…':'Saatmine on suletud. Juhataja saab koostada mustandi AI-pealikus.'}</small></>}
     {selected&&enabled&&<button className="button primary wide" type="button" disabled={busy} onClick={()=>perform(false)}>{busy?'Kontrollin…':'Kontrolli arvet enne saatmist'}</button>}
     <a className="button secondary" href={'https://euro-kapital-ai-pealik.heiki-tonning.chatgpt.site/#raamatupidaja/'+jobId} target="_blank" rel="noopener noreferrer">Ava arve AI-pealikus</a>
    </>}
   {message&&<p role="alert">{message}</p>}
 </div>
}
