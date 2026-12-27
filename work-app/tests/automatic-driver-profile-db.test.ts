import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {dayFixture} from './day-fixture.ts'

const migration=(name:string)=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8')
test('all active accounts can be assigned immediately; default zero, no overwrite or fabricated hours',async t=>{
  const {db,login,manager,operator,a,b}=await dayFixture();t.after(()=>db.close())
  await db.exec(`reset role;alter table public.users add column name text;
    update public.users set name='Payroll driver' where id='${operator}';
    update public.users set name='Manager' where id='${manager}';
    create table public.settings(key text primary key,value jsonb);
    create table public.geocode_cache(normalized_address text primary key,latitude double precision,longitude double precision);`)
  for (const file of ['20261120105502_effective_payroll_rates.sql','20261227090000_operator_clock.sql','20261227100000_user_work_settings_and_clock_payroll.sql']) await db.exec(migration(file))
  const profile=async(user:string)=>(await db.query<any>('select id,name,active,hourly_rate_cents from public.payroll_employees where clock_user_id=$1',[user])).rows[0]
  const before=await profile(operator)
  assert.equal(before.id,a)
  await db.exec(migration('20261227110000_automatic_driver_profile.sql'))
  const self=await profile(manager)
  assert.equal(self.name,'Manager');assert.equal(self.hourly_rate_cents,0);assert.equal(self.active,true)
  assert.deepEqual(await profile(operator),before)
  assert.equal((await db.query<any>('select hourly_rate_cents from public.payroll_employees where id=$1',[b])).rows[0].hourly_rate_cents,1500)
  assert.equal((await db.query('select * from public.payroll_entries')).rows.length,0)
  const fresh=randomUUID(), inactive=randomUUID()
  await db.query("insert into public.users(id,name,role,active) values($1,'New driver','operator',true),($2,'Inactive','operator',false)",[fresh,inactive])
  assert.equal((await profile(fresh)).hourly_rate_cents,0);assert.equal(await profile(inactive),undefined)
  await db.query('update public.users set active=true where id=$1',[inactive])
  assert.equal((await profile(inactive)).hourly_rate_cents,0)
  await login(manager)
  const asManager=(await db.query<any>("select public.operator_clock_v1('status') value")).rows[0].value
  assert.equal(asManager.employeeId,self.id)
  const jobId=randomUUID(), date='2030-03-10', day={start_minute:480,end_minute:1020,break_minutes:30,next_day:false}
  const job={id:jobId,address:'Test address',planned_time:'09:00',planned_end_time:'12:00',description:'Test',driver_employee_id:self.id,site_id:''}
  await db.query('select public.save_work_day($1,$2,$3,$4,$5,$6)',[randomUUID(),date,JSON.stringify({revision:0,jobs:[],entries:[]}),JSON.stringify(day),JSON.stringify([job]),JSON.stringify([{id:self.id}])])
  assert.equal((await db.query<any>('select driver_employee_id from public.jobs where id=$1',[jobId])).rows[0].driver_employee_id,self.id)
  const entry=(await db.query<any>('select paid_minutes,wage_cents from public.payroll_entries where employee_id=$1 and work_date=$2',[self.id,date])).rows[0]
  assert.deepEqual(entry,{paid_minutes:510,wage_cents:0})
  const version=(await db.query<any>('select updated_at from public.payroll_employees where id=$1',[self.id])).rows[0].updated_at
  await db.query("select public.save_payroll_employee_rate($1,$2,'Manager',false,1200,(now() at time zone 'Europe/Tallinn')::date)",[self.id,version])
  assert.equal((await profile(manager)).hourly_rate_cents,1200)
  await db.exec('reset role')
  await db.query("update public.users set role='manager',active=true where id=$1",[manager])
  assert.equal((await profile(manager)).active,false);assert.equal((await profile(manager)).hourly_rate_cents,1200)
  assert.equal((await db.query<any>('select count(*)::int n from public.payroll_employees where clock_user_id=$1',[manager])).rows[0].n,1)
  await login(operator)
  await assert.rejects(db.query('select private.ensure_account_payroll_employee()'))
})
