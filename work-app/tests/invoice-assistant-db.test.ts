import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'

const migration = new URL('../supabase/migrations/20261215223000_invoice_assistant_tasks.sql', import.meta.url)
const owner = '7a526b14-5852-422c-8dcf-14afbc726fb1'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

test('Assistant invoice tasks retain the approved scope and require real delivery evidence', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema private;
    create schema ai_manager;
    create function private.current_app_role() returns text language sql stable as $$
      select current_setting('test.app_role',true)
    $$;
    create table public.users(id uuid primary key, role text, active boolean);
    create table public.jobs(id uuid primary key, status text, planned_date date, address text, object_name text);
    create table public.job_invoices(job_id uuid primary key references public.jobs(id), status text,
      invoice_number text, due_on date, issued_on date, version integer, amount_cents bigint, payer_name text);
    create table public.job_delivery_sheets(id uuid primary key, job_id uuid unique references public.jobs(id),
      sheet_number text, snapshot jsonb, signature jsonb, signed_at timestamptz);
    create table ai_manager.finance_docs(id uuid primary key, kind text, job_id uuid, state text, rev integer,
      body jsonb, challenge uuid, expires timestamptz, changed timestamptz default now(), remote_id bigint);
    create table public.job_invoice_delivery(job_id uuid primary key references public.job_invoices(job_id),
      state text not null check(state in ('sending','unknown','sent')), method text not null,
      invoice_number text not null, sent_at timestamptz, remote_id bigint,
      sheet_id uuid not null references public.job_delivery_sheets(id),
      doc_id uuid not null unique references ai_manager.finance_docs(id),
      confirmed_by uuid not null references public.users(id), confirmed_at timestamptz not null default now(),
      failure_stage text, failure_message text);
    alter table public.jobs enable row level security;
    create policy "Accessible jobs" on public.jobs for select to authenticated using (
      (select private.current_app_role())='manager' or
      ((select private.current_app_role())='operator' and status<>'tuhistatud')
    );
    grant usage on schema public,private,ai_manager to service_role;
    grant usage on schema public,private to authenticated;
    grant select on public.jobs to authenticated;
    grant all on all tables in schema public,ai_manager to service_role;
  `)
  await db.query('insert into public.users values($1,$2,true)', [owner, 'manager'])
  if (existsSync(migration)) await db.exec(readFileSync(migration, 'utf8'))
  const rpc = async (op: string, value: Record<string, unknown> = {}) =>
    (await db.query<{ result: any }>('select public.ek_invoice_assistant($1,$2::jsonb) as result', [op, JSON.stringify(value)])).rows[0].result
  const configure = (enabled: boolean) => rpc('configure', { actor: owner, enabled, trigger_reference: 'verified-dot-test-trigger' })
  let counter = 0
  async function fixture() {
    const job = randomUUID(), doc = randomUUID(), sheet = randomUUID(), token = randomUUID(), task = randomUUID()
    const secret = randomBytes(32).toString('hex'), tokenHash = digest(secret), sheetNumber = `2699${++counter}`
    const day = (await db.query<{ day: string, due: string }>("select to_char(now() at time zone 'Europe/Tallinn','YYYY-MM-DD') as day, to_char((now() at time zone 'Europe/Tallinn')+interval '7 days','YYYY-MM-DD') as due")).rows[0]
    const body = { number: `260${counter + 50}`, date: day.day, due: day.due, party: 'Näide OÜ', code: '12345678', address: '', basis: 'gross',
      note: `Saateleht ${sheetNumber} · ${day.day}`, client: '', template: '111',
      lines: [{ qty: '1', vat: '0', unit: 'kmpl', label: `Tõstukiteenus vastavalt saatelehele nr ${sheetNumber}`, price: '90,00', product: '1106764' }],
      delivery: { sheet_id: sheet, method: 'email', email: 'arved@example.test', code: '12345678' } }
    await db.query("insert into public.jobs values($1,'completed',$2,'Näite 1',null)", [job, day.day])
    await db.query("insert into public.job_invoices(job_id,status,version,amount_cents) values($1,'draft',7,9000)", [job])
    await db.query("insert into public.job_delivery_sheets values($1,$2,$3,$4,'[[[0,0],[20,20],[30,30]]]',now())", [sheet, job, sheetNumber,
      JSON.stringify({ total: 9000, input: { customer: 'Näide OÜ', registryCode: '12345678', email: 'arved@example.test', deliveryMethod: 'email' } })])
    await db.query("insert into ai_manager.finance_docs(id,kind,job_id,state,rev,body,challenge,expires) values($1,'sale',$2,'draft',3,$3,$4,now()+interval '3 minutes')", [doc, job, JSON.stringify(body), token])
    return { job, doc, sheet, token, task, secret, tokenHash, body, sheetNumber,
      enqueue: { actor: owner, job_id: job, id: doc, rev: 3, token, version: 7, sheet_id: sheet, task_id: task, token_hash: tokenHash },
      capability: { task_id: task, token_hash: tokenHash } }
  }
  type Attempt = Awaited<ReturnType<typeof fixture>>
  const rawTask = async (a: Attempt) => (await db.query<{ value: any }>('select to_jsonb(t) as value from public.job_invoice_assistant_tasks t where id=$1', [a.task])).rows[0]?.value
  const countTasks = async (job: string) => (await db.query<{ count: number }>('select count(*)::int as count from public.job_invoice_assistant_tasks where job_id=$1', [job])).rows[0].count
  async function insertPastTask(a: Attempt, state: 'queued' | 'running' = 'queued') {
    await db.query(`insert into public.job_invoice_assistant_tasks
      (id,job_id,doc_id,doc_rev,invoice_version,sheet_id,sheet_number,approved_sheet_hash,approved_body,amount_cents,site,requested_by,token_hash,requested_at,updated_at,expires_at,state,started_at)
      select $1,j.id,d.id,d.rev,i.version,s.id,s.sheet_number,
        encode(sha256(convert_to(jsonb_build_object('snapshot',s.snapshot,'signature',s.signature,'signed_at',extract(epoch from s.signed_at))::text,'UTF8')),'hex'),
        d.body,i.amount_cents,j.address,$2,$3,now()-interval '5 hours',now()-interval '5 hours',now()-interval '1 hour',$5,
        case when $5='running' then now()-interval '4 hours' end
      from public.jobs j join public.job_invoices i on i.job_id=j.id join public.job_delivery_sheets s on s.job_id=j.id
      join ai_manager.finance_docs d on d.job_id=j.id where j.id=$4`, [a.task, owner, a.tokenHash, a.job, state])
    await db.query('update ai_manager.finance_docs set challenge=null,expires=null where id=$1', [a.doc])
  }
  async function receipt(a: Attempt, sent = false, patch: Record<string, unknown> = {}) {
    const fields = { number: a.body.number, sheet: a.sheet, doc: a.doc, method: 'email', remote: sent ? 12345 : null, actor: owner, ...patch }
    await db.query(`insert into public.job_invoice_delivery(job_id,state,method,invoice_number,sent_at,remote_id,sheet_id,doc_id,confirmed_by)
      values($1,$2,$3,$4,case when $2='sent' then now() end,$5,$6,$7,$8)`, [a.job, sent ? 'sent' : 'unknown', fields.method, fields.number, fields.remote, fields.sheet, fields.doc, fields.actor])
    if (sent) {
      await db.query("update ai_manager.finance_docs set state='created',rev=rev+3,remote_id=$2 where id=$1", [a.doc, fields.remote])
      await db.query("update public.job_invoices set status='unpaid',invoice_number=$2,issued_on=$3,due_on=$4,payer_name=$5 where job_id=$1", [a.job, fields.number, a.body.date, a.body.due, a.body.party])
    }
  }

  await t.test('activation is off until the owner records the verified Dot trigger', async () => {
    const a = await fixture()
    assert.equal((await rpc('settings', { actor: owner })).enabled, false)
    assert.equal((await rpc('status', { actor: owner, job_id: a.job })).task, null)
    assert.equal((await rpc('enqueue', a.enqueue)).error, 'disabled')
    assert.equal((await rpc('configure', { actor: randomUUID(), enabled: true, trigger_reference: 'bad' })).error, 'actor')
    assert.equal((await rpc('configure', { actor: owner, enabled: true, trigger_reference: '' })).error, 'invalid')
    assert.equal((await configure(true)).enabled, true)
  })

  await t.test('mail-readiness probe is owner-issued, short-lived, and single-use without invoice authority', async () => {
    const probe = randomUUID(), hash = digest('probe-secret')
    assert.equal((await rpc('issue_probe', { actor: randomUUID(), probe_id: probe, token_hash: hash })).error, 'actor')
    const issued = await rpc('issue_probe', { actor: owner, probe_id: probe, token_hash: hash })
    assert.equal(issued.probe_id, probe)
    assert.ok(Date.parse(issued.expires_at) > Date.now())
    assert.ok(Date.parse(issued.expires_at) <= Date.now() + 10 * 60 * 1000)
    assert.ok(!JSON.stringify(issued).includes(hash))
    assert.equal((await rpc('probe', { probe_id: probe, token_hash: digest('wrong') })).valid, false)
    assert.equal((await rpc('probe', { probe_id: randomUUID(), token_hash: hash })).valid, false)
    assert.equal((await rpc('probe', { probe_id: probe, token_hash: hash, job_id: randomUUID(), result: 'sent' })).valid, true)
    assert.equal((await rpc('probe', { probe_id: probe, token_hash: hash })).valid, false)
    assert.equal((await db.query('select 1 from public.job_invoice_assistant_tasks')).rows.length, 0)
    assert.equal((await db.query('select 1 from public.job_invoice_delivery')).rows.length, 0)
  })

  await t.test('expired readiness proofs cannot be consumed or expose settings secrets', async () => {
    const probe = randomUUID(), hash = digest('expired-probe')
    await rpc('issue_probe', { actor: owner, probe_id: probe, token_hash: hash })
    await db.exec("update private.invoice_assistant_config set probe_expires=now()-interval '1 second'")
    assert.equal((await rpc('probe', { probe_id: probe, token_hash: hash })).valid, false)
    assert.equal((await db.query<{ probe_used: unknown }>('select probe_used from private.invoice_assistant_config')).rows[0].probe_used, null)
    assert.ok(!JSON.stringify(await rpc('settings', { actor: owner })).includes(hash))
  })

  await t.test('approval becomes one immutable queued task without an invoice or sent mark', async () => {
    const a = await fixture(), result = await rpc('enqueue', a.enqueue)
    assert.equal(result.created, true)
    assert.equal(result.task.state, 'queued')
    assert.equal(result.task.notification_state, 'pending')
    assert.equal(result.execution.actor, owner)
    assert.equal(result.execution.sheet_number, a.sheetNumber)
    assert.deepEqual(result.execution.approved_body, a.body)
    assert.equal(result.execution.amount_cents, 9000)
    assert.ok(!JSON.stringify(result).includes(a.tokenHash))
    assert.ok(!JSON.stringify(result).includes(a.token))
    const persisted = await rawTask(a)
    assert.equal(persisted.token_hash, a.tokenHash)
    assert.deepEqual(persisted.approved_body, a.body)
    const draft = (await db.query<{ challenge: string | null, expires: unknown, state: string, rev: number }>('select challenge,expires,state,rev from ai_manager.finance_docs where id=$1', [a.doc])).rows[0]
    assert.deepEqual(draft, { challenge: null, expires: null, state: 'draft', rev: 3 })
    assert.equal((await db.query('select 1 from public.job_invoice_delivery where job_id=$1', [a.job])).rows.length, 0)
    assert.equal((await db.query<{ status: string }>('select status from public.job_invoices where job_id=$1', [a.job])).rows[0].status, 'draft')
    await assert.rejects(db.query("update public.job_invoice_assistant_tasks set approved_body=jsonb_set(approved_body,'{party}','\"Someone else\"') where id=$1", [a.task]))
    await assert.rejects(db.query('update public.job_invoice_assistant_tasks set token_hash=$2 where id=$1', [a.task, digest('different')]))
  })

  await t.test('double clicks and repeated begin calls cannot queue or execute twice', async () => {
    const a = await fixture()
    const first = await rpc('enqueue', a.enqueue)
    const again = await rpc('enqueue', { ...a.enqueue, task_id: randomUUID(), token_hash: digest('new-token') })
    assert.equal(first.created, true)
    assert.equal(again.created, false)
    assert.equal(again.task.id, a.task)
    assert.equal(again.execution, undefined)
    assert.equal(await countTasks(a.job), 1)
    const claimed = await rpc('begin', a.capability)
    assert.equal(claimed.claimed, true)
    assert.equal(claimed.task.state, 'running')
    assert.deepEqual(claimed.execution.approved_body, a.body)
    const repeated = await rpc('begin', a.capability)
    assert.equal(repeated.claimed, false)
    assert.equal(repeated.execution, undefined)
  })

  await t.test('a different manager, inactive owner, stale version or expired preview cannot authorize work', async () => {
    const other = randomUUID()
    await db.query("insert into public.users values($1,'manager',true)", [other])
    for (const patch of [{ actor: other }, { version: 8 }, { rev: 4 }, { token: randomUUID() }, { sheet_id: randomUUID() }]) {
      const a = await fixture()
      assert.ok((await rpc('enqueue', { ...a.enqueue, ...patch })).error)
      assert.equal(await countTasks(a.job), 0)
    }
    const inactive = await fixture()
    await db.query('update public.users set active=false where id=$1', [owner])
    try { assert.equal((await rpc('enqueue', inactive.enqueue)).error, 'actor') }
    finally { await db.query('update public.users set active=true where id=$1', [owner]) }
    const expired = await fixture()
    await db.query("update ai_manager.finance_docs set expires=now()-interval '1 second' where id=$1", [expired.doc])
    assert.equal((await rpc('enqueue', expired.enqueue)).error, 'expired')
  })

  await t.test('unsigned or altered signed totals, recipient identity and item prices are rejected', async () => {
    const changes = [
      ["update public.job_delivery_sheets set signature='[]' where id=$1", 'sheet'],
      ["update public.job_delivery_sheets set snapshot=jsonb_set(snapshot,'{total}','9100') where id=$1", 'sheet'],
      ["update public.job_delivery_sheets set snapshot=jsonb_set(snapshot,'{input,withoutSignature}','true') where id=$1", 'sheet'],
      ["update public.job_invoices set amount_cents=9100 where job_id=$1", 'job'],
      ["update ai_manager.finance_docs set body=jsonb_set(body,'{party}','\"Teine OÜ\"') where id=$1", 'doc'],
      ["update ai_manager.finance_docs set body=jsonb_set(body,'{lines,0,price}','\"91,00\"') where id=$1", 'doc'],
      ["update ai_manager.finance_docs set body=jsonb_set(body,'{delivery,code}','\"87654321\"') where id=$1", 'doc'],
      ["update ai_manager.finance_docs set body=body #- '{delivery,method}' where id=$1", 'doc'],
    ] as const
    for (const [sql, key] of changes) {
      const a = await fixture()
      await db.query(sql, [a[key]])
      assert.ok((await rpc('enqueue', a.enqueue)).error, sql)
      assert.equal(await countTasks(a.job), 0)
    }
  })

  await t.test('unknown prior delivery remains locked and is never deleted or replaced', async () => {
    const a = await fixture()
    await receipt(a)
    assert.equal((await rpc('enqueue', a.enqueue)).error, 'receipt')
    assert.equal(await countTasks(a.job), 0)
    assert.equal((await db.query<{ state: string }>('select state from public.job_invoice_delivery where job_id=$1', [a.job])).rows[0].state, 'unknown')
  })

  await t.test('wrong or expired capability reveals no private task body and never claims it', async () => {
    const a = await fixture()
    await rpc('enqueue', a.enqueue)
    for (const op of ['capabilities', 'begin', 'finish']) {
      const value = await rpc(op, { ...a.capability, token_hash: digest('wrong') })
      assert.equal(value.error, 'token')
      assert.equal(value.task, undefined)
      assert.equal(value.execution, undefined)
    }
    const preview = await rpc('capabilities', a.capability)
    assert.deepEqual(preview.execution.approved_body, a.body)
    assert.equal((await rawTask(a)).state, 'queued')
    const expired = await fixture()
    await insertPastTask(expired)
    for (const op of ['capabilities', 'begin']) {
      const value = await rpc(op, expired.capability)
      assert.equal(value.error, 'expired')
      assert.equal(value.execution, undefined)
    }
  })

  await t.test('owner status expires only unclaimed tasks without any invoice delivery attempt', async () => {
    const queued = await fixture()
    await insertPastTask(queued)
    const expired = await rpc('status', { actor: owner, job_id: queued.job })
    assert.equal(expired.task.state, 'failed')
    assert.match(expired.task.failure_message, /aegus/)
    assert.equal(expired.receipt, null)
    assert.equal((await rpc('enqueue', { ...queued.enqueue, task_id: randomUUID() })).error, 'expired')
    const running = await fixture()
    await insertPastTask(running, 'running')
    assert.equal((await rpc('status', { actor: owner, job_id: running.job })).task.state, 'running')
    const uncertain = await fixture()
    await insertPastTask(uncertain)
    await receipt(uncertain)
    const uncertainStatus = await rpc('status', { actor: owner, job_id: uncertain.job })
    assert.equal(uncertainStatus.task.state, 'queued')
    assert.equal(uncertainStatus.receipt.state, 'unknown')
  })

  await t.test('begin rechecks the signed sheet, invoice version, draft snapshot and current owner role', async () => {
    const changes = [
      ["update public.job_delivery_sheets set signature='[[[1,2],[3,4]]]' where id=$1", 'sheet'],
      ["update public.job_invoices set version=version+1 where job_id=$1", 'job'],
      ["update ai_manager.finance_docs set body=jsonb_set(body,'{delivery,email}','\"changed@example.test\"') where id=$1", 'doc'],
    ] as const
    for (const [sql, key] of changes) {
      const a = await fixture()
      await rpc('enqueue', a.enqueue)
      await db.query(sql, [a[key]])
      assert.ok((await rpc('begin', a.capability)).error)
      assert.equal((await rawTask(a)).state, 'failed')
      assert.match((await rawTask(a)).failure_message, /muutusid/)
    }
    const alreadyUncertain = await fixture()
    await rpc('enqueue', alreadyUncertain.enqueue)
    await db.query("update ai_manager.finance_docs set state='unknown',remote_id=12345 where id=$1", [alreadyUncertain.doc])
    assert.equal((await rpc('begin', alreadyUncertain.capability)).error, 'changed')
    assert.equal((await rawTask(alreadyUncertain)).state, 'queued')
    assert.equal((await rpc('enqueue', { ...alreadyUncertain.enqueue, task_id: randomUUID() })).created, false)
    const a = await fixture()
    await rpc('enqueue', a.enqueue)
    await db.query('update public.users set active=false where id=$1', [owner])
    try { assert.equal((await rpc('begin', a.capability)).error, 'actor') }
    finally { await db.query('update public.users set active=true where id=$1', [owner]) }
    await configure(false)
    try { assert.equal((await rpc('begin', a.capability)).error, 'disabled') }
    finally { await configure(true) }
  })

  await t.test('mail notification is never treated as invoice delivery', async () => {
    const a = await fixture()
    await rpc('enqueue', a.enqueue)
    const sent = await rpc('notified', { task_id: a.task, message_id: 'gmail_message_123' })
    assert.equal(sent.task.notification_state, 'sent')
    assert.equal(sent.task.state, 'queued')
    assert.equal((await rpc('notified', { task_id: a.task, message_id: 'gmail_message_123' })).task.id, a.task)
    assert.equal((await rpc('notified', { task_id: a.task, message_id: 'different_message' })).error, 'conflict')
    assert.equal((await db.query('select 1 from public.job_invoice_delivery where job_id=$1', [a.job])).rows.length, 0)
    assert.equal((await rpc('finish', { ...a.capability, result: 'sent' })).error, 'state')
  })

  await t.test('unknown notification stays queued; known failure allows only a newly approved attempt', async () => {
    const unknown = await fixture()
    await rpc('enqueue', unknown.enqueue)
    const u = await rpc('notify_failed', { task_id: unknown.task, state: 'unknown', failure_message: 'Mail response was lost.' })
    assert.equal(u.task.state, 'queued')
    assert.equal(u.task.notification_state, 'unknown')
    assert.equal((await rpc('enqueue', { ...unknown.enqueue, task_id: randomUUID() })).created, false)
    const known = await fixture()
    await rpc('enqueue', known.enqueue)
    const f = await rpc('notify_failed', { task_id: known.task, state: 'failed', failure_message: 'Mail permission is missing.' })
    assert.equal(f.task.state, 'failed')
    assert.equal(f.task.notification_state, 'failed')
    assert.equal((await rpc('enqueue', { ...known.enqueue, task_id: randomUUID() })).error, 'expired')
    const newPreview = randomUUID()
    await db.query("update ai_manager.finance_docs set challenge=$2,expires=now()+interval '3 minutes' where id=$1", [known.doc, newPreview])
    const retry = await rpc('enqueue', { ...known.enqueue, task_id: randomUUID(), token: newPreview, token_hash: digest('fresh-secret') })
    assert.equal(retry.created, true)
    assert.equal(await countTasks(known.job), 2)
  })

  await t.test('claimed task cannot claim completion without a matching verified invoice receipt', async () => {
    const a = await fixture()
    await rpc('enqueue', a.enqueue)
    await rpc('begin', a.capability)
    const result = await rpc('finish', { ...a.capability, result: 'sent', remote_id: 9999, sent_at: new Date().toISOString() })
    assert.equal(result.task.state, 'failed')
    assert.equal(result.task.completed_at, null)
    assert.equal((await db.query('select 1 from public.job_invoice_delivery where job_id=$1', [a.job])).rows.length, 0)
    const uncertain = await fixture()
    await rpc('enqueue', uncertain.enqueue)
    await rpc('begin', uncertain.capability)
    await receipt(uncertain)
    assert.equal((await rpc('finish', uncertain.capability)).task.state, 'unknown')
    assert.equal((await rpc('enqueue', { ...uncertain.enqueue, task_id: randomUUID() })).created, false)
  })

  await t.test('real matched delivery completes the task, with changed allocated number permitted', async () => {
    const a = await fixture()
    await rpc('enqueue', a.enqueue)
    await rpc('begin', a.capability)
    const allocatedNumber = '26988'
    await db.query("update ai_manager.finance_docs set body=jsonb_set(jsonb_set(body,'{number}',to_jsonb($2::text)),'{client}','\"12345\"') where id=$1", [a.doc, allocatedNumber])
    await receipt(a, true, { number: allocatedNumber })
    const completed = await rpc('finish', a.capability)
    assert.equal(completed.task.state, 'completed')
    assert.ok(completed.task.completed_at)
    assert.equal(completed.task.failure_message, null)
    assert.deepEqual((await rpc('finish', { ...a.capability, result: 'unknown', failure_message: 'Late failure' })).task, completed.task)
    assert.equal((await rpc('enqueue', { ...a.enqueue, task_id: randomUUID() })).created, false)
  })

  await t.test('a sent-looking receipt with wrong amount, zero remote ID or mismatched payer is not completion', async () => {
    for (const patch of ['amount', 'remote', 'payer']) {
      const a = await fixture()
      await rpc('enqueue', a.enqueue)
      await rpc('begin', a.capability)
      await receipt(a, true, patch === 'remote' ? { remote: 0 } : {})
      if (patch === 'amount') await db.query('update public.job_invoices set amount_cents=1 where job_id=$1', [a.job])
      if (patch === 'payer') await db.query("update ai_manager.finance_docs set body=jsonb_set(body,'{party}','\"Different company\"') where id=$1", [a.doc])
      assert.equal((await rpc('finish', a.capability)).task.state, 'unknown')
    }
  })

  await t.test('browser roles can only read safe status columns for accessible jobs', async () => {
    const a = await fixture()
    await db.exec('set role service_role')
    try { assert.equal((await rpc('enqueue', a.enqueue)).created, true) }
    finally { await db.exec('reset role') }
    await db.exec("set role authenticated; set test.app_role='manager'")
    try {
      assert.equal((await db.query<{ state: string }>('select state from public.job_invoice_assistant_tasks where id=$1', [a.task])).rows[0].state, 'queued')
      await assert.rejects(db.query('select token_hash from public.job_invoice_assistant_tasks where id=$1', [a.task]), { code: '42501' })
      await assert.rejects(db.query('select approved_body from public.job_invoice_assistant_tasks where id=$1', [a.task]), { code: '42501' })
      await assert.rejects(db.query("update public.job_invoice_assistant_tasks set state='completed' where id=$1", [a.task]), { code: '42501' })
      await assert.rejects(rpc('begin', a.capability), { code: '42501' })
      await db.exec("set test.app_role='operator'")
      assert.equal((await db.query('select id from public.job_invoice_assistant_tasks where id=$1', [a.task])).rows.length, 1)
      await db.exec("set test.app_role='inactive'")
      assert.equal((await db.query('select id from public.job_invoice_assistant_tasks where id=$1', [a.task])).rows.length, 0)
    } finally { await db.exec('reset role') }
    await db.exec('set role anon')
    try {
      await assert.rejects(db.query('select id from public.job_invoice_assistant_tasks'), { code: '42501' })
      await assert.rejects(rpc('settings', { actor: owner }), { code: '42501' })
    } finally { await db.exec('reset role') }
  })
})
