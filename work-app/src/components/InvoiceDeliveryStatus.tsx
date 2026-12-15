import { invoiceDeliveryStatus, type InvoiceDeliveryReceipt } from '@/lib/invoices'

export function InvoiceDeliveryStatus({receipt}:{receipt:InvoiceDeliveryReceipt}) {
  const status=invoiceDeliveryStatus(receipt)
  return <div className={`alert ${status.tone==='danger'?'danger':status.tone==='success'?'success':''}`} role={status.tone==='danger'?'alert':'status'}>
    <strong>{status.heading}</strong>
    <p>{status.detail}</p>
    {status.tone!=='success'&&<small>Korduskatse on peatatud, kuni e-arveldaja tulemus on kontrollitud.</small>}
  </div>
}
