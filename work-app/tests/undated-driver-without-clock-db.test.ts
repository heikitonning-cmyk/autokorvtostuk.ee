import test from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
test('manager can keep undated driver assigned without creating any fictitious clock or payroll row',async t=>{
 const db=new PGlite();t.after(()=>db.close())
 const job='10000000-0000-4000-8000-000000000001',driver='20000000-0000-4000-8000-000000000001'
 await db.exec(`create schema private;
 create table public.jobs(id uuid primary key,planned_date date,work_day_id uuid,customer_pricing jsonb,payer_name text,waiting_reason text,driver_employee_id uuid,driver_time_plan jsonb);
 create table public.captures(job_id uuid,payroll jsonb);
 create function private.is_manager() returns boolean language sql as $$select true$$;
 create function private.customer_price(jsonb,time,time) returns jsonb language sql as $$select '{}'::jsonb$$;
 create function private.save_job_manager_note(jsonb) returns void language plpgsql as $$begin end$$;
 create function public.save_simple_job(p_id uuid,p_expected timestamptz,p_job jsonb,p_payroll jsonb,p_entry timestamptz) returns uuid language plpgsql as $$begin
 insert into public.jobs values(p_id,null,null,'{}',null,null,(p_job->>'driver_employee_id')::uuid,p_job->'driver_time_plan')
 on conflict(id) do update set driver_employee_id=excluded.driver_employee_id,driver_time_plan=excluded.driver_time_plan;
 insert into public.captures values(p_id,p_payroll);return p_id;end$$;`)
 const migration=readFileSync(new URL('../supabase/migrations/20261228175549_undated_driver_without_clock.sql',import.meta.url),'utf8')
 await db.exec(migration)
 const json=JSON.stringify([{id:job,address:'Fixture',driver_employee_id:driver,customer_pricing:{driver_travel_before_minutes:60,driver_travel_after_minutes:60}}])
 await db.query("select public.save_waiting_jobs($1::jsonb,'{\"jobs\":[]}'::jsonb,'{}'::jsonb,'[]'::jsonb,null,'Ootel')",[json])
 const r=await db.query<{driver_employee_id:string;driver_time_plan:unknown;customer_pricing:any}>('select driver_employee_id,driver_time_plan,customer_pricing from public.jobs')
 assert.equal(r.rows[0].driver_employee_id,driver);assert.equal(r.rows[0].driver_time_plan,null);assert.equal(r.rows[0].customer_pricing.driver_travel_before_minutes,60)
 assert.equal((await db.query<{n:string}>('select count(*)::text n from public.captures where payroll is not null')).rows[0].n,'0')
 await assert.rejects(db.query("select public.save_waiting_jobs($1::jsonb,'{\"jobs\":[]}'::jsonb,'{}'::jsonb,'[]'::jsonb,'2027-01-03','Ootel')",[json]),{code:'23514'})
})
