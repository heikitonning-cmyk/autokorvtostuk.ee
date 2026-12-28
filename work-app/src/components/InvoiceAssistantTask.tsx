'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isInvoiceSent, invoiceDate, type InvoiceAssistantPreview, type InvoiceAssistantTask as Task, type InvoiceDeliveryReceipt } from '@/lib/invoices'
import { shouldPollInvoiceAssistant, takeInvoiceAssistantToken } from '@/lib/invoice-assistant-ui'
import { euros } from '@/lib/payroll'
import { InvoiceAssistantStatus } from './InvoiceAssistantStatus'

type Result={task:Task;preview:InvoiceAssistantPreview|null;receipt:InvoiceDeliveryReceipt|null}

export function InvoiceAssistantTask({taskId}:{taskId:string}) {
  const [result,setResult]=useState<Result|null>(null)
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false)
  const [message,setMessage]=useState(''),[viewReady,setViewReady]=useState(false)
  const [attempted,setAttempted]=useState(false)
  const token=useRef<string|null>(null),mounted=useRef(false),executing=useRef(false),generation=useRef(0)
  const viewRequest=useRef<AbortController|null>(null),executeRequest=useRef<AbortController|null>(null)

  const request=useCallback(async(op:'view'|'execute')=>{
    if(!mounted.current||!token.current)return
    if(op==='view'&&(viewRequest.current||executing.current))return
    if(op==='execute'){
      if(executing.current)return
      executing.current=true;generation.current++;setBusy(true);setAttempted(true)
      viewRequest.current?.abort();viewRequest.current=null
    }
    const controller=new AbortController(),version=generation.current
    if(op==='view')viewRequest.current=controller
    else executeRequest.current=controller
    setMessage('')
    try{
      const response=await fetch('/api/invoice-assistant',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal,
        body:JSON.stringify({op,task_id:taskId,token:token.current,...(op==='execute'?{confirm:true}:{})}),
      })
      const data=await response.json()
      if(!mounted.current||controller.signal.aborted||version!==generation.current)return
      if(data.task?.id===taskId){
        setResult(old=>({task:data.task,preview:data.preview??old?.preview??null,receipt:isInvoiceSent(old?.receipt)?old?.receipt??null:data.receipt??null}))
      }
      if(!response.ok||data.error||data.task?.id!==taskId)throw new Error(typeof data.error==='string'?data.error.slice(0,500):'Ülesande olekut ei õnnestunud kontrollida.')
      setViewReady(true)
    }catch(error){
      if(mounted.current&&!controller.signal.aborted&&version===generation.current){
        setViewReady(false)
        setMessage(error instanceof Error?error.message:'Ühendus katkes. Kontrolli ülesande tulemust.')
      }
    }finally{
      if(viewRequest.current===controller)viewRequest.current=null
      if(executeRequest.current===controller){executeRequest.current=null;executing.current=false}
      if(mounted.current&&!controller.signal.aborted&&version===generation.current){setLoading(false);setBusy(false)}
    }
  },[taskId])

  useEffect(()=>{
    mounted.current=true
    // The capability is used only in POST bodies and retained only in this page's memory.
    // A strict-mode remount must reuse that memory after the first effect removed the hash.
    if(window.location.hash)token.current=takeInvoiceAssistantToken(window.location,window.history)
    if(!token.current){
      setMessage('Ülesande link on puudulik. Ava Assistendile saadetud algne link.')
      setLoading(false)
    }else void request('view')
    return ()=>{
      mounted.current=false;generation.current++
      const viewing=viewRequest.current,execution=executeRequest.current
      viewRequest.current=null;executeRequest.current=null
      viewing?.abort();execution?.abort()
      executing.current=false
    }
  },[taskId,request])

  useEffect(()=>{
    if(!shouldPollInvoiceAssistant(result?.task,result?.receipt))return
    const refresh=()=>{if(!document.hidden)void request('view')}
    const timer=window.setInterval(refresh,8000)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
  },[result?.task.id,result?.task.state,result?.receipt?.state,request])

  const preview=result?.preview
  const canExecute=viewReady&&result?.task.state==='queued'&&!result.receipt&&!!preview&&!attempted
  return <section className="detail-card stack" style={{overflowWrap:'anywhere'}}>
    {loading&&<p role="status">Kontrollin kinnitatud arveülesannet…</p>}
    {preview&&<>
      <div className="day-team-heading"><h2>{preview.site||'Kinnitatud arve'}</h2><strong>{euros(preview.amount_cents)}</strong></div>
      <p className="muted">Juhataja on alltoodud arve loomise ja saatmise kinnitanud.</p>
      <dl>
        <div><dt>Arve saaja</dt><dd>{preview.party}</dd></div>
        {preview.code&&<div><dt>Registrikood</dt><dd>{preview.code}</dd></div>}
        <div><dt>Saateleht</dt><dd>{preview.sheet_number}</dd></div>
        <div><dt>Arverida</dt><dd>{preview.description}</dd></div>{preview.invoice_info&&<div><dt>Arve lisainfo</dt><dd style={{whiteSpace:'pre-line'}}>{preview.invoice_info}</dd></div>}
        <div><dt>Arve kuupäev</dt><dd>{invoiceDate(preview.date)}</dd></div>
        <div><dt>Maksetähtaeg</dt><dd>{invoiceDate(preview.due)}</dd></div>
        <div><dt>Saatmisviis</dt><dd>{preview.method==='email'?'E-post (PDF)':'E-arve'}</dd></div>
        <div><dt>Saadetakse</dt><dd>{preview.destination}</dd></div>
      </dl>
    </>}
    {result&&<InvoiceAssistantStatus task={result.task} receipt={result.receipt}/>}
    {message&&<p className="alert danger" role="alert">{message}</p>}
    {canExecute&&<button type="button" className="button primary wide" disabled={busy||loading} onClick={()=>{if(canExecute)void request('execute')}}>Täida kinnitatud arveülesanne</button>}
    {busy&&<p role="status">Täidan arveülesannet…</p>}
    {!busy&&!loading&&token.current&&(message||attempted&&!isInvoiceSent(result?.receipt))&&<button type="button" className="button secondary" onClick={()=>void request('view')}>Kontrolli tulemust</button>}
  </section>
}
