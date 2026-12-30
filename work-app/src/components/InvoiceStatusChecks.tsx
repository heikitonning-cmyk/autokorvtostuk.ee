import type { InvoiceState, TrackedInvoice } from '@/lib/invoices'
import { invoiceChecks } from '@/lib/invoice-checks'

export function InvoiceStatusChecks({invoice, onChange}: {
  invoice?: TrackedInvoice
  onChange?: (status: InvoiceState) => void
}) {
  return <>{invoiceChecks(invoice).map(({label, checked, next}) =>
    <label key={label} className="check-row" style={{color: next ? undefined : 'var(--muted)'}}>
      <input type="checkbox" checked={checked} disabled={!next || !onChange}
        onChange={() => { if (next) onChange?.(next) }}/>
      {label}
    </label>
  )}</>
}
