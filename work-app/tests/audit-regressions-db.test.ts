// Auditi 28.12.2026 regressioonitestid: kogu skeem repo migratsioonidest, ainult näidisandmed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as U} from 'node:crypto'
import {createDatabase} from '../testenv/database.mjs'
import {seed,settings,ids} from '../testenv/seed.mjs'
import {defaultCustomerPricing} from '../src/lib/customer-pricing.ts'
import {deliverySnapshot,sheetDefaults} from '../src/lib/delivery-sheet.ts'

test('auditi leiud jäävad parandatuks',async t=>{
 const {db}=await createDatabase();t.after(()=>db.close())
 const s=await seed(db)
 const q=async(sql:string,p:unknown[]=[])=>(await db.query<any>(sql,p)).rows
 const login=(id:string)=>db.exec(`reset role;select set_config('request.jwt.claim.sub','${id}',false);set role authenticated`)
 const P=(x={})=>({...defaultCustomerPricing(settings),...x})
 const D={start_minute:540,end_minute:780,break_minutes:0,next_day:false}
 const J=(x:any={})=>({id:U(),address:'Näidis 1',planned_time:'10:00',planned_end_time:'12:00',driver_employee_id:s.emp.driver,description:'',contact_phone:'',site_id:'',payer_name:'N',manager_note:'',customer_pricing:P(),...x})
 const ex=async(d:string)=>({revision:(await q('select revision from work_days where work_date=$1',[d]))[0]?.revision??0,jobs:await q("select id,updated_at::text updated_at from jobs where planned_date=$1 and status<>'tuhistatud'",[d]),entries:await q('select id,updated_at::text updated_at from payroll_entries where work_date=$1',[d])})
 const day=async(d:string,jobs:any[],w=[{id:s.emp.driver,override:true,...D}])=>q('select save_dated_work_day($1,$2,$2,$3,$4,$5,$6)',[U(),d,JSON.stringify(await ex(d)),JSON.stringify(D),JSON.stringify(jobs),JSON.stringify(w)])
 const sheet=(id:string,snap:any,by=ids.manager)=>q('insert into job_delivery_sheets(job_id,snapshot,signature,created_by) values($1,$2,$3,$4)',[id,JSON.stringify(snap),JSON.stringify([[[0,0],[30,30],[60,0]]]),by])
 const row=async(id:string)=>(await q('select *,updated_at::text updated_at,planned_date::text planned_date,planned_time::text planned_time,planned_end_time::text planned_end_time from jobs where id=$1',[id]))[0]
 await login(ids.manager)

 await t.test('ootel töö läheb päevale, kus juhil on juba tööpäev; palgakirje on üks',async()=>{
  const d='2031-02-03';await day(d,[J()])
  const w=J({planned_time:'14:00',planned_end_time:'15:00'})
  await q('select save_waiting_jobs($1,$2,$3,$4,null,$5)',[JSON.stringify([w]),'{"jobs":[]}','{}','[]',''])
  const v=(await row(w.id)).updated_at
  await q('select save_waiting_jobs($1,$2,$3,$4,$5,$6)',[JSON.stringify([w]),JSON.stringify({jobs:[{id:w.id,updated_at:v}]}),'{}',JSON.stringify([{id:s.emp.driver,start_minute:810,end_minute:945,break_minutes:0,next_day:false}]),d,''])
  const e=await q('select start_minute,end_minute from payroll_entries where work_date=$1',[d])
  assert.deepEqual(e,[{start_minute:540,end_minute:945}])
  assert.equal((await row(w.id)).planned_date,d)
 })
 await t.test('ootel objekti kellad ja juhi esialgne aeg salvestuvad ilma palgakirjeta',async()=>{
  const j=J({planned_time:'10:00',planned_end_time:'16:00',customer_pricing:P({lift_rate:4000,km:97,driver_travel_before_minutes:60,driver_travel_after_minutes:60})})
  const worker={id:s.emp.driver,start_minute:540,end_minute:1020,break_minutes:0,next_day:false}
  await q('select save_waiting_jobs($1,$2,$3,$4,null,$5)',[JSON.stringify([j]),'{"jobs":[]}',null,JSON.stringify([worker]),'Ootel'])
  const saved=await row(j.id)
  assert.equal(saved.planned_date,null)
  assert.equal(saved.planned_time,'10:00:00');assert.equal(saved.planned_end_time,'16:00:00')
  assert.equal(Number(saved.estimated_total),337)
  assert.deepEqual(saved.driver_time_plan,{start_minute:540,end_minute:1020,break_minutes:0,next_day:false})
  assert.equal((await q('select count(*)::int n from payroll_entries where job_id=$1',[j.id]))[0].n,0)
  const before=await q('select count(*)::int n from payroll_entries')
  await q('select save_waiting_jobs($1,$2,$3,$4,null,$5)',[JSON.stringify([{...j,planned_time:'11:00',planned_end_time:'17:00'}]),JSON.stringify({jobs:[{id:j.id,updated_at:saved.updated_at}]}),null,JSON.stringify([{...worker,start_minute:600,end_minute:1080}]),'Ootel'])
  assert.deepEqual(await q('select count(*)::int n from payroll_entries'),before)
  assert.equal((await row(j.id)).driver_time_plan.start_minute,600)
 })
 await t.test('hinna muutmine ei muuda päeva palgakirjeid',async()=>{
  const d='2031-02-04',j=J();await day(d,[j])
  const before=await q('select id,start_minute,end_minute,wage_cents,updated_at from payroll_entries where work_date=$1',[d])
  await q('select save_job_details($1,$2,$3)',[j.id,(await row(j.id)).updated_at,JSON.stringify({customer_pricing:P({adjustment:1000}),contact_phone:'555'})])
  assert.deepEqual(await q('select id,start_minute,end_minute,wage_cents,updated_at from payroll_entries where work_date=$1',[d]),before)
  assert.equal(Number((await row(j.id)).estimated_total),100)
 })
 await t.test('jätkupäev ei tee teist arvet; mustand ja tagasivõetud arve järgivad saatelehte',async()=>{
  const a=J(),c=U();await day('2031-02-05',[a])
  await q('select save_continuation_day($1,$2,$3,$4,$5,$6,$7,$8,$9)',[U(),'2031-02-06',JSON.stringify(await ex('2031-02-06')),JSON.stringify(D),JSON.stringify([J({id:c})]),JSON.stringify([{id:s.emp.driver,override:true,...D}]),a.id,c,(await row(a.id)).updated_at])
  const jobs=[await row(a.id),await row(c)]
  const days=jobs.map(j=>deliverySnapshot(j,settings,{...sheetDefaults(j),signer:'T'}))
  const total=days.reduce((n,d)=>n+d.total,0)
  await sheet(a.id,{...days[0],version:2,jobId:a.id,days,total})
  for(const j of jobs)await q('select mark_job_completed($1,now())',[j.id])
  const inv=await q('select job_id,amount_cents,version from job_invoices where job_id in($1,$2)',[a.id,c])
  assert.deepEqual(inv.map((i:any)=>[i.job_id,Number(i.amount_cents)]),[[a.id,total]])
  await q("select save_job_invoice_with_payer($1,$2,'unpaid',null,false,'X1',null,null,null,null)",[a.id,inv[0].version])
  const v=(await q('select version from job_invoices where job_id=$1',[a.id]))[0].version
  await q("select save_job_invoice_with_payer($1,$2,'draft',null,false,null,null,null,null,null)",[a.id,v])
  assert.equal(Number((await q('select amount_cents from job_invoices where job_id=$1',[a.id]))[0].amount_cents),total)
 })
 await t.test('saatelehe summa ja hind kontrollitakse andmebaasis',async()=>{
  const j=J();await day('2031-02-07',[j]);const r=await row(j.id)
  const good=deliverySnapshot(r,settings,{...sheetDefaults(r),signer:'T'})
  await assert.rejects(sheet(j.id,{...good,total:100,rows:[]}),/summa/)
  await assert.rejects(sheet(j.id,{...good,pricing:{...good.pricing,lift_rate:1}}),/hind/)
  await login(ids.worker);await assert.rejects(sheet(j.id,{version:1,jobId:j.id,total:100,input:{}},ids.worker))
  await login(ids.manager);await sheet(j.id,good)
 })
 await t.test('tööline ei saa muuta töö hinda, aega ega aadressi',async()=>{
  const id=U();await q("insert into jobs(id,address,planned_date,status,estimated_total,operator_id) values($1,'A','2031-02-10','kinnitatud',200,$2)",[id,ids.worker])
  await login(ids.worker)
  await assert.rejects(q("update jobs set estimated_total=1 where id=$1",[id]),/juhataja/)
  await assert.rejects(q("update jobs set address='B' where id=$1",[id]),/juhataja/)
  await q("update jobs set operator_note='märkus' where id=$1",[id])
  await login(ids.manager)
 })
 await t.test('üle südaöö kestvat tööpäeva saab lõpetada',async()=>{
  await db.exec('reset role')
  await q("insert into operator_clock_days(employee_id,work_date,started_at,activity) values($1,(now() at time zone 'Europe/Tallinn')::date-1,now()-interval '9 hours','manual')",[s.emp.worker])
  await login(ids.worker)
  const r=(await q("select operator_clock_v1('end') v"))[0].v
  assert.ok(r.day?.ended_at)
 })
})

test('juhi otsused: tööline ei loe teiste tööde hindu, saatelehte ei kustutata',async t=>{
 const {db}=await createDatabase();t.after(()=>db.close())
 const s=await seed(db)
 const q=async(sql:string,p:unknown[]=[])=>(await db.query<any>(sql,p)).rows
 const login=(id:string)=>db.exec(`reset role;select set_config('request.jwt.claim.sub','${id}',false);set role authenticated`)
 await login(ids.worker)
 const own=(await q('select id from jobs')).map((r:any)=>r.id).sort()
 assert.deepEqual(own,[ids.job(4),ids.job(6)].sort(),'otse ainult oma meeskonna tööd')
 const plan=await q('select * from worker_plan()')
 assert.ok(plan.length>=6,'tööplaanis on kõik tööd')
 for(const j of plan){
  assert.deepEqual(Object.keys(j.customer_pricing).sort(),['lift_enabled','team_ids'],'hinda ega kulusid tööplaanis ei ole')
  if(!j.is_mine){assert.equal(j.contact_phone,null);assert.equal(j.customer,null)}
 }
 assert.equal((await q('select count(*)::int n from job_delivery_sheets'))[0].n,0,'teiste tööde saatelehti ei näe')
 await login(ids.manager)
 await assert.rejects(q('select delete_job_with_sheet($1,true)',[ids.job(7)]),/delete-sheet/)
 assert.equal((await q('select count(*)::int n from job_delivery_sheets'))[0].n,1)
})
