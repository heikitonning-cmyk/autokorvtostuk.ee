import test from 'node:test'
import assert from 'node:assert/strict'
import {customerPrice,defaultCustomerPricing} from './customer-pricing.ts'
import {planningPrice,estimateDuration,unitHourlyRate,objectPriceView} from './object-card.ts'
import {deliverySnapshot,sheetDefaults} from './delivery-sheet.ts'
const settings={hourlyRate:45,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35}
const p={...defaultCustomerPricing(settings),lift_rate:4000,km:97}
const description='Tõstukirent koos operaatoriga. Eeldatav tööaeg 6 tundi.'
test('waiting Horizon shows 337 euro planning estimate and retains 40/hour + 97 travel',()=>{
 const plan=planningPrice(p,'','',description)
 assert.equal(plan.estimateMinutes,360);assert.equal(plan.estimated,true);assert.equal(plan.price.total,33700)
 assert.equal(plan.price.lift,24000);assert.equal(plan.price.distance,9700);assert.equal(unitHourlyRate(p),4000)
 assert.equal(customerPrice(p,'','').total,null)
 const view=objectPriceView({customer_pricing:p,description})
 assert.equal(view.title,'Eeldatav hind');assert.equal(view.total,33700);assert.equal(view.estimateMinutes,360)
 assert.equal(view.rows.reduce((s,r)=>s+r.amount,0),33700)
})
test('actual planned time prevails; estimates never change signed sheet amounts',()=>{
 const price={...p,estimate_minutes:360}
 const plan=planningPrice(price,'10:00','13:00',description)
 assert.equal(plan.price.total,21700);assert.equal(plan.estimated,false)
 const job={id:'synthetic',customer_pricing:price,planned_date:'2027-01-03',planned_time:'10:00',planned_end_time:'13:00',address:'Fixture',payer_name:'Test'}
 const signed=deliverySnapshot(job,settings,{...sheetDefaults(job),signer:'Test',transport:'km',km:97})
 assert.equal(signed.total,21700)
})
test('only explicit estimate wording is parsed; unknown duration still shows the hourly rate and known transport',()=>{
 for(const vague of ['Töö 6 tundi','Töö on 6 tundi või 7 tundi','Eeldatav tööaeg 6–8 tundi.'])assert.equal(estimateDuration(p,vague),null)
 const plan=planningPrice(p,'','','Aeg määramata')
 assert.equal(plan.price.total,null);assert.equal(unitHourlyRate(p),4000);assert.equal(plan.price.distance,9700)
 const view=objectPriceView({customer_pricing:p,description:'Aeg määramata'})
 assert.equal(view.unitHourlyRate,4000);assert.equal(view.total,null)
 assert.equal(estimateDuration({...p,estimate_minutes:null},description),null)
 assert.equal(estimateDuration({...p,estimate_minutes:180},description),180)
})
test('fixed agreements do not consume estimate, invalid estimate is rejected',()=>{
 const fixed={...p,lift_enabled:false,agreed_total:20900,estimate_minutes:360}
 assert.equal(planningPrice(fixed,'','',description).price.total,20900)
 assert.equal(planningPrice(fixed,'','',description).estimated,false)
 assert.throws(()=>customerPrice({...p,estimate_minutes:0},'',''))
})
