import type { InvoiceState, TrackedInvoice } from './invoices.ts'

type InvoiceCheck = {
  label: string
  checked: boolean
  next: InvoiceState | null
}

// Keep the two manual actions visible throughout a billable job.
// A check records an invoice state only. It never requests delivery.
export function invoiceChecks(invoice?: Pick<TrackedInvoice, 'status' | 'receipt'>): InvoiceCheck[] {
  const status = invoice?.status
  const receipt = invoice?.receipt
  const issued = status === 'unpaid' || status === 'paid'
  const paid = status === 'paid'
  const unsettled = !!receipt && receipt.state !== 'sent'
  return [
    { label: 'Arve esitatud', checked: issued,
      next: !status || paid || receipt ? null : issued ? 'draft' : 'unpaid' },
    { label: 'Arve makstud', checked: paid,
      next: !issued || unsettled ? null : paid ? 'unpaid' : 'paid' },
  ]
}
