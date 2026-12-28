import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {PGlite} from '@electric-sql/pglite'
test('photo mail claims exactly selected photos, only as active manager, deduplicates uncertain outcomes',async t=>{
 const db=new PGlite(); t.after(()=>db.close())
 await db.exec("create role anon;create role authenticated;create role service_role;create table users(id uuid primary key,active boolean,role text);create table jobs(id uuid primary key,address text);create table job_photos(id uuid primary key,job_id uuid);")
 await db.exec(await readFile(new URL('../supabase/migrations/20261228172138_job_photo_mail.sql',import.meta.url),'utf8'))
 const manager=randomUUID(),worker=randomUUID(),job=randomUUID(),other=randomUUID(),a=randomUUID(),b=randomUUID(),c=randomUUID()
 await db.query("insert into users values($1,true,'manager'),($2,true,'operator')",[manager,worker])
 await db.query("insert into jobs values($1,'Address'),($2,'Other')",[job,other])
 await db.query("insert into job_photos values($1,$4),($2,$4),($3,$5)",[a,b,c,job,other])
 const claim=async(ids=[a,b],actor=manager,recipient='Customer@example.test')=>(await db.query<any>('select public.claim_job_photo_mail($1,$2,$3,$4) result',[actor,job,ids,recipient])).rows[0].result
 await assert.rejects(claim([a],worker),{code:'42501'})
 assert.equal((await claim([a,c])).state,'invalid')
 assert.equal((await claim([a,a])).state,'invalid')
 await assert.rejects(claim([a],manager,'foo@example.test\nBcc: other@example.test'),{code:'22023'})
 const first=await claim();assert.equal(first.state,'claimed');assert.equal(first.recipient,'customer@example.test');assert.deepEqual(first.photo_ids,[a,b].sort())
 assert.equal((await claim([b,a])).state,'unknown')
 await db.query("select public.finish_job_photo_mail($1,'sent','abc')",[first.id])
 assert.equal((await claim([b,a])).state,'already')
 const another=await claim([a]);assert.equal(another.state,'claimed')
 await db.query("select public.finish_job_photo_mail($1,'failed',null)",[another.id])
 assert.equal((await claim([a])).id,another.id)
 await db.query("select public.finish_job_photo_mail($1,'unknown',null)",[another.id])
 assert.equal((await claim([a])).state,'unknown')
 await db.exec('set role authenticated')
 await assert.rejects(claim(),{code:'42501'})
 await assert.rejects(db.query('select * from public.job_photo_mail'),{code:'42501'})
})
