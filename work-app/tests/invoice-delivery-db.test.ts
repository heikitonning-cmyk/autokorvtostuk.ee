import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'

const migration = new URL('../supabase/migrations/20261215210000_invoice_delivery_failure.sql', import.meta.url)

test('delivery diagnostics persist without relaxing claim and finish safeguards', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const manager = randomUUID()
  await db.exec(`
    create schema ai_manager;
    create table public.users(id uuid primary key, role text, active boolean);
    create table public.jobs(id uuid primary key, status text, planned_date date, address text);
    create table public.job_invoices(job_id uuid primary key references public.jobs(id), status text, invoice_number text,
      due_on date, issued_on date, version integer, amount_cents bigint, payer_name text);
    create table public.job_delivery_sheets(id uuid primary key, job_id uuid unique references public.jobs(id),
      sheet_number text, snapshot jsonb, signature jsonb, signed_at timestamptz);
    create table ai_manager.finance_docs(id uuid primary key, job_id uuid, state text, rev integer, body jsonb,
      challenge text, expires timestamptz);
    create table public.job_invoice_delivery(job_id uuid primary key references public.job_invoices(job_id) on delete restrict,
      state text not null check(state in ('sending','unknown','sent')), method text not null check(method in ('email','einvoice')),
      invoice_number text not null, sent_at timestamptz, remote_id bigint,
      sheet_id uuid not null references public.job_delivery_sheets(id), doc_id uuid not null unique references ai_manager.finance_docs(id),
      confirmed_by uuid not null references public.users(id), confirmed_at timestamptz not null default now(),
      check((state='sent')=(sent_at is not null)));
    create function public.ek_finance(p_op text,p jsonb) returns jsonb language sql as $$
      select case when p->>'rev'='99' then jsonb_build_object('error','conflict')
        else (select to_jsonb(d) from ai_manager.finance_docs d where d.id=(p->>'id')::uuid) end
    $$;
  `)
  await db.query('insert into public.users values($1,$2,true)', [manager, 'manager'])
  await db.exec(readFileSync(new URL('../supabase/migrations/20261215175500_manager_invoice_destination.sql', import.meta.url), 'utf8'))
  if (existsSync(migration)) await db.exec(readFileSync(migration, 'utf8'))

  async function attempt() {
    const job = randomUUID(), doc = randomUUID(), sheet = randomUUID(), number = randomUUID()
    await db.query("insert into public.jobs values($1,'completed','2026-12-15','Test 1')", [job])
    await db.query("insert into public.job_invoices(job_id,status,version,amount_cents) values($1,'draft',7,9000)", [job])
    await db.query("insert into public.job_delivery_sheets values($1,$2,$3,$4,'[[[0,0],[20,20],[30,30]]]',now())", [sheet, job, number, JSON.stringify({ total: 9000, input: { customer: 'Test OÜ', registryCode: '12345678', email: 'test@example.test', deliveryMethod: 'email' } })])
    await db.query("insert into ai_manager.finance_docs(id,job_id,state,rev,body) values($1,$2,'draft',1,$3)", [doc, job, JSON.stringify({ number, date: '2026-12-15', due: '2026-12-22', party: 'Test OÜ', delivery: { sheet_id: sheet, method: 'email' } })])
    await db.query("insert into public.job_invoice_delivery(job_id,state,method,invoice_number,sheet_id,doc_id,confirmed_by) values($1,'sending','email',$2,$3,$4,$5)", [job, number, sheet, doc, manager])
    return { job, doc, sheet }
  }
  const read = async (job: string) => (await db.query<{ receipt: any }>('select to_jsonb(r) as receipt from public.job_invoice_delivery r where job_id=$1', [job])).rows[0].receipt
  const finish = async (a: Awaited<ReturnType<typeof attempt>>, patch: Record<string, unknown> = {}) =>
    (await db.query<{ result: any }>("select public.ek_dispatch('finish',$1::jsonb) as result", [JSON.stringify({ job_id: a.job, id: a.doc, rev: 1, actor: manager, result: 'unknown', ...patch })])).rows[0].result

  await t.test('client failure is available in persisted facts while invoice remains a draft', async () => {
    const a = await attempt()
    await finish(a, { failure_stage: 'client_create', failure_message: 'RIK ei kinnitanud kliendi lisamist (HTTP 400).' })
    const receipt = await read(a.job)
    assert.equal(receipt.state, 'unknown')
    assert.equal(receipt.failure_stage, 'client_create')
    assert.equal(receipt.failure_message, 'RIK ei kinnitanud kliendi lisamist (HTTP 400).')
    assert.equal(receipt.sent_at, null)
    assert.equal(receipt.remote_id, null)
    const fact = (await db.query<{ facts: Record<string, any> }>("select public.ek_dispatch('facts',$1::jsonb) as facts", [JSON.stringify({ job_id: a.job })])).rows[0].facts[a.job]
    assert.equal(fact.failure_stage, 'client_create')
    assert.equal(fact.failure_message, receipt.failure_message)
    assert.equal((await db.query<{ status: string }>('select status from public.job_invoices where job_id=$1', [a.job])).rows[0].status, 'draft')
  })

  await t.test('all send stages can be recorded without releasing the duplicate guard', async () => {
    for (const stage of ['client_create','client_verify','invoice_prepare','invoice_create','invoice_verify','invoice_register','registration_verify','delivery_options','invoice_deliver']) {
      const a = await attempt()
      await finish(a, { failure_stage: stage, failure_message: 'E-arveldaja ei kinnitanud toimingut.' })
      assert.equal((await read(a.job)).failure_stage, stage)
      const retry = (await db.query<{ result: any }>("select public.ek_dispatch('claim',$1::jsonb) as result", [JSON.stringify({ job_id: a.job, id: a.doc, rev: 1, actor: manager, version: 7, sheet_id: a.sheet, total: 9000 })])).rows[0].result
      assert.equal(retry.error, 'job')
      assert.equal((await read(a.job)).state, 'unknown')
    }
  })

  await t.test('invalid stages, unpaired fields, empty or oversized messages and sent failures are rejected', async () => {
    const a = await attempt()
    for (const [stage, message] of [['invented_step','Error'],['client_create',null],[null,'Error'],['client_create',''],['client_create','   '],['client_create','x'.repeat(501)],['client_create',' '.repeat(501)+'Error']]) {
      await assert.rejects(db.query('update public.job_invoice_delivery set failure_stage=$2,failure_message=$3 where job_id=$1', [a.job, stage, message]), { code: '23514' })
    }
    await assert.rejects(db.query("update public.job_invoice_delivery set state='sent',sent_at=now(),failure_stage='client_create',failure_message='Error' where job_id=$1", [a.job]), { code: '23514' })
  })

  await t.test('confirmed success clears diagnostic payload and updates invoice once', async () => {
    const a = await attempt()
    await finish(a, { result: 'sent', remote_id: 12345, failure_stage: 'client_create', failure_message: 'Stale failure' })
    const receipt = await read(a.job)
    assert.equal(receipt.state, 'sent')
    assert.equal(receipt.remote_id, 12345)
    assert.ok(receipt.sent_at)
    assert.equal(receipt.failure_stage, null)
    assert.equal(receipt.failure_message, null)
    assert.equal((await db.query<{ status: string }>('select status from public.job_invoices where job_id=$1', [a.job])).rows[0].status, 'unpaid')
    assert.equal((await finish(a, { failure_stage: 'invoice_deliver', failure_message: 'Duplicate finish' })).error, 'conflict')
    assert.deepEqual(await read(a.job), receipt)
  })

  await t.test('a different document cannot finish the attempt and finance conflict rolls the receipt back', async () => {
    const a = await attempt()
    const before = await read(a.job)
    assert.equal((await finish(a, { id: randomUUID(), failure_stage: 'client_create', failure_message: 'Wrong document' })).error, 'conflict')
    assert.deepEqual(await read(a.job), before)
    await assert.rejects(finish(a, { rev: 99, failure_stage: 'client_create', failure_message: 'Finance conflict' }), { code: 'P0001' })
    assert.deepEqual(await read(a.job), before)
  })
})
