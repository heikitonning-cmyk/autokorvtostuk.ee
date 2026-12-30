import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {dayFixture} from './day-fixture.ts'

const migration=(name:string)=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8')
test('linked manager or operator, zero rate, actual clock updates exactly one wage; exceptions remain reviewable',async t=>{
  const {db,login,manager,operator,a,b}=await dayFixture();t.after(()=>db.close())
  await db.exec(`reset role;alter table public.users add column name text;
    update public.users set name='Payroll driver' where id='${operator}';update public.users set name='Manager' where id='${manager}';
    create table public.settings(key text primary key,value jsonb);
    create table public.geocode_cache(normalized_address text primary key,latitude double precision,longitude double precision);
    insert into public.settings values('base_location','{"address":"Base"}');`)
  await db.exec(migration('20261120105502_effective_payroll_rates.sql'))
  await db.exec(migration('20261227090000_operator_clock.sql'))
  await db.exec(migration('20261227100000_user_work_settings_and_clock_payroll.sql'))
  const entry=async(employee:string,date:string)=>(await db.query<any>('select * from public.payroll_entries where employee_id=$1 and work_date=$2',[employee,date])).rows[0]
  const state=async(employee:string,date:string)=>(await db.query<any>('select * from public.operator_clock_days where employee_id=$1 and work_date=$2',[employee,date])).rows[0]
  const ownerSync=async(employee:string,account:string,date:string)=>{
    await db.exec(`reset role;select set_config('request.jwt.claim.sub','${account}',false)`)
    await db.query('select private.apply_operator_clock_payroll($1,$2)',[employee,date])
  }
  await login(manager)
  // The manager can independently link a payroll worker without losing role.
  await db.query('update public.payroll_employees set clock_user_id=$1 where id=$2',[manager,b])
  const beforeRate=(await db.query<any>('select updated_at from public.payroll_employees where id=$1',[b])).rows[0]
  await db.query("select public.save_payroll_employee_rate($1,$2,'Owner work',true,0,(now() at time zone 'Europe/Tallinn')::date)",[b,beforeRate.updated_at])
  assert.equal((await db.query<any>('select hourly_rate_cents from public.payroll_employees where id=$1',[b])).rows[0].hourly_rate_cents,0)
  assert.equal((await db.query<any>("select public.operator_clock_v1('status') value")).rows[0].value.employeeId,b)
  await db.exec('reset role')
  assert.equal((await db.query<any>('select role from public.users where id=$1',[manager])).rows[0].role,'manager')
  await login(manager)
  const date='2030-03-10', day={start_minute:480,end_minute:1020,break_minutes:30,next_day:false}
  await db.query('select public.save_work_day($1,$2,$3,$4,$5,$6)',[randomUUID(),date,JSON.stringify({revision:0,jobs:[],entries:[]}),JSON.stringify(day),'[]',JSON.stringify([{id:a},{id:b}])])
  const originalA=await entry(a,date),originalB=await entry(b,date)
  await db.exec('reset role')
  await db.query("insert into public.operator_clock_days(employee_id,work_date,started_at,ended_at,activity) values($1,$2,($2::date+'07:55'::time) at time zone 'Europe/Tallinn',($2::date+'17:10'::time) at time zone 'Europe/Tallinn','job')",[a,date])
  await login(operator)
  await assert.rejects(db.query('select private.apply_operator_clock_payroll($1,$2)',[a,date]))
  assert.equal((await db.query('select * from public.payroll_entries')).rows.length,0)
  await ownerSync(a,operator,date)
  let synced=await entry(a,date)
  assert.equal(synced.id,originalA.id);assert.equal(synced.paid_minutes,525);assert.equal(synced.wage_cents,10500)
  assert.equal(synced.hourly_rate_cents,originalA.hourly_rate_cents)
  assert.deepEqual(await entry(b,date),originalB)
  assert.equal((await state(a,date)).payroll_state,'applied')
  const revision=(await db.query<any>('select revision from public.work_days where work_date=$1',[date])).rows[0].revision
  await ownerSync(a,operator,date)
  assert.equal((await db.query<any>('select revision from public.work_days where work_date=$1',[date])).rows[0].revision,revision)
  assert.equal((await db.query('select * from public.payroll_entries where employee_id=$1 and work_date=$2',[a,date])).rows.length,1)
  // An estimated finish is not a paid finish, even for the linked manager.
  await db.query("insert into public.operator_clock_days(employee_id,work_date,started_at,returned_at,estimated_end_at,activity) values($1,$2,($2::date+'08:00'::time) at time zone 'Europe/Tallinn',($2::date+'15:00'::time) at time zone 'Europe/Tallinn',($2::date+'16:00'::time) at time zone 'Europe/Tallinn','manual')",[b,date])
  await ownerSync(b,manager,date)
  assert.deepEqual(await entry(b,date),originalB)
  assert.equal((await state(b,date)).payroll_state,'pending')
  await db.query("update public.operator_clock_days set ended_at=($2::date+'16:15'::time) at time zone 'Europe/Tallinn' where employee_id=$1 and work_date=$2",[b,date])
  await ownerSync(b,manager,date)
  assert.equal((await entry(b,date)).id,originalB.id);assert.equal((await entry(b,date)).wage_cents,0)
  assert.equal((await entry(b,date)).paid_minutes,465)
  // Maintenance creates a single day and wage when no previous records exist.
  const maintenance='2030-03-11'
  await db.query("insert into public.operator_clock_days(employee_id,work_date,started_at,ended_at,activity) values($1,$2,($2::date+'09:00'::time) at time zone 'Europe/Tallinn',($2::date+'11:30'::time) at time zone 'Europe/Tallinn','maintenance')",[a,maintenance])
  await ownerSync(a,operator,maintenance)
  assert.equal((await entry(a,maintenance)).wage_cents,3000)
  assert.equal((await state(a,maintenance)).payroll_state,'applied')
  // Multiple legacy rows cannot be silently merged, and the clock is retained.
  const legacy='2030-03-12'
  await login(manager)
  await db.query('insert into public.payroll_entries(employee_id,work_date,start_minute,end_minute) values($1,$2,480,600),($1,$2,660,720)',[a,legacy])
  await db.exec('reset role')
  await db.query("insert into public.operator_clock_days(employee_id,work_date,started_at,ended_at,activity) values($1,$2,($2::date+'08:00'::time) at time zone 'Europe/Tallinn',($2::date+'12:00'::time) at time zone 'Europe/Tallinn','manual')",[a,legacy])
  await ownerSync(a,operator,legacy)
  assert.equal((await state(a,legacy)).payroll_state,'review')
  assert.ok((await state(a,legacy)).ended_at)
  assert.equal((await db.query('select * from public.payroll_entries where employee_id=$1 and work_date=$2',[a,legacy])).rows.length,2)
})
