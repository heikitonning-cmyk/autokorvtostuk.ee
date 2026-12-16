import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {deliverySnapshot} from '../src/lib/delivery-sheet.ts'
import {dayFixture} from './day-fixture.ts'
import {defaultCustomerPricing,customerPrice} from '../src/lib/customer-pricing.ts'
test('no-charge visits, moving and deleting one appointment preserve payroll',async t=>{
 const {db,login,manager,operator,a}=await dayFixture();t.after(()=>db.close())
 await db.exec(`reset role;alter table jobs add column vehicle_id uuid,add column price_snapshot_json jsonb,
 add column estimated_hours numeric default 2,add column estimated_drive_hours numeric default 0,add column estimated_km numeric default 0,
 add column estimated_helper_hours numeric default 0,add column helper_used boolean default false,
 add column operator_does_work boolean default false,add column operator_work_surcharge numeric,
 add column operator_work_hourly_rate numeric,add column manual_adjustment numeric default 0;`)
 for(const name of ['20261116142342_object_customer_pricing.sql','20261117125250_editable_work_day_date.sql','20261118063211_minimum_covers_entire_order.sql','20261119062940_job_invoice_tracking.sql','20261119100742_invoice_payer_name.sql','20261119101331_job_payer_to_invoice.sql','20261125055533_signed_job_delivery_sheets.sql','20261125064526_delivery_sheet_numbers.sql','20261126144241_multi_day_jobs.sql','20261125114536_delete_job_with_test_sheet.sql','20261130130637_non_billable_and_move_job.sql'])
   await db.exec(readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'))

 await login(manager)
 const pricing=defaultCustomerPricing({hourlyRate:45,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35})
 const day={start_minute:570,end_minute:690,break_minutes:0,next_day:false}
 const one=randomUUID(),two=randomUUID(),three=randomUUID()
 const job=(id:string,time='10:00')=>({id,address:'Test',planned_time:time,planned_end_time:'11:00',driver_employee_id:a,customer_pricing:pricing})
 const expected=async(date:string)=>({revision:(await db.query<any>('select revision from work_days where work_date=$1',[date])).rows[0]?.revision??0,jobs:(await db.query('select id,updated_at::text updated_at from jobs where planned_date=$1 order by id',[date])).rows,entries:(await db.query('select id,updated_at::text updated_at from payroll_entries where work_date=$1 order by id',[date])).rows})
 const save=async(date:string,jobs:any[])=>db.query('select save_dated_work_day($1,$2,$2,$3,$4,$5,$6)',[randomUUID(),date,JSON.stringify(await expected(date)),JSON.stringify(day),JSON.stringify(jobs),JSON.stringify([{id:a}])])
 const version=async(id:string)=>(await db.query<any>('select updated_at::text v from jobs where id=$1',[id])).rows[0].v
 await save('2026-11-30',[job(one),{...job(two),planned_time:'12:00',planned_end_time:'12:00',customer_pricing:{...pricing,non_billable:true}}])
 const wages=(await db.query<{paid_minutes:number}>('select * from payroll_entries order by id')).rows
 assert.equal(Number((await db.query<any>('select estimated_total from jobs where id=$1',[two])).rows[0].estimated_total),0)
 assert.equal(customerPrice({...pricing,non_billable:true},'12:00','12:00').total,0)
 assert.equal(wages[0].paid_minutes,120)
 await db.query("update jobs set status='completed' where id=$1",[two])
 assert.equal((await db.query('select * from job_invoices where job_id=$1',[two])).rows.length,0)
 await assert.rejects(db.query('select activate_job_invoice($1)',[two]),/Tühisõidule/)
 await t.test('move just one job to an occupied date without altering either payroll',async()=>{
   await save('2026-12-01',[job(three)])
   const before=(await db.query('select * from payroll_entries order by id')).rows
   const v=await version(one)
   await db.query('select move_single_job($1,$2,$3)',[one,v,'2026-12-01'])
   assert.deepEqual((await db.query('select * from payroll_entries order by id')).rows,before)
   assert.equal((await db.query<any>('select count(*)::int n from jobs where planned_date=$1',['2026-11-30'])).rows[0].n,1)
   assert.equal((await db.query<any>('select count(*)::int n from jobs where planned_date=$1',['2026-12-01'])).rows[0].n,2)
   await assert.rejects(db.query('select move_single_job($1,$2,$3)',[one,v,'2026-12-02']),/muudetud/)
   await db.query('select move_single_job($1,$2,$3)',[one,await version(one),'2026-12-02'])
   assert.equal((await db.query<any>('select work_day_id from jobs where id=$1',[one])).rows[0].work_day_id,null)
 })
 await t.test('issued invoices block no-charge toggling, moving and deleting',async()=>{
   await db.query("update jobs set status='completed' where id=$1",[three])
   await db.query("update job_invoices set status='unpaid',issued_on='2026-12-01',due_on='2026-12-08' where job_id=$1",[three])
   await assert.rejects(db.query("update jobs set customer_pricing=jsonb_set(customer_pricing,'{non_billable}','true') where id=$1",[three]),/Esitatud/)
   await assert.rejects(db.query('select move_single_job($1,$2,$3)',[three,await version(three),'2026-12-03']),/Esitatud/)
   await assert.rejects(db.query('select delete_job_with_sheet($1,false)',[three]),/delete-invoice/)
 })
 await t.test('a draft and one job can be deleted while wages and other jobs remain',async()=>{
   await db.query("update jobs set status='completed' where id=$1",[one])
   const before=(await db.query('select * from payroll_entries order by id')).rows
   await db.query('select delete_job_with_sheet($1,false)',[one])
   assert.equal((await db.query('select * from jobs where id=$1',[one])).rows.length,0)
   assert.equal((await db.query('select * from jobs where id=$1',[three])).rows.length,1)
   assert.deepEqual((await db.query('select * from payroll_entries order by id')).rows,before)
 })
 await login(operator)
 await assert.rejects(db.query('select move_single_job($1,$2,$3)',[two,await version(two),'2026-12-02']),/õigus/)
 await assert.rejects(db.query('select delete_job_with_sheet($1,false)',[two]),/juhataja/)
})

test('no-charge day in a shared sheet has zero time and zero rows even with prior agreed price',()=>{
 const settings={hourlyRate:45,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35}
 const snapshot=deliverySnapshot({id:'test',customer_pricing:{...defaultCustomerPricing(settings),non_billable:true,agreed_total:16500,adjustment:500}},settings,{date:'2026-11-30',start:'',end:'',customer:'Test',signer:'Test',billingAddress:'',contact:'',email:''})
 assert.equal(snapshot.minutes,0);assert.equal(snapshot.total,0);assert.deepEqual(snapshot.rows,[])
})
