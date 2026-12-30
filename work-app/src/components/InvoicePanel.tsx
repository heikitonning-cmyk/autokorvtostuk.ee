import type { SavedSheet } from '@/lib/delivery-sheet'
import type { TrackedInvoice } from '@/lib/invoices'
import { invoiceRecipientForSheet, type InvoiceRecipientJob } from '@/lib/invoice-recipient'
import { euros,tallinnDate } from '@/lib/payroll'
import { InvoiceBadge } from './InvoiceBadge'
import { InvoiceForm } from './InvoiceForm'
import { InvoiceDelivery } from './InvoiceDelivery'
import { InvoiceDeliveryStatus, DeliveryHistoryCheck } from './InvoiceDeliveryStatus'

export function InvoicePanel({invoice,sheet,payer,job}:{invoice:TrackedInvoice;sheet?:Pick<SavedSheet,'sheet_number'|'snapshot'>|null;payer?:string;job?:InvoiceRecipientJob}) {
  const today=tallinnDate()
  const draft=invoice.status==='draft'
  const input=sheet?.snapshot.input
  // Fill missing send fields against the saved payer without changing the saved sheet.
  const recipient=sheet?invoiceRecipientForSheet(job,sheet,invoice):null
  const sendable=draft&&!invoice.rik&&!invoice.receipt&&input
  const missingSheet=draft&&!invoice.rik&&!invoice.receipt&&!input
  const total=draft&&sheet?sheet.snapshot.total:invoice.amount_cents
  return <section id="job-invoice" className="detail-card stack" style={{overflowWrap:'anywhere',scrollMarginTop:'6rem'}}>
    <div className="day-team-heading">
      <h2>Arve {invoice.invoice_number}</h2>
      {total!=null&&<strong>{euros(total)}</strong>}
    </div>
    <div>
      <strong>{(sendable?input.customer:invoice.payer_name)||input?.customer||payer}</strong>
      {sheet&&<div className="muted">Saateleht nr {sheet.sheet_number}</div>}
    </div>
    {invoice.receipt&&invoice.receipt.state!=='sent'&&invoice.receipt.state!=='sending'?<InvoiceDeliveryStatus key={invoice.job_id+invoice.receipt.state} receipt={invoice.receipt} jobId={draft?invoice.job_id:undefined}/>
      :(sendable||invoice.receipt?.state==='sending')&&sheet&&input?<InvoiceDelivery key={`${invoice.job_id}:${invoice.version}`} jobId={invoice.job_id} manager input={{...input,email:recipient?.email||'',registryCode:input.registryCode}} initialCode={recipient?.registryCode} initialReceipt={invoice.receipt} total={sheet.snapshot.total} requirements={sheet.snapshot.pricing}/>
      :missingSheet?<div className="stack">
        <InvoiceBadge invoice={invoice} today={today}/>
        <p className="muted" id={`invoice-send-reason-${invoice.job_id}`}>Arve saatmiseks koosta esmalt saateleht.</p>
        <button type="button" className="button primary wide" disabled aria-describedby={`invoice-send-reason-${invoice.job_id}`}>Saada arve</button>
      </div>:<InvoiceBadge invoice={invoice} today={today}/>}
    {invoice.receipt?.state==='sent'&&<DeliveryHistoryCheck jobId={invoice.job_id}/>}
    <InvoiceForm key={invoice.version} invoice={invoice} today={today} defaultPayer={input?.customer||payer||''}/>
  </section>
}


