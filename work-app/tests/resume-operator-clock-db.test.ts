import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {dayFixture} from './day-fixture.ts'

const migration=(name:string)=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8')
test('resume preserves history, excludes breaks, updates one wage and protects edited entries',async t=>{
  const {db,login,manager,operator,a,b}=await dayFixture();t.after(()=>db.close())
  await db.exec(`reset role;alter table public.users add column name text;
    update public.users set name='Payroll driver' where id='${operator}';
    update public.users set name='Manager' where id='${manager}';
    create table public.settings(key text primary key,value jsonb);
    create table public.geocode_cache(normalized_address text primary key,latitude double precision,longitude double precision);`)
  for(const file of ['20261120105502_effective_payroll_rates.sql','20261227090000_operator_clock.sql','20261227100000_user_work_settings_and_clock_payroll.sql','20261227120000_resume_operator_workday.sql']) await db.exec(migration(file))
  const date='2025-03-10'
  await db.exec(`reset role;select set_config('request.jwt.claim.sub','${operator}',false)`)
  await db.query("insert into public.operator_clock_days(employee_id,work_date,started_at,ended_at,activity) values($1,$2,($2::date+'08:00'::time) at time zone 'Europe/Tallinn',($2::date+'10:00'::time) at time zone 'Europe/Tallinn','job')",[a,date])
  const apply=()=>db.query('select private.apply_operator_clock_payroll($1,$2)',[a,date])
  const entry=async()=>(await db.query<any>('select * from public.payroll_entries where employee_id=$1 and work_date=$2',[a,date])).rows[0]
  const clock=async()=>(await db.query<any>('select * from public.operator_clock_days where employee_id=$1 and work_date=$2',[a,date])).rows[0]
  const resume=(at:string)=>db.query("select private.resume_operator_clock($1,$2,($2::date+$3::time) at time zone 'Europe/Tallinn',null)",[a,date,at])
  const end=(at:string)=>db.query("update public.operator_clock_days set ended_at=($2::date+$3::time) at time zone 'Europe/Tallinn' where employee_id=$1 and work_date=$2",[a,date,at])
  await apply()
  const original=await entry()
  assert.equal(original.wage_cents,2400);assert.equal(original.paid_minutes,120)
  await resume('10:30')
  assert.equal((await clock()).ended_at,null);assert.equal((await clock()).resume_break_minutes,30)
  assert.deepEqual(await entry(),original)
  await resume('10:31')
  assert.equal((await clock()).resume_history.length,1)
  await end('12:00');await apply()
  let updated=await entry()
  assert.equal(updated.id,original.id);assert.equal(updated.start_minute,480);assert.equal(updated.end_minute,720)
  assert.equal(updated.break_minutes,30);assert.equal(updated.paid_minutes,210);assert.equal(updated.wage_cents,4200)
  assert.equal((await clock()).payroll_state,'applied')
  assert.equal((await clock()).applied_resume_break_minutes,30)
  await resume('12:15');await end('13:00');await apply();await apply()
  updated=await entry()
  assert.equal(updated.id,original.id);assert.equal(updated.break_minutes,45);assert.equal(updated.paid_minutes,255);assert.equal(updated.wage_cents,5100)
  assert.equal((await clock()).resume_history.length,2)
  assert.equal((await db.query('select * from public.payroll_entries where employee_id=$1 and work_date=$2',[a,date])).rows.length,1)
  // Manual changes after an auto close are not silently replaced.
  await resume('13:15')
  await login(manager)
  const expected={revision:(await db.query<any>('select revision from public.work_days where work_date=$1',[date])).rows[0].revision,
    jobs:[],entries:(await db.query('select id,updated_at::text updated_at from public.payroll_entries where work_date=$1',[date])).rows}
  const correction={start_minute:480,end_minute:780,break_minutes:50,next_day:false}
  await db.query('select public.save_work_day($1,$2,$3,$4,$5,$6)',[randomUUID(),date,JSON.stringify(expected),JSON.stringify(correction),'[]',JSON.stringify([{id:a}])])
  await db.exec(`reset role;select set_config('request.jwt.claim.sub','${operator}',false)`)
  const changed=await entry()
  await end('14:00');await apply()
  assert.equal((await clock()).payroll_state,'review')
  assert.deepEqual(await entry(),changed)
  // Public RPC resumes today's own day, denies unrelated jobs and direct private execution.
  await db.exec('reset role')
  await db.query("insert into public.operator_clock_days(employee_id,work_date,started_at,ended_at,activity) select $1,(now() at time zone 'Europe/Tallinn')::date,date_trunc('day',now() at time zone 'Europe/Tallinn') at time zone 'Europe/Tallinn',date_trunc('day',now() at time zone 'Europe/Tallinn') at time zone 'Europe/Tallinn','manual'",[a])
  await login(operator)
  await assert.rejects(db.query("select public.operator_clock_v1('resume',$1)",[randomUUID()]),{code:'42501'})
  const result=(await db.query<any>("select public.operator_clock_v1('resume') value")).rows[0].value
  assert.equal(result.day.ended_at,null);assert.equal(result.day.resume_history.length,1)
  const retry=(await db.query<any>("select public.operator_clock_v1('resume') value")).rows[0].value
  assert.equal(retry.day.resume_history.length,1)
  await assert.rejects(db.query("select private.resume_operator_clock($1,$2,now(),null)",[b,date]))
})
