import { invoiceBadge,type TrackedInvoice } from '@/lib/invoices'
export function InvoiceBadge({invoice,today}:{invoice:Pick<TrackedInvoice,'status'|'due_on'|'receipt'> & {invoice_number?:string|null};today:string}) {
  const badge=invoiceBadge(invoice,today)
  return <><span className={`invoice-badge invoice-${badge.tone}`}>{badge.label}</span>{invoice.receipt?.state==='sent'&&invoice.receipt.sent_at&&invoice.receipt.invoice_number===invoice.invoice_number?<span className="invoice-badge" style={{background:'#d9f6e5',color:'#105534'}}>✓ Arve saadetud · {invoice.receipt.method==='email'?'e-post':'e-arve'}</span>:invoice.receipt?<span className="invoice-badge">Kontrolli saatmist</span>:null}</>
}
