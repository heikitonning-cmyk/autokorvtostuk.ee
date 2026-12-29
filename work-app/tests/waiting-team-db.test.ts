import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID as uuid} from 'node:crypto'
import {createDatabase} from '../testenv/database.mjs'
import {seed,settings} from '../testenv/seed.mjs'
import {defaultCustomerPricing} from '../src/lib/customer-pricing.ts'

test('waiting team times persist without payroll; scheduling posts each helper once',async t=>{
 const {db}=await createDatabase();t.after(()=>db.close())
 const {emp}=await seed(db)
 const q=async(sql:string,p:unknown[]=[])=>(await db.query<any>(sql,p)).rows
 const job={id:uuid(),address:'Meeskonna näidis',planned_time:'10:00',planned_end_time:'16:00',driver_employee_id:emp.driver,description:'',contact_phone:'',site_id:'',payer_name:'N',manager_note:'',customer_pricing:{...defaultCustomerPricing(settings),team_ids:[emp.worker]}}
 const w=(id:string,start_minute:number,end_minute:number)=>({id,start_minute,end_minute,break_minutes:0,next_day:false,override:true})
 const driver=w(emp.driver,540,1020),helper=w(emp.worker,600,960)
 const row=async()=>(await q('select *,updated_at::text version from jobs where id=$1',[job.id]))[0]
 const save=async(j:any,workers:any[],date:string|null=null)=>{const saved=await row();return q('select save_waiting_jobs($1,$2,$3,$4,$5,$6)',[JSON.stringify([j]),JSON.stringify({jobs:saved?[{id:j.id,updated_at:saved.version}]:[]}),null,JSON.stringify(workers),date,''])}
 const count=async()=>q('select count(*)::int n from payroll_entries')
 const before=await count()
 await save(job,[driver,helper]);assert.deepEqual(await count(),before)
 assert.deepEqual((await row()).customer_pricing.team_time_plans[emp.worker],{start_minute:600,end_minute:960,break_minutes:0,next_day:false})
 await save({...job,customer_pricing:{...job.customer_pricing,team_ids:[]}},[driver]);assert.deepEqual((await row()).customer_pricing.team_time_plans,{});assert.deepEqual(await count(),before)
 await save(job,[driver,helper]);await save(job,[driver,helper],'2031-02-20')
 const entries=await q('select employee_id,start_minute,end_minute from payroll_entries where work_date=$1 order by start_minute',['2031-02-20'])
 assert.deepEqual(entries,[{employee_id:emp.driver,start_minute:540,end_minute:1020},{employee_id:emp.worker,start_minute:600,end_minute:960}])
 assert.equal((await row()).customer_pricing.team_time_plans,undefined)
 // A second waiting job on the same day must extend rather than duplicate the helper's wage.
 const second={...job,id:uuid(),planned_time:'16:00',planned_end_time:'18:00',driver_employee_id:'',customer_pricing:{...job.customer_pricing,lift_enabled:false}}
 await q('select save_waiting_jobs($1,$2,$3,$4,$5,$6)',[JSON.stringify([second]),'{"jobs":[]}',null,JSON.stringify([w(emp.worker,960,1080)]),'2031-02-20',''])
 const after=await q('select employee_id,start_minute,end_minute from payroll_entries where work_date=$1 order by start_minute',['2031-02-20'])
 assert.deepEqual(after,[{employee_id:emp.driver,start_minute:540,end_minute:1020},{employee_id:emp.worker,start_minute:600,end_minute:1080}])
})
