import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'

const migration = new URL('../supabase/migrations/20261222115402_manager_unsigned_invoice.sql', import.meta.url)

test('manager-confirmed unsigned invoices retain source, approval and receipt safeguards', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const manager = randomUUID(), operator = randomUUID(), token = randomUUID()
  await db.exec(`
    create schema ai_manager;
    create role authenticated;
    create role anon;
    create role service_role;
    create table public.users(id uuid primary key, role text, active boolean);
    create table public.jobs(id uuid primary key, status text, planned_date date, address text);
    create table public.job_invoices(job_id uuid primary key, status text, invoice_number text,
      due_on date, issued_on date, version integer, amount_cents bigint, payer_name text);
    create table public.job_delivery_sheets(id uuid primary key, job_id uuid unique,
      sheet_number text, snapshot jsonb, signature jsonb, signed_at timestamptz);
    create table ai_manager.finance_docs(id uuid primary key, kind text, job_id uuid, state text, rev integer,
      body jsonb, challenge uuid, expires timestamptz, changed timestamptz, remote_id bigint);
    create table ai_manager.finance_log(doc uuid, rev integer, action text, snapshot jsonb);
    create table public.job_invoice_delivery(job_id uuid primary key, state text, method text, invoice_number text,
      sent_at timestamptz, remote_id bigint, sheet_id uuid, doc_id uuid unique, confirmed_by uuid,
      confirmed_at timestamptz default now(), failure_stage text, failure_message text);
    create table public.job_rik_state(job_id uuid);
    create table public.job_invoice_assistant_tasks(job_id uuid, state text);
    create function public.ek_dispatch(text,jsonb default '{}') returns jsonb language sql as $$select '{}'::jsonb$$;
    create function public.ek_invoice_existing(text,jsonb) returns jsonb language sql as $$select '{}'::jsonb$$;
    revoke all on function public.ek_dispatch(text,jsonb),public.ek_invoice_existing(text,jsonb) from public,anon,authenticated;
    grant execute on function public.ek_dispatch(text,jsonb),public.ek_invoice_existing(text,jsonb) to service_role;
    -- Finance is a separate, unchanged component. This double makes delegated
    -- revision/token/expiry failures observable at the dispatch boundary.
    create function public.ek_finance(p_op text,p jsonb) returns jsonb language plpgsql as $$
    declare d ai_manager.finance_docs;
    begin
      select * into d from ai_manager.finance_docs where id=(p->>'id')::uuid for update;
      if p_op<>'claim' or d.state<>'draft' or d.rev<>(p->>'rev')::integer then
        return jsonb_build_object('error','conflict');
      end if;
      if d.challenge is null or d.challenge is distinct from (p->>'token')::uuid or d.expires<=now() then
        return jsonb_build_object('error','expired');
      end if;
      update ai_manager.finance_docs set state='sending',rev=rev+1,challenge=null,expires=null
        where id=d.id returning * into d;
      return to_jsonb(d)-'challenge'-'expires';
    end $$;
  `)
  await db.query("insert into public.users values($1,'manager',true),($2,'operator',true)", [manager, operator])
  const permissions = async () => (await db.query(`select proname,proacl::text from pg_proc
    where pronamespace='public'::regnamespace and proname in ('ek_dispatch','ek_invoice_existing') order by proname`)).rows
  const priorPermissions = await permissions()
  await db.exec(readFileSync(migration, 'utf8'))
  assert.deepEqual(await permissions(), priorPermissions, 'replacing business predicates must not broaden function access')

  async function fixture(unsigned = true) {
    const job = randomUUID(), doc = randomUUID(), sheet = randomUUID(), number = randomUUID()
    const snapshot = { total: 9000, input: { customer: 'Näide OÜ', registryCode: '12345678',
      email: 'recipient@example.test', deliveryMethod: 'email', withoutSignature: unsigned, signer: unsigned ? '' : 'Tellija' } }
    const signature = unsigned ? [] : [[[0, 0], [20, 20], [30, 30]]]
    const body = { number, party: 'Näide OÜ', date: '2026-12-22', due: '2026-12-29',
      delivery: { sheet_id: sheet, method: 'email', ...(unsigned ? { without_signature: true } : {}) } }
    await db.query("insert into public.jobs values($1,'completed','2026-12-22','Test 1')", [job])
    await db.query("insert into public.job_invoices(job_id,status,version,amount_cents) values($1,'draft',7,9000)", [job])
    await db.query('insert into public.job_delivery_sheets values($1,$2,$3,$4,$5,now())', [sheet, job, number, JSON.stringify(snapshot), JSON.stringify(signature)])
    await db.query("insert into ai_manager.finance_docs(id,kind,job_id,state,rev,body,challenge,expires) values($1,'sale',$2,'draft',1,$3,$4,now()+interval '3 minutes')", [doc, job, JSON.stringify(body), token])
    return { job, doc, sheet, number, source: { snapshot, signature }, params: { job_id: job, id: doc, rev: 1, actor: manager, version: 7, sheet_id: sheet, total: 9000, token } }
  }
  type Attempt = Awaited<ReturnType<typeof fixture>>
  const rpc = async (name: string, op: string, p: Record<string, unknown>) =>
    (await db.query<{ result: any }>(`select public.${name}($1,$2::jsonb) as result`, [op, JSON.stringify(p)])).rows[0].result
  const fact = async (a: Attempt) => (await rpc('ek_dispatch', 'facts', { job_id: a.job }))[a.job]
  const claim = (a: Attempt, patch: Record<string, unknown> = {}) => rpc('ek_dispatch', 'claim', { ...a.params, ...patch })
  const receipts = async (a: Attempt) => (await db.query<{ confirmed_by: string; state: string }>('select * from public.job_invoice_delivery where job_id=$1', [a.job])).rows
  const source = async (a: Attempt) => (await db.query('select snapshot,signature from public.job_delivery_sheets where id=$1', [a.sheet])).rows[0]

  await t.test('explicit unsigned provenance is separate from signed and survives a valid claim', async () => {
    const a = await fixture(), f = await fact(a)
    assert.equal(f.signed, false)
    assert.equal(f.without_signature, true)
    assert.equal((await claim(a)).state, 'sending')
    const saved = await receipts(a)
    assert.equal(saved.length, 1)
    assert.equal(saved[0].confirmed_by, manager)
    assert.deepEqual(await source(a), a.source)
    assert.equal((await claim(a)).error, 'job')
    assert.equal((await receipts(a)).length, 1)
  })

  await t.test('signed source PO, buyer, no-lift and CC are read and CC or missing customer info prevent a claim',async()=>{
    await db.exec(readFileSync(new URL('../supabase/migrations/20261228170204_invoice_workflow_metadata.sql',import.meta.url),'utf8'))
    const a=await fixture()
    await db.query("update public.job_delivery_sheets set snapshot=snapshot||$2::jsonb where id=$1",[a.sheet,JSON.stringify({workflow_version:1,pricing:{lift_enabled:false,invoice_reference:'SO#1234567',invoice_buyer:'Test Buyer',invoice_cc:'buyer@example.test'}})])
    const f=await fact(a);assert.equal(f.invoice_reference,'SO#1234567');assert.equal(f.invoice_buyer,'Test Buyer');assert.equal(f.invoice_cc,'buyer@example.test');assert.equal(f.lift_enabled,false)
    assert.equal((await claim(a)).error,'job');assert.equal((await receipts(a)).length,0)
    await db.query("update public.job_delivery_sheets set snapshot=snapshot #- '{pricing,invoice_cc}' where id=$1",[a.sheet])
    assert.equal((await claim(a)).error,'job')
    await db.query("update ai_manager.finance_docs set body=body||$2::jsonb where id=$1",[a.doc,JSON.stringify({invoice_info:'Töö tõstukita\nTellimus: SO#1234567\nOstja: Test Buyer'})])
    assert.equal((await claim(a)).state,'sending')
  })

  await t.test('signed legacy approvals without the new marker remain valid', async () => {
    const a = await fixture(false), f = await fact(a)
    assert.equal(f.signed, true)
    assert.equal(f.without_signature, false)
    assert.equal((await claim(a)).state, 'sending')
    assert.deepEqual(await source(a), a.source)
  })

  await t.test('missing, malformed and uncompleted sources cannot become unsigned approvals', async () => {
    const changes = [
      "update public.job_delivery_sheets set snapshot=snapshot #- '{input,withoutSignature}' where id=$1",
      "update public.job_delivery_sheets set snapshot=jsonb_set(snapshot,'{input,withoutSignature}','false') where id=$1",
      "update public.job_delivery_sheets set snapshot=jsonb_set(snapshot,'{input,withoutSignature}','\"true\"') where id=$1",
      "update public.job_delivery_sheets set snapshot=jsonb_set(snapshot,'{input,signer}','\"Not empty\"') where id=$1",
      "update public.job_delivery_sheets set snapshot=snapshot #- '{input,signer}' where id=$1",
      "update public.job_delivery_sheets set signature='[[[0,0],[20,20]]]' where id=$1",
      "update public.job_delivery_sheets set signature='{}' where id=$1",
      "update public.job_delivery_sheets set signed_at=null where id=$1",
    ]
    for (const sql of changes) {
      const a = await fixture()
      await db.query(sql, [a.sheet])
      assert.equal((await fact(a)).without_signature, false, sql)
      assert.equal((await claim(a)).error, 'job', sql)
      assert.equal((await receipts(a)).length, 0)
    }
    const missing = await fixture()
    await db.query('delete from public.job_delivery_sheets where id=$1', [missing.sheet])
    assert.equal((await claim(missing)).error, 'job')
    const incomplete = await fixture()
    await db.query("update public.jobs set status='uus' where id=$1", [incomplete.job])
    assert.equal((await claim(incomplete)).error, 'job')
  })

  await t.test('approval marker, amount, version, actor and preview failure all prevent a new receipt', async () => {
    for (const marker of [false, 'true', null, 1]) {
      const a = await fixture()
      await db.query("update ai_manager.finance_docs set body=jsonb_set(body,'{delivery,without_signature}',$2) where id=$1", [a.doc, JSON.stringify(marker)])
      assert.equal((await claim(a)).error, 'job')
      assert.equal((await receipts(a)).length, 0)
    }
    for (const patch of [{ total: 9100 }, { version: 8 }, { sheet_id: randomUUID() }, { id: randomUUID() }, { actor: operator }, { actor: randomUUID() }, { token: randomUUID() }, { rev: 99 }]) {
      const a = await fixture()
      assert.ok((await claim(a, patch)).error)
      assert.equal((await receipts(a)).length, 0)
    }
    const changed = await fixture()
    await db.query('update public.job_invoices set amount_cents=9100 where job_id=$1', [changed.job])
    assert.equal((await claim(changed)).error, 'job')
    const inactive = await fixture()
    await db.query('update public.users set active=false where id=$1', [manager])
    try { assert.equal((await claim(inactive)).error, 'actor') }
    finally { await db.query('update public.users set active=true where id=$1', [manager]) }
    const expired = await fixture()
    await db.query("update ai_manager.finance_docs set expires=now()-interval '1 second' where id=$1", [expired.doc])
    assert.equal((await claim(expired)).error, 'expired')
    assert.equal((await receipts(expired)).length, 0)
  })

  async function existing() {
    const a = await fixture()
    await db.query("update ai_manager.finance_docs set state='unknown',challenge=null,expires=null where id=$1", [a.doc])
    await db.query("insert into public.job_invoice_delivery(job_id,state,method,invoice_number,remote_id,sheet_id,doc_id,confirmed_by,failure_stage) values($1,'unknown','email',$2,88,$3,$4,$5,'invoice_verify')", [a.job, a.number, a.sheet, a.doc, manager])
    return { ...a, params: { ...a.params, remote_id: 88, intent: 'repair' } }
  }

  await t.test('an uncertain unsigned receipt stays locked while recovery requires its own bound preview', async () => {
    const a = await existing(), before = await receipts(a)
    assert.equal((await claim(a)).error, 'job')
    assert.deepEqual(await receipts(a), before)
    const preview = await rpc('ek_invoice_existing', 'prepare', a.params)
    assert.ok(preview.challenge)
    assert.deepEqual(await receipts(a), before, 'a recovery preview cannot write to the invoice receipt')
    assert.equal((await rpc('ek_invoice_existing', 'claim', { ...a.params, token: randomUUID() })).error, 'expired')
    assert.equal((await rpc('ek_invoice_existing', 'claim', { ...a.params, token: preview.challenge })).rev, 2)
    assert.equal((await receipts(a))[0].state, 'repairing')
    assert.deepEqual(await source(a), a.source)
    assert.ok((await rpc('ek_invoice_existing', 'claim', { ...a.params, token: preview.challenge })).error)
  })

  await t.test('recovery also rejects unsigned provenance altered after preview', async () => {
    const a = await existing(), preview = await rpc('ek_invoice_existing', 'prepare', a.params)
    await db.query("update ai_manager.finance_docs set body=jsonb_set(body,'{delivery,without_signature}','false') where id=$1", [a.doc])
    assert.equal((await rpc('ek_invoice_existing', 'claim', { ...a.params, token: preview.challenge })).error, 'job')
    assert.equal((await receipts(a))[0].state, 'unknown')
  })
})
