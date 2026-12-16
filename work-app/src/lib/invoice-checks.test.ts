import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { invoiceChecks } from './invoice-checks.ts'
import type { InvoiceState } from './invoices.ts'

test('both invoice checkboxes are visible before job completion and at every later stage', () => {
  for (const status of [undefined, 'draft', 'unpaid', 'paid'] as const) {
    const controls = invoiceChecks(status ? {status} : undefined)
    assert.deepEqual(controls.map(c => c.label), ['Arve esitatud', 'Arve makstud'])
  }
  assert.deepEqual(invoiceChecks().map(c => [c.checked,c.next]), [[false,null],[false,null]])
})

test('manual recording follows completion, issue and payment, in order', () => {
  const values = (status: InvoiceState) => invoiceChecks({status}).map(c => [c.checked,c.next])
  assert.deepEqual(values('draft'), [[false,'unpaid'],[false,null]])
  assert.deepEqual(values('unpaid'), [[true,'draft'],[false,'paid']])
  assert.deepEqual(values('paid'), [[true,null],[true,'unpaid']])
})

test('a sent invoice can still be marked paid, but delivery cannot be undone by unchecking issue', () => {
  const receipt = {state:'sent',sent_at:'2026-01-01T10:00:00Z',method:'email',invoice_number:'TEST'}
  assert.deepEqual(invoiceChecks({status:'unpaid',receipt}).map(c => c.next), [null,'paid'])
  assert.deepEqual(invoiceChecks({status:'paid',receipt}).map(c => c.next), [null,'unpaid'])
  for (const state of ['sending','unknown','repairing','ready']) {
    assert.ok(invoiceChecks({status:'draft',receipt:{...receipt,state,sent_at:null}}).every(c => c.next === null))
  }
})

test('job completion and manual status controls stay outside collapsed details', () => {
  for (const [file,control] of [
    ['app/manager/jobs/[id]/page.tsx','StartInvoiceForm'],
    ['components/StartInvoiceForm.tsx','InvoiceStatusChecks'],
    ['components/InvoicePanel.tsx','InvoiceForm'],
    ['components/InvoiceForm.tsx','InvoiceStatusChecks']
  ]) {
    const source=readFileSync(new URL('../'+file,import.meta.url),'utf8')
    const visible=source.replace(/<details\b[\s\S]*?<\/details>/g,'')
    assert.ok(visible.includes('<'+control),file+' hides '+control)
  }
})
