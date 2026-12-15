import test from 'node:test'
import assert from 'node:assert/strict'
import { invoiceRecipientDefaults, invoiceRecipientForSheet, type InvoiceRecipientJob } from './invoice-recipient.ts'

const customer = {
  name: 'Tellija OÜ', email: 'general@example.test', registry_code: '12345678',
  billing_address: 'Arve tn 1', phone: '+372 5550001',
}
const booking = {
  customer_name: 'Tellija OÜ', email: 'order@example.test', registry_code: '12345678',
  billing_address: 'Arve tn 2', phone: '+372 5550002',
}
const job: InvoiceRecipientJob = { payer_name: 'Tellija OÜ', customer, website_booking_details: booking }

test('unlinked website order supplies its own payer and billing details', () => {
  assert.deepEqual(invoiceRecipientDefaults({ website_booking_details: booking }), {
    customer: 'Tellija OÜ', email: 'order@example.test', registryCode: '12345678',
    billingAddress: 'Arve tn 2', contact: '+372 5550002',
  })
})

test('the verified order email takes precedence over unchanged general customer data', () => {
  assert.deepEqual(invoiceRecipientDefaults(job), {
    customer: 'Tellija OÜ', email: 'order@example.test', registryCode: '12345678',
    billingAddress: 'Arve tn 2', contact: '+372 5550002',
  })
  assert.equal(invoiceRecipientDefaults({ ...job, contact_phone: '+372 5550099' }).contact, '+372 5550099')
})

test('new-sheet payer precedence is job payer, linked customer, then order customer', () => {
  const differentOrder = { ...booking, customer_name: 'Teine OÜ', registry_code: '87654321' }
  assert.equal(invoiceRecipientDefaults({ payer_name: 'Kolmas OÜ', customer, website_booking_details: differentOrder }).customer, 'Kolmas OÜ')
  assert.equal(invoiceRecipientDefaults({ customer, website_booking_details: differentOrder }).customer, 'Tellija OÜ')
  assert.equal(invoiceRecipientDefaults({ payer_name: ' ', customer: { name: '' }, website_booking_details: differentOrder }).customer, 'Teine OÜ')
})

test('a different payer receives no other customer billing address, email, code or phone', () => {
  assert.deepEqual(invoiceRecipientDefaults({ ...job, payer_name: 'Teine OÜ', contact_phone: '+372 5550099' }), {
    customer: 'Teine OÜ', email: '', registryCode: '', billingAddress: '', contact: '+372 5550099',
  })
})

test('name comparison tolerates case and whitespace without guessing other names', () => {
  assert.equal(invoiceRecipientDefaults({ ...job, payer_name: '  TELLIJA   oü  ' }).email, 'order@example.test')
  assert.equal(invoiceRecipientDefaults({ ...job, payer_name: 'Tellija AS' }).email, '')
  assert.equal(invoiceRecipientDefaults({ ...job, payer_name: 'OÜ Tellija' }).email, '')
})

test('conflicting valid registry codes for the same name leave billing defaults blank', () => {
  const conflicting = { ...job, website_booking_details: { ...booking, registry_code: '87654321' } }
  assert.deepEqual(invoiceRecipientDefaults(conflicting), {
    customer: 'Tellija OÜ', email: '', registryCode: '', billingAddress: '', contact: '',
  })
  assert.equal(invoiceRecipientDefaults({ ...conflicting, contact_phone: '+372 5550099' }).contact, '+372 5550099')
})

test('the signed registry code selects the matching source and vetoes a conflicting order', () => {
  const conflicting = { ...job, website_booking_details: { ...booking, registry_code: '87654321' } }
  assert.deepEqual(invoiceRecipientDefaults(conflicting, { customer: 'Tellija OÜ', registryCode: '12345678' }), {
    customer: 'Tellija OÜ', email: 'general@example.test', registryCode: '12345678',
    billingAddress: 'Arve tn 1', contact: '+372 5550001',
  })
})

test('a matching valid registry identifies name variations but a conflicting code blocks them', () => {
  assert.equal(invoiceRecipientDefaults(job, { customer: 'OÜ Tellija', registryCode: '12345678' }).email, 'order@example.test')
  assert.equal(invoiceRecipientDefaults(job, { customer: 'Tellija OÜ', registryCode: '87654321' }).email, '')
  const aliasOrder = { ...booking, customer_name: 'OÜ Tellija' }
  assert.equal(invoiceRecipientDefaults({ ...job, website_booking_details: aliasOrder }).email, 'order@example.test')
})

test('signed payer identity stays authoritative after the job payer changes', () => {
  const changed: InvoiceRecipientJob = {
    payer_name: 'Uus maksja OÜ',
    customer: { ...customer, name: 'Uus maksja OÜ', registry_code: '87654321', email: 'new@example.test' },
    website_booking_details: booking,
  }
  assert.equal(invoiceRecipientDefaults(changed, { customer: 'Tellija OÜ', registryCode: '12345678' }).email, 'order@example.test')
  assert.deepEqual(invoiceRecipientDefaults(changed, { customer: '' }), {
    customer: '', email: '', registryCode: '', billingAddress: '', contact: '',
  })
})

test('shared email domains or phone numbers do not establish payer identity', () => {
  const unrelated = { ...booking, customer_name: 'Teine OÜ', registry_code: '', phone: customer.phone }
  const result = invoiceRecipientDefaults({ customer, website_booking_details: unrelated })
  assert.equal(result.email, 'general@example.test')
  assert.equal(result.billingAddress, 'Arve tn 1')
})

test('missing or malformed sources return editable blanks and never treat invalid codes as anchors', () => {
  for (const website_booking_details of [undefined, null, '', [], { customer_name: 123, email: {} }]) {
    assert.deepEqual(invoiceRecipientDefaults({ website_booking_details }), {
      customer: '', email: '', registryCode: '', billingAddress: '', contact: '',
    })
  }
  const invalidOrder = { ...booking, registry_code: '1234567x' }
  assert.equal(invoiceRecipientDefaults({ ...job, website_booking_details: invalidOrder }).registryCode, '12345678')
  assert.equal(invoiceRecipientDefaults({ website_booking_details: invalidOrder }).registryCode, '')
})

const sheet = {
  sheet_number: '26030',
  snapshot: { input: { customer: 'Tellija OÜ', email: '', registryCode: '' } },
}

test('same-sheet manual email overrides signed email while signed registry remains authoritative', () => {
  const signed = { ...sheet, snapshot: { input: { customer: 'Tellija OÜ', email: 'signed@example.test', registryCode: '12345678' } } }
  assert.deepEqual(invoiceRecipientForSheet(job, signed, {
    recipient_sheet: '26030', recipient_email: 'manual@example.test', recipient_code: '87654321',
  }), { email: 'manual@example.test', registryCode: '12345678' })
})

test('an override for another sheet is ignored and signed email outranks current order data', () => {
  const signed = { ...sheet, snapshot: { input: { customer: 'Tellija OÜ', email: 'signed@example.test', registryCode: '' } } }
  assert.deepEqual(invoiceRecipientForSheet(job, signed, {
    recipient_sheet: '26029', recipient_email: 'wrong@example.test', recipient_code: '87654321',
  }), { email: 'signed@example.test', registryCode: '12345678' })
})

test('same-sheet manual registry anchors the email fallback for a previously blank sheet', () => {
  const conflicting = { ...job, website_booking_details: { ...booking, registry_code: '87654321' } }
  assert.deepEqual(invoiceRecipientForSheet(conflicting, sheet, {
    recipient_sheet: '26030', recipient_code: '12345678',
  }), { email: 'general@example.test', registryCode: '12345678' })
  assert.deepEqual(invoiceRecipientForSheet(conflicting, sheet, {
    recipient_sheet: '26029', recipient_code: '12345678',
  }), { email: '', registryCode: '' })
})

test('existing signed fields survive without a job and blank signed payer gets no mutable fallback', () => {
  const signed = { ...sheet, snapshot: { input: { customer: 'Tellija OÜ', email: 'signed@example.test', registryCode: '12345678' } } }
  assert.deepEqual(invoiceRecipientForSheet(undefined, signed, {}), { email: 'signed@example.test', registryCode: '12345678' })
  const emptyPayer = { ...sheet, snapshot: { input: { customer: '', email: '', registryCode: '' } } }
  assert.deepEqual(invoiceRecipientForSheet(job, emptyPayer, {}), { email: '', registryCode: '' })
})

test('resolving recipient fields leaves the signed sheet, job and overrides untouched', () => {
  const originalJob = structuredClone(job)
  const originalSheet = structuredClone(sheet)
  const invoice = { recipient_sheet: '26030', recipient_email: 'manual@example.test' }
  const originalInvoice = structuredClone(invoice)
  const resolved = invoiceRecipientForSheet(job, sheet, invoice)
  assert.equal(resolved.email, 'manual@example.test')
  assert.deepEqual(sheet, originalSheet)
  assert.deepEqual(job, originalJob)
  assert.deepEqual(invoice, originalInvoice)
})
