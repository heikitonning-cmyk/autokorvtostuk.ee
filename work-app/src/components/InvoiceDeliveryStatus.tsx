'use client'
import { useState } from 'react'
import { invoiceDeliveryStatus, type InvoiceDeliveryReceipt } from '@/lib/invoices'

export function InvoiceDeliveryStatus({receipt,jobId}:{receipt:InvoiceDeliveryReceipt;jobId?:string}) {
  const status=invoiceDeliveryStatus(receipt)
  const [busy,setBusy]=useState(false)
  const [result,setResult]=useState('')
  async function review(){
    if(!jobId||busy)return
    setBusy(true);setResult('')
    try{
      const response=await fetch('/api/jobs/'+encodeURIComponent(jobId)+'/invoice-delivery',{
        method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({reviewOnly:true}),
      })
      const data=await response.json()
      setResult(response.ok&&typeof data.review==='string'?data.review:data.error||'Kontrolli arvet e-arveldajas.')
    }catch{setResult('Kontroll jäi pooleli. Proovi uuesti.')}
    finally{setBusy(false)}
  }
  return <div className={`alert ${status.tone==='danger'?'danger':status.tone==='success'?'success':''}`} role={status.tone==='danger'?'alert':'status'}>
    <strong>{status.heading}</strong>
    <p>{status.detail}</p>
    {status.tone==='danger'&&<small>Korduskatse on peatatud, kuni e-arveldaja tulemus on kontrollitud.</small>}
    {jobId&&receipt.state==='unknown'&&<div className="stack top-gap">
      <button type="button" className="button secondary" onClick={review} disabled={busy}>{busy?'Kontrollin…':'Kontrolli e-arveldajast'}</button>
      {result&&<p role="status">{result}</p>}
    </div>}
  </div>
}
