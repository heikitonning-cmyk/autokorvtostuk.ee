import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultCustomerPricing, customerPrice, type CustomerPricing } from './customer-pricing.ts'
import { deliverySnapshot,sheetDefaults } from './delivery-sheet.ts'
import { billingMode,withWorkRows,editableWorkRows,continuationPricing,priceTemplate, type WorkRow } from './object-workflow.ts'
const settings={hourlyRate:45,driverHourlyRate:0,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35,operatorWorkHourlyRate:15}
const base=defaultCustomerPricing(settings)
const job={id:'synthetic',planned_date:'2027-01-03',planned_time:'10:00',planned_end_time:'11:00',payer_name:'Test',address:'Synthetic'}
const fixed:CustomerPricing={...base,lift_enabled:false,agreed_total:20900}
const rows:WorkRow[]=[{id:'a',label:'Katuseparandus',quantity:1,unit:'kmpl',rate:9000,kind:'base',approved:true},{id:'b',label:'Sõel',quantity:2,unit:'tk',rate:4700,kind:'base',approved:true},{id:'c',label:'Transport ja prügi',quantity:1,unit:'kmpl',rate:2500,kind:'base',approved:true}]
const extra:WorkRow={id:'extra',label:'Lisaparandus',quantity:2,unit:'inim-tund',rate:3500,kind:'extra',approved:true}
function snapshot(p:CustomerPricing){const j={...job,customer_pricing:p};return deliverySnapshot(j,settings,{...sheetDefaults(j),signer:'Test',transport:'city',operatorWork:false})}
test('legacy no-lift agreement is payable, not hourly minimum or invented vehicle',()=>{
 assert.equal(snapshot(fixed).total,20900);assert.equal(snapshot(fixed).vehicle,'Tõstukita');assert.equal(billingMode(fixed),'fixed')
})
test('fixed structured base and approved extras flow once into signed lines',()=>{
 const p=withWorkRows(fixed,'fixed',[...rows,extra,{...extra,id:'pending',approved:false}]);assert.equal(p.agreed_total,27900)
 assert.equal(customerPrice(p,'10:00','11:00').total,27900);const s=snapshot(p);assert.equal(s.total,27900);assert.deepEqual(s.rows.map(r=>r.amount),[9000,9400,2500,7000]);assert.equal(s.rows.reduce((a,r)=>a+r.amount,0),s.total)
})
test('hourly minimum applies to normal service before extra charges',()=>{
 const p=withWorkRows(base,'hourly',[extra]);assert.equal(customerPrice(p,'10:00','11:00').total,16000);assert.equal(snapshot(p).total,16000);assert.equal(snapshot(p).rows.reduce((s,r)=>s+r.amount,0),16000)
})
test('legacy hourly estimates still recalculate actual time',()=>{
 const p={...base,agreed_total:16500};assert.equal(billingMode(p),'hourly');assert.equal(snapshot(p).total,9000)
})
test('matching manager note can be imported explicitly without changing original price',()=>{
 const r=editableWorkRows(fixed,'Katuseparandus 90 €\nSõelad 94 €\nTransport ja prügi 25 €');assert.equal(r.length,3);assert.equal(withWorkRows(fixed,'fixed',r).agreed_total,20900)
 assert.equal(editableWorkRows(fixed,'Vastuolu 35 €').length,1)
})
test('invalid, duplicate or unapproved base row fails validation',()=>{
 for(const row of [{...extra,quantity:-1},{...extra,rate:1.5},{...rows[0],approved:false},{...extra,label:''}])assert.throws(()=>withWorkRows(fixed,'fixed',[row]))
 assert.throws(()=>withWorkRows(fixed,'fixed',[...rows,{...extra,id:'a'}]));assert.throws(()=>customerPrice({...withWorkRows(fixed,'fixed',rows),agreed_total:1},'10:00','11:00'))
})
test('continuation does not copy an agreed fixed charge or approved extra',()=>{
 const p=continuationPricing(withWorkRows(fixed,'fixed',[...rows,extra]));assert.equal(p.agreed_total,0);assert.equal(p.work_rows?.length,0);assert.equal(snapshot(p).total,0)
})
test('explicit templates reset irrelevant equipment fields without affecting general settings',()=>{
 const p=priceTemplate(settings,'no_lift');assert.equal(p.lift_enabled,false);assert.equal(p.drive_minutes,0);assert.equal(p.minimum,0);assert.equal(p.billing_mode,'fixed');assert.equal(priceTemplate(settings,'lift_work').operator_work,true);assert.equal(priceTemplate(settings,'lift_rent').operator_work,false)
})

test('object states keep tentative date separate from customer confirmation and invoice',async()=>{
 const {objectStage,jobCostSummary}=await import('./object-workflow.ts')
 assert.equal(objectStage({status:'kinnitatud',planned_date:'2027-01-03',customer_pricing:fixed}), 'Esialgne aeg')
 assert.equal(objectStage({status:'kinnitatud',planned_date:'2027-01-03',customer_pricing:{...fixed,appointment_confirmed:true}}),'Aeg kinnitatud')
 assert.equal(objectStage({status:'toob',planned_date:'2027-01-03'}),'Töös')
 assert.equal(objectStage({status:'completed',planned_date:'2027-01-03'},{status:'paid'}),'Makstud')
 assert.deepEqual(jobCostSummary(20900,5200,3070),{cost:8270,remainder:12630})
 assert.equal(jobCostSummary(20900,null,3070).remainder,null)
})

test('copying a job retains agreed base but not actual extras, confirmation, crew or invoice identity',async()=>{
 const {duplicatePricing}=await import('./object-workflow.ts')
 const p=duplicatePricing({...withWorkRows(fixed,'fixed',[...rows,extra]),appointment_confirmed:true,team_ids:['worker'],invoice_reference:'old PO',invoice_buyer:'Old buyer',invoice_cc:'old@example.com',other_cost_cents:9000})
 assert.equal(p.agreed_total,20900);assert.equal(p.work_rows?.length,3);assert.equal(p.appointment_confirmed,false);assert.deepEqual(p.team_ids,[]);assert.equal(p.invoice_reference,undefined);assert.equal(p.other_cost_cents,undefined)
})

test('captured extra request becomes an unapproved row and never charges until manager confirms',async()=>{
 const {proposalRow,proposalDecision,unresolvedProposals}=await import('./object-workflow.ts')
 const request={id:'request-1',job_id:'synthetic',label:'Lisaparandus',quantity:2,unit:'inim-tund'}
 const row=proposalRow(request);assert.equal(row.id,'proposal-request-1');assert.equal(row.approved,false);assert.equal(row.rate,0)
 assert.equal(snapshot(withWorkRows(fixed,'fixed',[...rows,{...row,rate:3500}])).total,20900)
 assert.equal(proposalDecision(request,[row]),'pending');assert.equal(proposalDecision(request,[{...row,declined:true}]),'declined')
 assert.equal(unresolvedProposals([request],[{...row,approved:true,rate:3500}]).length,0)
})

test('invoice reference and buyer are captured in the immutable snapshot; requested CC is never dropped',()=>{
 const p={...fixed,invoice_reference:'SO#1234567',invoice_buyer:'Näide OÜ ostja',invoice_cc:'buyer@example.test'}
 const s=snapshot(p);assert.equal(s.pricing.invoice_reference,'SO#1234567');assert.equal(s.pricing.invoice_buyer,'Näide OÜ ostja');assert.equal(s.pricing.invoice_cc,'buyer@example.test')
})
