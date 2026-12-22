'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { invoiceDate, invoiceDeliveryStatus, type InvoiceDeliveryReceipt } from '@/lib/invoices'

type Approval={intent:'repair'|'deliver';number:string;total:number;vat:number;date:string;due:string;description:string;party:string;code:string;destination:string;token:string;withoutSignature?:boolean}
const amount=(n:number)=>(n/100).toLocaleString('et-EE',{style:'currency',currency:'EUR'})

async function request(jobId:string,body:object){
  const res=await fetch('/api/jobs/'+encodeURIComponent(jobId)+'/invoice-delivery',{
    method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify(body),
  })
  const data=await res.json()
  if(!res.ok||data.error)throw new Error(data.error||'Kontrolli tulemust e-arveldajas.')
  return data
}

export function DeliveryHistoryCheck({jobId}:{jobId:string}){
  const [busy,setBusy]=useState(false),[info,setInfo]=useState('')
  async function check(){
    setBusy(true)
    try{setInfo((await request(jobId,{existing:'check'})).review)}
    catch{setInfo('Saatmisajalugu ei saanud kontrollida. Vaata e-arveldajast.')}
    finally{setBusy(false)}
  }
  return <div>{info?<small role="status">{info}</small>:<button type="button" className="text-button" disabled={busy} onClick={check}>{busy?'Kontrollin…':'Kontrolli saatmisajalugu'}</button>}</div>
}

export function InvoiceDeliveryStatus({receipt,jobId}:{receipt:InvoiceDeliveryReceipt;jobId?:string}) {
  const router=useRouter()
  const status=invoiceDeliveryStatus(receipt)
  const [busy,setBusy]=useState(false),[result,setResult]=useState('')
  const [preview,setPreview]=useState<Approval|null>(null)
  const dialog=useRef<HTMLDialogElement>(null),latch=useRef(false)
  const ready=receipt.state==='ready'
  const canResume=ready||receipt.state==='unknown'&&receipt.failure_stage==='invoice_verify'
  useEffect(()=>{if(preview)dialog.current?.showModal();else dialog.current?.close()},[preview])
  async function run(action:'review'|'preview'|'confirm'){
    if(!jobId||latch.current||action==='confirm'&&!preview)return
    latch.current=true;setBusy(true);setResult('')
    try{
      const data=await request(jobId,action==='review'?{reviewOnly:true}:action==='preview'?{existing:'preview'}:
        {existing:preview?.intent,mode:'existing',approval:preview,confirm:true})
      if(action==='preview'&&data.approval?.token&&['repair','deliver'].includes(data.approval.intent)){
        setPreview(data.approval)
      }else if(action==='review'&&typeof data.review==='string'){
        setResult(data.review)
      }else if(data.receipt){
        setPreview(null);setResult(invoiceDeliveryStatus(data.receipt).heading)
        router.refresh()
      }else throw new Error('Kontrolli arve tulemust e-arveldajas.')
    }catch(error){
      setPreview(null)
      setResult(error instanceof Error?error.message:'Kontrolli tulemust e-arveldajas.')
      if(action==='confirm')router.refresh()
    }finally{setBusy(false);latch.current=false}
  }
  const repair=preview?.intent==='repair'
  return <div className={`alert ${status.tone==='danger'?'danger':status.tone==='success'?'success':''}`}>
    <strong>{status.heading}</strong>
    <p>{status.detail}</p>
    {status.tone==='danger'&&<small>Uue arve loomine on peatatud. Kontrolli olemasolevat arvet e-arveldajas.</small>}
    {jobId&&(receipt.state==='unknown'||ready)&&<div className="stack top-gap">
      {canResume&&<button type="button" className="button primary" disabled={busy} onClick={()=>run('preview')}>{busy?'Kontrollin…':'Ava olemasoleva arve eelvaade'}</button>}
      <button type="button" className="button secondary" onClick={()=>run('review')} disabled={busy}>Kontrolli e-arveldajast</button>
      {result&&<p role="status">{result}</p>}
    </div>}
    {preview&&<dialog ref={dialog} aria-label="Olemasoleva arve eelvaade" onCancel={event=>{if(busy)event.preventDefault();else setPreview(null)}} style={{width:'min(92vw,30rem)',maxHeight:'85dvh',border:0,borderRadius:18,padding:20,margin:'auto',color:'#101c2c',fontWeight:400}}>
      <div className="stack">
        <h2>Arve {preview.number} · {amount(preview.total)}</h2>
        {preview.withoutSignature===true&&<p className="alert">Saateleht on ilma tellija allkirjata. Arve saatmise kinnitab juhataja.</p>}
        <div><strong>{preview.party}</strong> · {preview.code}<br/>{preview.destination}</div>
        <div>{preview.description}<br/>Arve kuupäev {invoiceDate(preview.date)}<br/>Tähtaeg {invoiceDate(preview.due)} · KM {amount(preview.vat)}</div>
        <div>{repair?'E-arveldaja mustandi ühikuhind on 0 €. Parandame selle summaks '+amount(preview.total)+'. Arve jääb saatmata.':'Kinnitamisel saadab e-arveldaja selle arve näidatud saajale.'}</div>
        <small>Eelvaade kehtib 3 minutit.</small>
        <div className="action-grid two">
          <button type="button" className="button secondary" disabled={busy} onClick={()=>setPreview(null)}>Tagasi</button>
          <button type="button" className="button primary" disabled={busy} onClick={()=>run('confirm')}>{busy?'Palun oota…':repair?'Paranda mustand':'Kinnita ja saada arve'}</button>
        </div>
      </div>
    </dialog>}
  </div>
}

