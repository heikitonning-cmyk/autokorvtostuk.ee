import { invoiceBadge,isInvoiceSent,type TrackedInvoice } from '@/lib/invoices'
export function InvoiceBadge({invoice,today}:{invoice:Pick<TrackedInvoice,'status'|'due_on'> & Partial<TrackedInvoice>;today:string}) {
  const badge=invoiceBadge(invoice,today)
  const receipt=invoice.receipt
  const sent=isInvoiceSent(receipt,invoice.invoice_number??null)
  return <><span className={`invoice-badge invoice-${badge.tone}`}>{badge.label}</span>{sent?<span className="invoice-badge" style={{background:'#d9f6e5',color:'#105534'}} title={`Arve ${receipt.invoice_number} · ${new Date(receipt.sent_at).toLocaleString('et-EE',{timeZone:'Europe/Tallinn'})}`}>✓ Arve saadetud · {receipt.method==='email'?'e-post':'e-arve'}</span>:receipt?<span className="invoice-badge">{receipt.state==='ready'?'Mustand e-arveldajas':receipt.state==='repairing'?'Mustand parandamisel':receipt.state==='sending'?'Arve saatmisel':'Kontrolli saatmist'}</span>:null}</>
}

