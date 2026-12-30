import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultCustomerPricing} from './customer-pricing.ts'
import {withWorkRows} from './object-workflow.ts'
import {objectPriceView,editSection,editSectionVisibility,knownCostBalance} from './object-card.ts'

const p={...defaultCustomerPricing({hourlyRate:45,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35}),lift_enabled:false,agreed_total:20900}
const job={customer_pricing:p,planned_time:'10:00',planned_end_time:'11:00',manager_notes:{content:'Katuseparandus 90 €\nSõelad 94 €\nTransport ja prügi 25 €'}}
test('Kalamaja agreement shows exactly its three breakdown rows and a single total',()=>{
 const view=objectPriceView(job)
 assert.equal(view.title,'Kokkuleppehind');assert.equal(view.total,20900)
 assert.deepEqual(view.rows.map(r=>r.amount),[9000,9400,2500])
 assert.equal(view.rows.reduce((sum,r)=>sum+r.amount,0),view.total)
 assert.equal(view.pending.length,0)
})
test('unapproved extras are identified separately and excluded from the displayed total',()=>{
 const pricing=withWorkRows(p,'fixed',[{id:'one',label:'Töö',quantity:1,unit:'tk',rate:20900,kind:'base',approved:true},{id:'two',label:'Lisatöö',quantity:2,unit:'inim-tund',rate:3500,kind:'extra',approved:false}])
 const view=objectPriceView({...job,customer_pricing:pricing})
 assert.equal(view.total,20900);assert.equal(view.rows.length,1);assert.equal(view.pending.length,1)
})
test('issued invoice is authoritative; separate signed amount appears only when different',()=>{
 const actual={date:'2027-01-03',start:'10:00',end:'11:00',nextDay:false,minutes:60,totalCents:20900,rows:[{label:'Töö',amount:20900}]}
 assert.equal(objectPriceView({...job,actual_work_time:actual},{status:'issued',amount_cents:20900}).secondaryTotal,null)
 const v=objectPriceView({...job,actual_work_time:actual},{status:'issued',amount_cents:27900})
 assert.equal(v.total,27900);assert.equal(v.secondaryTotal,20900);assert.equal(v.title,'Esitatud arve')
})
test('clicking card opens exactly corresponding edit section; unknown query is not an edit',()=>{
 assert.equal(editSection('1'),'all');assert.equal(editSection('typo'),null)
 assert.deepEqual(editSectionVisibility(editSection('pricing')),{work:false,pricing:true,contact:false})
 assert.deepEqual(editSectionVisibility(editSection('contact')),{work:false,pricing:false,contact:true})
 assert.deepEqual(editSectionVisibility(editSection('work')),{work:true,pricing:false,contact:false})
 assert.deepEqual(editSectionVisibility(editSection('1')),{work:true,pricing:true,contact:true})
})
test('known balance is not claimed to be final remainder when material costs unknown',()=>{
 assert.deepEqual(knownCostBalance(20900,5200,undefined),{amount:15700,partial:true})
 assert.deepEqual(knownCostBalance(20900,5200,3070),{amount:12630,partial:false})
 assert.deepEqual(knownCostBalance(20900,null,3070),{amount:null,partial:true})
})
test('job-specific contact email overrides customer default only for photo contact',async()=>{
 const {photoContactEmail}=await import('./object-card.ts')
 assert.deepEqual(photoContactEmail({customer_pricing:{...p,contact_email:'new@example.test'},website_booking_details:{email:'order@example.test'},customer:{email:'card@example.test'}}),{recipient:'new@example.test',source:'objekti e-post'})
 assert.deepEqual(photoContactEmail({website_booking_details:{email:'order@example.test'},customer:{email:'card@example.test'}}),{recipient:'order@example.test',source:'tellimuse e-post'})
 assert.deepEqual(photoContactEmail({customer:{email:'bad'}}),{recipient:'',source:''})
})
