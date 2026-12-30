import test from 'node:test';import assert from 'node:assert/strict';
import {fromJob,invoiceInfoForJob} from './ledger.js';import {payload,signed} from './finance.js';
const f={job_id:'fixture',customer:'Test',sheet:'26010',workday:'2026-12-28',total:27900,amount_cents:27900,status:'draft',signed:true,sheet_id:'sheet',method:'email',email:'billing@example.test',invoice_reference:'SO#1234567',invoice_buyer:'Test Buyer',lift_enabled:false};
test('RIK customer-visible invoice info includes PO and purchaser; notes remain internal',()=>{
 const doc=fromJob(f);Object.assign(doc.body,{client:'1',template:'111',number:'26030'});Object.assign(doc.body.lines[0],{product:'10',vat:'0'});
 assert.equal(doc.body.invoice_info,'Töö tõstukita\nTellimus: SO#1234567\nOstja: Test Buyer');assert.equal(payload(doc).invoice_info,doc.body.invoice_info);assert.match(payload(doc).notes,/Saateleht 26010/);assert.equal(signed(f).email_addresses,'billing@example.test');
 assert.equal(invoiceInfoForJob({}),undefined)
})
test('required true CC stops the current single-address RIK route before sending',()=>{
 assert.throws(()=>signed({...f,invoice_cc:'buyer@example.test'}),/koopia/i)
})
