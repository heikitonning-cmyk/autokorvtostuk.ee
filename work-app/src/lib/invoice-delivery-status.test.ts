import test from 'node:test'
import assert from 'node:assert/strict'
import * as invoices from './invoices.ts'

const receipt = { state: 'unknown', sent_at: null, method: 'email', invoice_number: '26044' }
const describe = invoices.invoiceDeliveryStatus

test('the sent checkmark requires a completed delivery receipt, not just an invoice or an email task', () => {
  const sent = { ...receipt, state: 'sent', sent_at: '2026-12-15T16:30:00Z' }
  assert.equal(invoices.isInvoiceSent?.(null, '26044'), false)
  assert.equal(invoices.isInvoiceSent?.(undefined, '26044'), false)
  for (const state of ['queued', 'running', 'sending', 'unknown', 'failed', 'completed']) {
    assert.equal(invoices.isInvoiceSent?.({ ...sent, state }, '26044'), false, state)
  }
  assert.equal(invoices.isInvoiceSent?.(sent, '26044'), true)
})

test('a sent checkmark belongs to the same numbered invoice and needs a real send timestamp', () => {
  const sent = { ...receipt, state: 'sent', sent_at: '2026-12-15T16:30:00Z' }
  assert.equal(invoices.isInvoiceSent?.(sent, '26045'), false)
  assert.equal(invoices.isInvoiceSent?.(sent, null), false)
  assert.equal(invoices.isInvoiceSent?.({ ...sent, sent_at: null }), false)
  assert.equal(invoices.isInvoiceSent?.({ ...sent, sent_at: 'not-a-date' }), false)
  assert.equal(invoices.isInvoiceSent?.({ ...sent, invoice_number: '' }), false)
  assert.equal(invoices.isInvoiceSent?.({ ...sent, method: 'assistant_email' }), false)
  assert.equal(invoices.isInvoiceSent?.({ ...sent, method: 'einvoice' }, '26044'), true)
})

test('a failed client POST retains the reason and states that invoice creation never started', () => {
  const result = describe?.({ ...receipt, failure_stage: 'client_create', failure_message: 'RIK ei kinnitanud kliendi lisamist (HTTP 400).' })
  assert.equal(result?.tone, 'danger')
  assert.match(result?.heading ?? '', /kliendi lisamisel/i)
  assert.match(result?.detail ?? '', /HTTP 400/)
  assert.match(result?.detail ?? '', /Arve loomist e-arveldajas ei alustatud\./)
  assert.doesNotMatch(result?.heading ?? '', /loodud|saadetud/)
})

test('an uncertain invoice POST never claims that no invoice was created', () => {
  const result = describe?.({ ...receipt, failure_stage: 'invoice_create', failure_message: 'Ühendus aegus.' })
  assert.equal(result?.tone, 'danger')
  assert.match(result?.heading ?? '', /tulemust.*kinnitada/i)
  assert.match(result?.detail ?? '', /Ühendus aegus/)
  assert.doesNotMatch(`${result?.heading} ${result?.detail}`, /ei alustatud|arvet ei loodud/i)
})

test('delivery failure keeps the actionable reason after a persisted receipt is read again', () => {
  const persisted = JSON.parse(JSON.stringify({ ...receipt, failure_stage: 'invoice_deliver', failure_message: 'E-arveldaja ei lubanud arvet sellele e-postile saata.' }))
  const result = describe?.(persisted)
  assert.equal(result?.tone, 'danger')
  assert.match(result?.heading ?? '', /saatmise tulemust/i)
  assert.match(result?.detail ?? '', /sellele e-postile/)
})

test('old unknown attempts explicitly say that their original error was not saved', () => {
  const result = describe?.(receipt)
  assert.equal(result?.tone, 'danger')
  assert.match(result?.heading ?? '', /vajab kontrollimist/i)
  assert.match(result?.detail ?? '', /veateade ei salvestunud/i)
})

test('a sent receipt requires a timestamp and does not display stale failure details', () => {
  const result = describe?.({ ...receipt, state: 'sent', sent_at: '2026-12-15T16:30:00Z', failure_stage: 'client_create', failure_message: 'Stale failure' })
  assert.equal(result?.tone, 'success')
  assert.match(result?.heading ?? '', /^✓ Arve saadetud.*26044/)
  assert.match(result?.detail ?? '', /e-post/)
  assert.doesNotMatch(`${result?.heading} ${result?.detail}`, /Stale failure|ei alustatud/)
  assert.equal(describe?.({ ...receipt, state: 'sent' })?.tone, 'danger')
})

test('an in-progress receipt is not presented as either successful or failed', () => {
  const result = describe?.({ ...receipt, state: 'sending' })
  assert.equal(result?.tone, 'pending')
  assert.match(result?.heading ?? '', /pooleli/)
  assert.doesNotMatch(result?.detail ?? '', /veateade ei salvestunud|saadetud/i)
})
