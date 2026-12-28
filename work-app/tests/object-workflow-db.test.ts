import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {defaultCustomerPricing,customerPrice} from '../src/lib/customer-pricing.ts'
import {withWorkRows} from '../src/lib/object-workflow.ts'
const base=defaultCustomerPricing({hourlyRate:45,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35})
const rows=[{id:'one',label:'Lisatöö',unit:'inim-tund',quantity:2,rate:3500,kind:'extra' as const,approved:true}]
const file=(name:string)=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8')
test('SQL and UI price parity for hourly extra and fixed approved rows; reject mismatches',async t=>{
 const db=new PGlite(); t.after(()=>db.close())
 await db.exec('create schema private;create role anon;create role authenticated;')
 const old=file('20261130130637_non_billable_and_move_job.sql'); const start=old.indexOf('CREATE OR REPLACE FUNCTION private.customer_price(');const end=old.indexOf('CREATE OR REPLACE FUNCTION private.sync_customer_price()',start);await db.exec(old.slice(start,end))
 await db.exec(file('20261228170157_structured_job_pricing.sql'))
 for(const p of [withWorkRows(base,'hourly',rows),withWorkRows({...base,lift_enabled:false},'fixed',[{...rows[0],id:'base',kind:'base',rate:10450},...rows]),withWorkRows(base,'hourly',[{...rows[0],approved:false}]),base]){
  const r=await db.query<{price:any}>(`select private.customer_price($1::jsonb,'10:00'::time,'11:00'::time) price`,[JSON.stringify(p)])
  assert.deepEqual(r.rows[0].price,customerPrice(p,'10:00','11:00'))
 }
 const p=withWorkRows({...base,lift_enabled:false},'fixed',[{...rows[0],kind:'base'}]);
 for(const bad of [{...p,agreed_total:1},{...p,work_rows:[...p.work_rows!,p.work_rows![0]]},{...p,work_rows:[{...p.work_rows![0],quantity:-1}]}])await assert.rejects(db.query(`select private.customer_price($1::jsonb,'10:00'::time,'11:00'::time)`,[JSON.stringify(bad)]),{code:'23514'})
})

test('worker can request extras for assigned team only; manager sees request; signed object cannot receive new requests',async t=>{
 const db=new PGlite(); t.after(()=>db.close())
 const m='10000000-0000-4000-8000-000000000001', w='10000000-0000-4000-8000-000000000002', x='10000000-0000-4000-8000-000000000003',e='20000000-0000-4000-8000-000000000001',j='30000000-0000-4000-8000-000000000001',k='30000000-0000-4000-8000-000000000002'
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth,public,private to authenticated;
 create table public.users(id uuid primary key, role text,active boolean);insert into public.users values('${m}','manager',true),('${w}','operator',true),('${x}','operator',true);
 create table public.payroll_employees(id uuid primary key,clock_user_id uuid,active boolean);insert into public.payroll_employees values('${e}','${w}',true);
 create table public.jobs(id uuid primary key, status text,operator_id uuid,driver_employee_id uuid,customer_pricing jsonb,continuation_root_id uuid);insert into public.jobs values('${j}','kinnitatud',null,null,'{"team_ids":["${e}"]}',null),('${k}','kinnitatud',null,null,'{}',null);
 create table public.job_delivery_sheets(job_id uuid);grant select on public.jobs,public.job_delivery_sheets to authenticated;`)
 await db.exec(file('20261228170201_job_extra_requests.sql'))
 const login=(id:string)=>db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${id}',false)`)
 const insert=(job:string,user:string)=>db.query('insert into public.job_extra_requests(job_id,requested_by,label,quantity,unit) values($1,$2,$3,2,$4)',[job,user,'Parandus','inim-tund'])
 await login(w);await insert(j,w);await assert.rejects(insert(k,w),{code:'42501'});await assert.rejects(insert(j,x),{code:'42501'});
 await login(x);assert.equal((await db.query('select * from public.job_extra_requests')).rows.length,0);await assert.rejects(insert(j,x),{code:'42501'})
 await login(m);assert.equal((await db.query('select * from public.job_extra_requests')).rows.length,1)
 await db.exec('reset role');await assert.rejects(db.query('insert into public.job_delivery_sheets values($1)',[j]),{code:'23514'}); const proposal=(await db.query<{id:string}>('select id from public.job_extra_requests')).rows[0].id;await db.query('update public.jobs set customer_pricing=customer_pricing||$1::jsonb where id=$2',[JSON.stringify({work_rows:[{id:`proposal-${proposal}`,kind:'extra',approved:false,declined:true}]}),j]);await db.query('insert into public.job_delivery_sheets values($1)',[j]);await login(w);await assert.rejects(insert(j,w),{code:'42501'})
})
