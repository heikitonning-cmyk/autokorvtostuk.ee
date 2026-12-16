'use client'
import { startTransition,useActionState } from 'react'
import { InvoiceStatusChecks } from './InvoiceStatusChecks'
import { startInvoice,type InvoiceActionState } from '@/app/manager/invoices/actions'
export function StartInvoiceForm({jobId,completed}:{jobId:string;completed:boolean}) {
  const [state,action,pending]=useActionState(startInvoice,{} as InvoiceActionState)
  return <form action={action} className="stack">
    <input type="hidden" name="jobId" value={jobId}/>
    <input type="hidden" name="complete" value={completed?'no':'yes'}/>
    <fieldset className="payroll-fields invoice-checks" style={{rowGap:2,minWidth:0}} disabled={pending}>
      {completed?<button className="button secondary" disabled={pending}>{pending?'Avan…':'Aktiveeri selle töö arvete jälgimine'}</button>:
      <label className="check-row invoice-completion"><input type="checkbox" checked={false} disabled={pending} onChange={()=>{
        const form=new FormData();form.set('jobId',jobId);form.set('complete','yes');startTransition(()=>action(form))
      }}/>{pending?'Salvestan…':'Töö lõpetatud'}</label>}
      <InvoiceStatusChecks/>
    </fieldset>
    <small className="muted">{completed?'Aktiveeri arve jälgimine, et saaksid märkida arve esitatuks.':'Märgi esmalt „Töö lõpetatud“. See avab arve vaate. Kliendile arvet ei saadeta.'}</small>
    {state.error&&<p className="alert danger" role="alert">{state.error}</p>}
  </form>
}
