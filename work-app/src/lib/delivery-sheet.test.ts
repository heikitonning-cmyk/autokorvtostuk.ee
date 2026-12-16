import test from 'node:test'
import assert from 'node:assert/strict'
import { deliverySnapshot, sheetDefaults, validateSheetInput, validateSignature, type SheetInput } from './delivery-sheet.ts'
import { defaultCustomerPricing } from './customer-pricing.ts'
const settings={hourlyRate:45,driverHourlyRate:0,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35,operatorWorkHourlyRate:15}
const job={id:'test-job',planned_date:'2026-11-25',planned_time:'10:00',planned_end_time:'11:00',address:'Test 1',payer_name:'Tellija OÜ',customer_pricing:defaultCustomerPricing(settings)}
const input:SheetInput={...sheetDefaults(job),signer:'Test',transport:'km',km:28,operatorWork:true}
test('45 + 15 + 28 is topped up only to 90, never 105',()=>{
  const s=deliverySnapshot(job,settings,input)
  assert.equal(s.total,9000);assert.equal(s.rows.find(r=>r.label==='Miinimumtasu täitmine')?.amount,200)
  assert.equal(s.rows.reduce((n,r)=>n+r.amount,0),s.total)
})
test('city round trip is one package, excludes any old distance',()=>{
  const s=deliverySnapshot(job,settings,{...input,transport:'city',end:'14:00'})
  assert.equal(s.total,28500);assert.equal(s.pricing.km,0);assert.equal(s.rows[0].quantity,1);assert.equal(s.rows[0].amount,4500)
})
test('actual duration replaces saved billing minute overrides without mutating job or payroll',()=>{
  const original=JSON.stringify(job)
  const s=deliverySnapshot({...job,customer_pricing:{...job.customer_pricing,billed_minutes:120,operator_minutes:120}},settings,{...input,end:'12:00'})
  assert.equal(s.minutes,120);assert.equal(s.total,14800);assert.equal(JSON.stringify(job),original)
})
test('overnight duration is explicit and invalid times are rejected',()=>{
  assert.equal(deliverySnapshot(job,settings,{...input,start:'23:30',end:'01:00',nextDay:true}).minutes,90)
  assert.throws(()=>deliverySnapshot(job,settings,{...input,start:'12:00',end:'11:00'}))
  assert.throws(()=>deliverySnapshot(job,settings,{...input,start:'10:00',end:'14:00',nextDay:true}))
})
test('planned fixed price is ignored; custom service rates and rows remain accurate',()=>{
  const s=deliverySnapshot({...job,customer_pricing:{...job.customer_pricing,lift_rate:5000,agreed_total:15000}},settings,input)
  assert.equal(s.total,9300);assert.equal(s.rows.reduce((n,r)=>n+r.amount,0),9300)
  assert.equal(s.rows.find(r=>r.label==='Tõstukitööd')?.rate,5000)
})
test('missing customer, invalid dates and distance cannot be signed',()=>{
  for(const patch of [{customer:''},{signer:''},{date:'2026-02-30'},{km:-1},{km:0},{km:NaN},{start:'24:00'}]) assert.throws(()=>validateSheetInput({...input,...patch}))
})
test('signature rejects blank, nonnumeric, oversized and out-of-bounds strokes',()=>{
  for(const value of [[],[[[1,1]]],[[[0,0],[700,100],[1,1]]],[[[0,0],['x',1],[20,20]]],Array(101).fill([[0,0],[20,20]])]) assert.throws(()=>validateSignature(value))
  assert.deepEqual(validateSignature([[[0,0],[10,10],[20,5]]]),[[[0,0],[10,10],[20,5]]])
})

test('26008 regression: 2h15 at 45+15 plus transport is 180, not planned 165',()=>{
 const s=deliverySnapshot({...job,customer_pricing:{...job.customer_pricing,agreed_total:16500,billed_minutes:120}},settings,{...input,transport:'city',end:'12:15'})
 assert.equal(s.total,18000);assert.equal(s.pricing.agreed_total,null)
 assert.equal(s.rows.reduce((n,r)=>n+r.amount,0),18000)
 assert.equal(s.rows.some(r=>r.label.includes('lõpphinna korrigeerimine')),false)
})

test('delivery channel and registry code are frozen in the signed data',()=>{
 const v={...input,deliveryMethod:'einvoice',registryCode:'12345678',email:''}
 const s=deliverySnapshot(job,settings,v)
 assert.equal(s.input.registryCode,'12345678')
 assert.equal(s.input.deliveryMethod,'einvoice')
 assert.throws(()=>validateSheetInput({...v,registryCode:''}))
 assert.throws(()=>validateSheetInput({...v,registryCode:'1234567x'}))
 assert.throws(()=>validateSheetInput({...v,deliveryMethod:'email'}))
 assert.throws(()=>validateSheetInput({...v,deliveryMethod:'email',email:'bad@x.ee,b@c.ee'}))
 assert.throws(()=>validateSheetInput({...v,deliveryMethod:'sms'}))
 assert.equal(validateSheetInput({...v,deliveryMethod:'email',email:'test@example.com',registryCode:''}).email,'test@example.com')
 assert.equal(validateSheetInput({...input,deliveryMethod:undefined}).deliveryMethod,'later')
})

test('stored order fills the delivery sheet and driver corrections reach the signed snapshot',()=>{
 const orderJob={...job,website_booking_details:{customer_name:'Tellija OÜ',email:'order@example.ee',registry_code:'12345678',billing_address:'Tellija 1',phone:'55512345'}}
 const original=JSON.stringify(orderJob)
 const defaults=sheetDefaults(orderJob)
 assert.equal(defaults.email,'order@example.ee')
 assert.equal(defaults.registryCode,'12345678')
 assert.equal(defaults.billingAddress,'Tellija 1')
 const corrected={...defaults,signer:'Tellija esindaja',deliveryMethod:'email' as const,email:'invoices@example.ee'}
 const sheet=deliverySnapshot(orderJob,settings,corrected)
 assert.equal(sheet.input.email,'invoices@example.ee')
 assert.equal(sheet.input.registryCode,'12345678')
 assert.equal(sheet.input.deliveryMethod,'email')
 assert.equal(JSON.stringify(orderJob),original)
})

test('different payer does not inherit the linked customer billing address',()=>{
 const defaults=sheetDefaults({...job,payer_name:'Teine maksja OÜ',customer:{name:'Tellija OÜ',email:'wrong@example.ee',registry_code:'12345678',billing_address:'Vale aadress 1'}})
 assert.equal(defaults.email,'')
 assert.equal(defaults.registryCode,'')
 assert.equal(defaults.billingAddress,'')
})

