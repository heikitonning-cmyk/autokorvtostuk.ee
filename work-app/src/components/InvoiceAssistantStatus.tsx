import type { InvoiceAssistantTask, InvoiceDeliveryReceipt } from '@/lib/invoices'
import { invoiceAssistantStatus } from '@/lib/invoice-assistant-ui'
import { InvoiceDeliveryStatus } from './InvoiceDeliveryStatus'

export function InvoiceAssistantStatus({task,receipt}:{task?:InvoiceAssistantTask|null;receipt?:InvoiceDeliveryReceipt|null}) {
  if(receipt)return <InvoiceDeliveryStatus receipt={receipt}/>
  if(!task)return null
  const status=invoiceAssistantStatus(task)
  return <div className={`alert ${status.tone==='danger'?'danger':''}`} role={status.tone==='danger'?'alert':'status'}>
    <strong>{status.heading}</strong>
    <p>{status.detail}</p>
  </div>
}
