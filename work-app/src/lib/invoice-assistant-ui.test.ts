import test from 'node:test'
import assert from 'node:assert/strict'
import * as ui from './invoice-assistant-ui.ts'
import type { InvoiceAssistantTask, InvoiceDeliveryReceipt } from './invoices.ts'

const task:InvoiceAssistantTask={
  id:'11111111-1111-4111-8111-111111111111',job_id:'22222222-2222-4222-8222-222222222222',
  state:'queued',requested_at:'2026-12-15T17:00:00Z',updated_at:'2026-12-15T17:00:00Z',
  expires_at:'2026-12-16T17:00:00Z',notification_state:'pending',
}
const sent:InvoiceDeliveryReceipt={state:'sent',sent_at:'2026-12-15T17:05:00Z',method:'email',invoice_number:'26044'}

test('queuing an invoice task does not claim that it reached the Assistant',()=>{
  const pending=ui.invoiceAssistantStatus(task)
  assert.equal(pending.tone,'pending')
  assert.doesNotMatch(pending.heading,/edastatud|saadetud|✓/i)
  for(const notification_state of ['unknown','failed'] as const){
    const status=ui.invoiceAssistantStatus({...task,notification_state})
    assert.equal(status.tone,'danger')
    assert.doesNotMatch(status.heading,/edastatud|saadetud|✓/i)
  }
  const accepted=ui.invoiceAssistantStatus({...task,notification_state:'sent'})
  assert.equal(accepted.heading,'Ülesanne Assistendile edastatud')
  assert.equal(accepted.tone,'pending')
  assert.doesNotMatch(accepted.heading,/arve saadetud|✓/i)
})

test('finishing an Assistant task cannot substitute for an invoice delivery receipt',()=>{
  for(const state of ['running','failed','unknown','completed'] as const){
    const status=ui.invoiceAssistantStatus({...task,state,notification_state:'sent'})
    assert.notEqual(status.tone,'success',state)
    assert.doesNotMatch(status.heading,/✓|arve saadetud/i,state)
  }
  const completed={...task,state:'completed' as const,notification_state:'sent' as const}
  assert.equal(ui.invoiceAssistantStatus(completed,{...sent,sent_at:null}).tone,'danger')
  const confirmed=ui.invoiceAssistantStatus(completed,sent)
  assert.equal(confirmed.tone,'success')
  assert.match(confirmed.heading,/^✓ Arve saadetud/)
})

test('a delivery failure overrides an in-progress Assistant task and stops polling',()=>{
  const receipt={...sent,state:'unknown',sent_at:null,failure_stage:'invoice_deliver',failure_message:'Saatmise tulemus pole kinnitatud.'}
  const running={...task,state:'running' as const}
  assert.equal(ui.invoiceAssistantStatus(running,receipt).tone,'danger')
  assert.equal(ui.shouldPollInvoiceAssistant(running,receipt),false)
  assert.equal(ui.shouldPollInvoiceAssistant(running,sent),false)
})

test('only active Assistant tasks poll for a result',()=>{
  assert.equal(ui.shouldPollInvoiceAssistant(null),false)
  assert.equal(ui.shouldPollInvoiceAssistant(task),true)
  assert.equal(ui.shouldPollInvoiceAssistant({...task,state:'running'}),true)
  for(const state of ['failed','unknown','completed'] as const){
    assert.equal(ui.shouldPollInvoiceAssistant({...task,state}),false,state)
  }
})

test('only a failed task without any invoice attempt may open a fresh confirmation',()=>{
  assert.equal(ui.canPrepareInvoiceAssistant(null,null),true)
  assert.equal(ui.canPrepareInvoiceAssistant({...task,state:'failed'},null),true)
  for(const state of ['queued','running','unknown','completed'] as const){
    assert.equal(ui.canPrepareInvoiceAssistant({...task,state},null),false,state)
  }
  for(const state of ['sending','unknown','sent']){
    assert.equal(ui.canPrepareInvoiceAssistant({...task,state:'failed'},{...sent,state}),false,state)
  }
})

test('an Assistant task token is accepted only as an exact base64url fragment',()=>{
  const token='a'.repeat(41)+'-_'
  assert.equal(ui.readInvoiceAssistantToken('#'+token),token)
  for(const fragment of ['',token,'#'+token+'=','#'+token+'\n','#'+token+'x','#'+token.slice(1),'#token='+token,'#'+token+'?confirm=true','#'+token+'#x']){
    assert.equal(ui.readInvoiceAssistantToken(fragment),null,JSON.stringify(fragment))
  }
})

test('reading either a valid or invalid task fragment removes it from browser history',()=>{
  for(const hash of ['#'+'a'.repeat(43),'#invalid']){
    const calls:unknown[][]=[]
    const state={internal:'router-state'}
    const token=ui.takeInvoiceAssistantToken({hash,pathname:'/assistant/invoices/task',search:''},{state,replaceState:(...args)=>{calls.push(args)}})
    assert.deepEqual(calls,[[state,'','/assistant/invoices/task']])
    assert.equal(token,hash.length===44?hash.slice(1):null)
    assert.doesNotMatch(JSON.stringify(calls),/#/)
  }
})
