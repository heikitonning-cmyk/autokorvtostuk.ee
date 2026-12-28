'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import type { SheetInput } from '@/lib/delivery-sheet'
import { isInvoiceSent, type InvoiceAssistantTask, type InvoiceDeliveryReceipt } from '@/lib/invoices'
import { canPrepareInvoiceAssistant, shouldPollInvoiceAssistant } from '@/lib/invoice-assistant-ui'
import { InvoiceAssistantStatus } from './InvoiceAssistantStatus'
import { InvoiceDeliveryStatus } from './InvoiceDeliveryStatus'

type Approval={id:string;rev:number;token:string;sheet_id:string;version:number;number:string;date:string;due:string;party:string;total:number;description:string;newClient?:boolean;code?:string;notes?:string;invoice_info?:string;vat:number;destination:string;withoutSignature?:boolean}
const amount=(v:number)=>(v/100).toLocaleString('et-EE',{style:'currency',currency:'EUR'})

export function InvoiceDelivery({jobId,manager,input,initialCode,initialReceipt,requirements}:{requirements?:{invoice_reference?:string;invoice_buyer?:string;invoice_cc?:string};initialCode?:string|null;initialReceipt?:InvoiceDeliveryReceipt|null;jobId:string;manager:boolean;input:SheetInput;total:number}) {
 const router=useRouter()
 const unsignedNotice='Saateleht on ilma tellija allkirjata. Arve saatmise kinnitab juhataja.'
 const [receipt,setReceipt]=useState<InvoiceDeliveryReceipt|null>(initialReceipt??null)
 const [task,setTask]=useState<InvoiceAssistantTask|null>(null)
 const [preview,setPreview]=useState<Approval|null>(null)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
 const [checking,setChecking]=useState(manager),[statusReady,setStatusReady]=useState(!manager)
 const [method,setMethod]=useState<string>(input.deliveryMethod==='einvoice'?'einvoice':'email')
 const [email,setEmail]=useState(input.email||'')
 const [code,setCode]=useState(input.registryCode||initialCode||'')
 const emailField=useRef<HTMLInputElement>(null),codeField=useRef<HTMLInputElement>(null)
 const dialog=useRef<HTMLDialogElement>(null)
 const latch=useRef(false),mounted=useRef(false),generation=useRef(0)
 const statusRequest=useRef<AbortController|null>(null),submitRequest=useRef<AbortController|null>(null)
 const refreshedReceipt=useRef('')

 const loadStatus=useCallback(async()=>{
   if(!manager||!mounted.current||latch.current||statusRequest.current)return
   const controller=new AbortController(),version=generation.current
   statusRequest.current=controller
   try{
     const response=await fetch('/api/jobs/'+encodeURIComponent(jobId)+'/invoice-delivery',{
       method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,
       body:JSON.stringify({statusOnly:true}),
     })
     const data=await response.json()
     if(!mounted.current||controller.signal.aborted||version!==generation.current)return
     if(!response.ok||data.error)throw new Error(typeof data.error==='string'?data.error:'Arve oleku kontroll ebaõnnestus.')
     setTask(data.task??null)
     setReceipt(old=>isInvoiceSent(old)?old:data.receipt??null)
     setStatusReady(true)
     setMessage('')
   }catch(error){
     if(mounted.current&&!controller.signal.aborted&&version===generation.current){
       setMessage(error instanceof Error?error.message:'Arve oleku kontroll ebaõnnestus.')
     }
   }finally{
     if(statusRequest.current===controller)statusRequest.current=null
     if(mounted.current&&!controller.signal.aborted&&version===generation.current)setChecking(false)
   }
 },[jobId,manager])

 useEffect(()=>{
   mounted.current=true
   setReceipt(initialReceipt??null);setTask(null);setPreview(null);setMessage('');setBusy(false)
   latch.current=false
   setMethod(input.deliveryMethod==='einvoice'?'einvoice':'email');setEmail(input.email||'');setCode(input.registryCode||initialCode||'')
   setChecking(manager);setStatusReady(!manager)
   refreshedReceipt.current=''
   const version=generation.current
   let check:()=>Promise<void>
   if(manager)check=loadStatus
   else {
     const db=createClient()
     check=async()=>{
       const {data}=await db.from('job_invoice_delivery').select('state,sent_at,method,invoice_number,failure_stage,failure_message').eq('job_id',jobId).maybeSingle()
       if(mounted.current&&version===generation.current&&data)setReceipt(old=>isInvoiceSent(old)?old:data)
     }
   }
   void check()
   const onFocus=()=>{if(!document.hidden)void check()}
   document.addEventListener('visibilitychange',onFocus)
   return ()=>{
     mounted.current=false;generation.current++
     document.removeEventListener('visibilitychange',onFocus)
     const status=statusRequest.current,submission=submitRequest.current
     statusRequest.current=null;submitRequest.current=null
     status?.abort();submission?.abort()
   }
 },[jobId,manager,loadStatus])

 useEffect(()=>{
   if(!manager||!shouldPollInvoiceAssistant(task,receipt))return
   const timer=window.setInterval(()=>{if(!document.hidden)void loadStatus()},8000)
   return ()=>window.clearInterval(timer)
 },[manager,task?.id,task?.state,receipt?.state,loadStatus])

 useEffect(()=>{
   if(isInvoiceSent(receipt)){
     const key=receipt.invoice_number+':'+receipt.sent_at
     if(refreshedReceipt.current!==key){refreshedReceipt.current=key;router.refresh()}
   }
 },[receipt,router])

 useEffect(()=>{
   if(preview&&canPrepareInvoiceAssistant(task,receipt))dialog.current?.showModal()
   else dialog.current?.close()
 },[preview,receipt,task])

 async function perform(confirm:boolean){
   if(latch.current||!statusReady||!canPrepareInvoiceAssistant(task,receipt)||(confirm&&!preview))return
   if(requirements?.invoice_cc){setMessage('Arve koopia nõue vajab eraldi kinnitatud saatmisviisi.');return}
   if(!confirm){
     if(method==='email'&&(!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email.trim())||email.trim().length>100)){
       setMessage(email.trim()?'Kontrolli arve saaja e-posti aadressi.':'Sisesta arve saaja e-post.')
       emailField.current?.focus();return
     }
     if((method==='einvoice'||code.trim())&&!/^\d{8}$/.test(code.trim())){
       setMessage('Sisesta 8-kohaline registrikood.')
       codeField.current?.focus();return
     }
   }
   latch.current=true;generation.current++;setBusy(true);setMessage('')
   statusRequest.current?.abort();statusRequest.current=null
   const controller=new AbortController()
   submitRequest.current=controller
   try{
     const response=await fetch('/api/jobs/'+encodeURIComponent(jobId)+'/invoice-delivery',{
       method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:controller.signal,
       body:JSON.stringify(confirm?{confirm:true,mode:'direct',approval:preview}:{confirm:false,destination:{method,email:email.trim(),code:code.trim()}}),
     })
     const data=await response.json()
     if(!mounted.current||controller.signal.aborted)return
     if(data.receipt){setReceipt(data.receipt);setPreview(null)}
     if(data.task){setTask(data.task);setPreview(null)}
     if(!response.ok||data.error){
       if(!confirm&&/registrikood/i.test(data.error||''))requestAnimationFrame(()=>codeField.current?.focus())
       throw new Error(typeof data.error==='string'?data.error:'Kontrolli arve andmeid.')
     }
     if(data.receipt||data.task)return
     if(!confirm&&data.approval)setPreview(data.approval)
     else throw new Error('Kontrolli arve olekut e-arveldajas.')
   }catch(error){
     if(mounted.current&&!controller.signal.aborted){
       setPreview(null)
       setMessage(error instanceof Error?error.message:'Ühendus katkes. Kontrolli arve olekut.')
       if(confirm)setStatusReady(false)
     }
   }finally{
     if(submitRequest.current===controller){submitRequest.current=null;latch.current=false}
     if(mounted.current&&!controller.signal.aborted)setBusy(false)
   }
 }

 if(!canPrepareInvoiceAssistant(task,receipt))return <div className="stack">
   {receipt&&manager?<InvoiceDeliveryStatus receipt={receipt} jobId={jobId}/>:<InvoiceAssistantStatus task={task} receipt={receipt}/>}
   {message&&<p className="alert danger" role="alert">{message}</p>}
 </div>
 if(!manager)return <small>Arve saatmise kinnitab juhataja.</small>
 if(!statusReady)return <div className="stack">
   {checking?<p role="status">Kontrollin arve olekut…</p>:<>
     <p className="alert danger" role="alert">{message||'Arve olekut ei õnnestunud kontrollida.'}</p>
     <button type="button" className="button secondary" onClick={()=>{setChecking(true);void loadStatus()}}>Kontrolli uuesti</button>
   </>}
 </div>
 return <div className="stack" style={{overflowWrap:'anywhere'}}>
   {task&&<InvoiceAssistantStatus task={task}/>}
   {input.withoutSignature===true&&<p className="alert">{unsignedNotice}</p>}
   {preview&&<dialog ref={dialog} aria-label="Arve eelvaade" onCancel={event=>{if(busy)event.preventDefault();else setPreview(null)}} style={{width:'min(92vw,29rem)',maxHeight:'85dvh',border:0,borderRadius:18,padding:20,margin:'auto',color:'inherit'}}>
    <div className="stack">
     <h2>Arve {preview.number} · {amount(preview.total)}</h2>
     {preview.withoutSignature===true&&<p className="alert">{unsignedNotice}</p>}
     <small>Eelvaade kehtib 3 minutit.</small>
     <div><strong>{preview.party}</strong> {preview.code}<br/>{preview.destination}</div>
     <div>{preview.description}<br/>Arve kuupäev {preview.date.split('-').reverse().join('.')}<br/>Tähtaeg {preview.due.split('-').reverse().join('.')} · KM {amount(preview.vat)}</div>
     {preview.invoice_info&&<div style={{whiteSpace:'pre-line'}}><strong>Arvel kuvatav info</strong><br/>{preview.invoice_info}</div>}
     {preview.notes&&<div><small>{preview.notes.replace(/(\d{4})-(\d{2})-(\d{2})$/, '$3.$2.$1')}</small></div>}
     <p>{preview.newClient?'Kinnitamisel lisab e-arveldaja ettevõtte uue kliendina, koostab arve ja saadab selle näidatud saajale.':'Kinnitamisel koostab e-arveldaja arve ja saadab selle näidatud saajale.'}</p>
     <div className="action-grid two">
      <button type="button" className="button secondary" disabled={busy} onClick={()=>setPreview(null)}>Tagasi</button>
      <button type="button" className="button primary" disabled={busy} onClick={()=>perform(true)}>{busy?'Saadan…':'Kinnita ja saada arve'}</button>
     </div>
    </div>
   </dialog>}
   <div className="action-grid two" style={{alignItems:'end',gridTemplateColumns:'repeat(2,minmax(0,1fr))'}}>
     <label style={{minWidth:0}}>Saatmisviis<select style={{minWidth:0}} disabled={busy} value={method} onChange={event=>{setMethod(event.target.value);setMessage('')}}>
       <option value="email">E-post (PDF)</option><option value="einvoice">E-arve</option>
     </select></label>
     <label style={{minWidth:0}}>Registrikood<input style={{minWidth:0}} ref={codeField} inputMode="numeric" maxLength={8} placeholder={method==='email'?'Uuel kliendil':'8 numbrit'} disabled={busy||!!input.registryCode} value={code} onChange={event=>{setCode(event.target.value);setMessage('')}}/></label>
   </div>
   {method==='email'&&<label>Arve saaja e-post<input ref={emailField} type="email" autoCapitalize="none" disabled={busy} value={email} onChange={event=>{setEmail(event.target.value);setMessage('')}}/></label>}
   {(requirements?.invoice_reference||requirements?.invoice_buyer)&&<div className="stack"><small>Arvele lisatav info</small>{requirements.invoice_reference&&<p>Tellimus: {requirements.invoice_reference}</p>}{requirements.invoice_buyer&&<p>Ostja: {requirements.invoice_buyer}</p>}</div>}
   {requirements?.invoice_cc&&<p role="alert" className="alert">Arve koopia saaja: {requirements.invoice_cc}. E-arveldaja API ei toeta eraldi CC aadressi. Automaatne saatmine on peatatud, et vajalik saaja ei jääks välja.</p>}
   {message&&<p className="alert danger" role="alert">{message}</p>}
   <small className="muted">Enne saatmist avaneb arve eelvaade.</small>
   <button className="button primary wide" type="button" disabled={busy||!!requirements?.invoice_cc} onClick={()=>perform(false)}>{busy?(preview?'Saadan…':'Kontrollin…'):'Saada arve'}</button>
 </div>
}

