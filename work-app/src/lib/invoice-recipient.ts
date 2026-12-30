export type InvoiceRecipientJob = {
  payer_name?: string | null
  contact_phone?: string | null
  website_booking_details?: unknown
  customer?: {
    name?: string | null
    email?: string | null
    registry_code?: string | null
    billing_address?: string | null
    phone?: string | null
  } | null
}

type Recipient = {
  customer: string
  email: string
  registryCode: string
  billingAddress: string
  contact: string
}

type Source = {
  name: string
  code: string
  email: string
  address: string
  phone: string
}

const text = (value: unknown): string => typeof value === 'string' ? value.trim() : ''
const nameKey = (value: string): string => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('et-EE')
const registryCode = (value: unknown): string => /^\d{8}$/.test(text(value)) ? text(value) : ''

function bookingDetails(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

/** Use only billing sources that identify the chosen payer; job contact phone is independent. */
export function invoiceRecipientDefaults(
  job: InvoiceRecipientJob,
  payer?: { customer: string; registryCode?: string },
): Recipient {
  const booking = bookingDetails(job.website_booking_details)
  const customer = payer !== undefined
    ? text(payer.customer)
    : text(job.payer_name) || text(job.customer?.name) || text(booking.customer_name)
  const signedCode = registryCode(payer?.registryCode)
  const empty: Recipient = {
    customer,
    email: '',
    registryCode: signedCode,
    billingAddress: '',
    contact: text(job.contact_phone),
  }
  // An empty signed payer must not inherit the mutable job/customer identity.
  if (!customer) return empty

  const sources: Source[] = [
    {
      name: text(booking.customer_name), code: registryCode(booking.registry_code),
      email: text(booking.email), address: text(booking.billing_address), phone: text(booking.phone),
    },
    {
      name: text(job.customer?.name), code: registryCode(job.customer?.registry_code),
      email: text(job.customer?.email), address: text(job.customer?.billing_address), phone: text(job.customer?.phone),
    },
  ]
  const sameName = (source: Source) => nameKey(source.name) === nameKey(customer)
  const namedCodes = new Set(sources.filter(sameName).map(source => source.code).filter(Boolean))
  // A shared name cannot resolve two legal entities. Do not mix their billing details.
  if (!signedCode && namedCodes.size > 1) return empty
  const code = signedCode || namedCodes.values().next().value || ''
  const verified = sources.filter(source => {
    if (code && source.code) return source.code === code
    return sameName(source)
  })

  return {
    customer,
    email: verified.find(source => source.email)?.email || '',
    registryCode: code,
    billingAddress: verified.find(source => source.address)?.address || '',
    contact: empty.contact || verified.find(source => source.phone)?.phone || '',
  }
}

/** Add editable sending defaults without changing the saved, signed sheet. */
export function invoiceRecipientForSheet(
  job: InvoiceRecipientJob | undefined,
  sheet: { sheet_number: string; snapshot: { input: { customer: string; email?: string; registryCode?: string } } },
  invoice: { recipient_sheet?: string | null; recipient_email?: string | null; recipient_code?: string | null },
): { email: string; registryCode: string } {
  const input = sheet.snapshot.input
  const override = invoice.recipient_sheet === sheet.sheet_number ? invoice : undefined
  const code = text(input.registryCode) || text(override?.recipient_code)
  const fallback = invoiceRecipientDefaults(job ?? {}, { customer: input.customer, registryCode: code })
  return {
    email: text(override?.recipient_email) || text(input.email) || fallback.email,
    registryCode: code || fallback.registryCode,
  }
}
