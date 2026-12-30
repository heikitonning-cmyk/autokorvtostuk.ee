import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
const user='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',manager='10000000-0000-4000-8000-000000000003'
const a='20000000-0000-4000-8000-000000000001',b='20000000-0000-4000-8000-000000000002',job='30000000-0000-4000-8000-000000000001',otherJob='30000000-0000-4000-8000-000000000002'
test('clock RPC enforces identity, preserves one record and never changes payroll',async()=>{
  const db=new PGlite()
  try{
    await db.exec(`create role anon;create role authenticated;create schema auth;create schema private;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create table public.users(id uuid primary key,name text,role text,active boolean);
    create function private.is_manager() returns boolean language sql stable security definer as $$select exists(select 1 from public.users where id=auth.uid() and role='manager' and active)$$;
    grant usage on schema auth,private,public to authenticated;
    create table public.payroll_employees(id uuid primary key,name text,active boolean);
    create table public.payroll_entries(id integer primary key,wage_cents integer);
    create table public.jobs(id uuid primary key,planned_date date,planned_time time,driver_employee_id uuid references public.payroll_employees(id),status text,address text);
    create table public.settings(key text primary key,value jsonb);
    create table public.geocode_cache(normalized_address text primary key,latitude double precision,longitude double precision);
    insert into public.users values('${user}','Sven','operator',true),('${other}','Sten','operator',true),('${manager}','Juht','manager',true);
    insert into public.payroll_employees values('${a}','Sven',true),('${b}','Sten',true);
    insert into public.payroll_entries values(1,12345);
    insert into public.jobs values('${job}',(now() at time zone 'Europe/Tallinn')::date,'08:00','${a}','kinnitatud','Object'),('${otherJob}',(now() at time zone 'Europe/Tallinn')::date,'08:00','${b}','kinnitatud','Object');
    insert into public.settings values('base_location','{"address":"Base"}');
    insert into public.geocode_cache values('object',59.4,24.7),('base',59.3,24.6);`)
    await db.exec(readFileSync(new URL('../supabase/migrations/20261227090000_operator_clock.sql',import.meta.url),'utf8'))
    const login=async(id:string)=>db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${id}',false)`)
    const rpc=async(action:string,id:string|null=null,activity='manual',eta:number|null=null)=>(await db.query<{value:any}>('select public.operator_clock_v1($1,$2,$3,$4) value',[action,id,activity,eta])).rows[0].value
    await login(user)
    assert.equal((await rpc('status')).employeeId,a)
    await assert.rejects(rpc('start',otherJob))
    assert.equal((await rpc('status')).day,null)
    const started=await rpc('start',job)
    assert.equal(started.day.activity,'job')
    assert.equal((await rpc('start',job)).day.started_at,started.day.started_at)
    assert.equal((await db.query('select * from public.operator_clock_days')).rows.length,0)
    await assert.rejects(db.exec('delete from public.operator_clock_days'))
    await assert.rejects(rpc('return',otherJob))
    const returning=await rpc('return',job)
    assert.equal(returning.from.latitude,59.4)
    assert.equal(returning.day.estimated_end_at,null)
    const estimated=await rpc('estimate',null,'manual',35)
    assert.ok(estimated.day.estimated_end_at)
    const ended=await rpc('end')
    assert.ok(ended.day.ended_at)
    await assert.rejects(rpc('start',job))
    await login(other)
    const maintenance=await rpc('start',null,'maintenance')
    assert.equal(maintenance.day.employee_id,b)
    assert.equal(maintenance.day.activity,'maintenance')
    await login(manager)
    assert.equal((await rpc('status')).enabled,false)
    assert.equal((await db.query('select * from public.operator_clock_days')).rows.length,2)
    await db.exec('reset role')
    assert.equal((await db.query<{wage_cents:number}>('select wage_cents from public.payroll_entries')).rows[0].wage_cents,12345)
    await db.exec('set role anon')
    await assert.rejects(rpc('status'))
  }finally{await db.close()}
})
