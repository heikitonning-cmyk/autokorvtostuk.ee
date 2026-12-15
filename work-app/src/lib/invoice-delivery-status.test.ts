import test from 'node:test'
import assert from 'node:assert/strict'
import * as invoices from './invoices.ts'

const receipt = { state: 'unknown', sent_at: null, method: 'email', invoice_number: '26044' }
const describe = invoices.invoiceDeliveryStatus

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
  assert.match(result?.heading ?? '', /26044.*saadetud/)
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
