import test from 'node:test'
import assert from 'node:assert/strict'
import {deliverySnapshot,sheetDefaults,validateSheetInput} from './delivery-sheet.ts'
import {defaultCustomerPricing} from './customer-pricing.ts'
const settings={hourlyRate:45,driverHourlyRate:0,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35,operatorWorkHourlyRate:15}
const job={id:'a',planned_date:'2026-12-05',planned_time:'10:00',planned_end_time:'12:15',payer_name:'Test',customer_pricing:defaultCustomerPricing(settings)}
test('free transport charges neither city nor kilometres',()=>{
 const s=deliverySnapshot(job,settings,{...sheetDefaults(job),operatorWork:true,signer:'Test',transport:'free',km:100})
 assert.equal(s.total,13500);assert.equal(s.pricing.drive_minutes,0);assert.equal(s.pricing.km,0)
 assert.equal(s.rows.some(r=>r.label==='Objektile ja tagasisõit'),false)
})
test('unsigned is explicit and has no customer signer',()=>{
 const input={...sheetDefaults(job),withoutSignature:true,signer:''}
 const s=deliverySnapshot(job,settings,input)
 assert.equal(s.input.withoutSignature,true);assert.equal(s.input.signer,'')
 assert.throws(()=>validateSheetInput({...input,withoutSignature:false}))
 assert.throws(()=>validateSheetInput({...input,withoutSignature:'yes'}))
})
