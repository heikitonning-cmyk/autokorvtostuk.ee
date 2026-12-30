import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
test('job notice claims only the saved active driver, deduplicate and preserve deletion',async t=>{
 const db=new PGlite(); t.after(()=>db.close())
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create table users(id uuid primary key,active boolean,role text,email text);
 create table payroll_employees(id uuid primary key,active boolean,clock_user_id uuid);
 create table jobs(id uuid primary key,driver_employee_id uuid,operator_id uuid,status text,address text,planned_date date,planned_time time,planned_end_time time,description text,contact_phone text);
 `)
 await db.exec(await readFile(new URL('../supabase/migrations/20261227170000_job_work_notifications.sql',import.meta.url),'utf8'))
 const manager=randomUUID(),worker=randomUUID(),employee=randomUUID(),job=randomUUID(),unassigned=randomUUID()
 await db.query("insert into users values($1,true,'manager','manager@example.test'),($2,true,'operator','worker@example.test')",[manager,worker])
 await db.query("insert into payroll_employees values($1,true,$2)",[employee,worker])
 await db.query("insert into jobs values($1,$2,$3,'kinnitatud','Example',current_date+1,'08:15','09:45','Task','555'),($4,null,null,'uus','Unassigned',current_date+1,null,null,null,null)",[job,employee,worker,unassigned])
 const claim=async(actor=manager,j=job)=>(await db.query<any>('select public.claim_job_work_notification($1,$2) as result',[actor,j])).rows[0].result
 await assert.rejects(claim(worker),{code:'42501'})
 assert.equal((await claim(manager,unassigned)).state,'skipped')
 const first=await claim();assert.equal(first.state,'claimed');assert.equal(first.email,'worker@example.test');assert.equal(first.start,'08:15')
 assert.equal((await claim()).state,'unknown')
 await db.query("select public.finish_job_work_notification($1,'sent','abc')",[first.id])
 assert.equal((await claim()).state,'already')
 await db.query("update jobs set planned_time='09:15' where id=$1",[job])
 const changed=await claim();assert.equal(changed.state,'claimed');assert.notEqual(changed.id,first.id)
 await db.query("select public.finish_job_work_notification($1,'failed',null)",[changed.id])
 assert.equal((await claim()).id,changed.id)
 await db.query("select public.finish_job_work_notification($1,'unknown',null)",[changed.id])
 assert.equal((await claim()).state,'unknown')
 await db.query("update jobs set status='completed' where id=$1",[job]);assert.equal((await claim()).state,'skipped')
 await db.query("delete from jobs where id=$1",[job])
 assert.equal((await db.query('select * from job_work_notifications')).rows.length,2)
 await db.exec('set role authenticated')
 await assert.rejects(claim(),{code:'42501'})
 await assert.rejects(db.query('select * from job_work_notifications'),{code:'42501'})
})
