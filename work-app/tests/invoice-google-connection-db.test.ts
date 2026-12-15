import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const migration = new URL('../supabase/migrations/20261215233000_invoice_google_connection.sql', import.meta.url)

test('invoice Gmail credentials have one separate service-only Vault entry', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  // These are fake values in a local Vault interface stub. The live Vault's
  // encryption implementation and real credentials are not read by these tests.
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema vault;
    create table vault.secrets (
      id uuid primary key default gen_random_uuid(),
      name text,
      secret text not null,
      description text not null default '',
      updated_at timestamptz not null default clock_timestamp()
    );
    create unique index secrets_name_idx on vault.secrets(name) where name is not null;
    create view vault.decrypted_secrets as select id,name,secret as decrypted_secret from vault.secrets;
    create function vault.create_secret(new_secret text,new_name text default null,new_description text default '',new_key_id uuid default null)
      returns uuid language plpgsql security definer set search_path='' as $$
      declare created uuid;
      begin
        insert into vault.secrets(secret,name,description) values(new_secret,new_name,new_description) returning id into created;
        return created;
      end;
    $$;
    create function vault.update_secret(secret_id uuid,new_secret text default null,new_name text default null,new_description text default null,new_key_id uuid default null)
      returns void language plpgsql security definer set search_path='' as $$
      begin
        update vault.secrets set secret=coalesce(new_secret,secret),name=coalesce(new_name,name),
          description=coalesce(new_description,description),updated_at=clock_timestamp() where id=secret_id;
      end;
    $$;
    revoke all on schema vault from public,anon,authenticated,service_role;
    revoke all on all tables in schema vault from public,anon,authenticated,service_role;
    revoke all on all functions in schema vault from public,anon,authenticated,service_role;
    insert into vault.secrets(name,secret) values('ek_ai_google_refresh','fake-legacy-token-stays-private');
    grant usage on schema public to anon,authenticated,service_role;
  `)
  if (existsSync(migration)) await db.exec(readFileSync(migration, 'utf8'))
  const read = async () => (await db.query<{ value: string | null }>('select public.ek_invoice_google_token() as value')).rows[0].value
  const write = async (value: string) => (await db.query<{ value: string }>('select public.ek_invoice_google_token($1) as value', [value])).rows[0].value
  const stored = async () => (await db.query<{ id: string, name: string, secret: string, updated_at: string }>("select id,name,secret,updated_at::text from vault.secrets where name='ek_invoice_google_refresh'")).rows[0]
  const service = async <T,>(callback: () => Promise<T>) => {
    await db.exec('set role service_role')
    try { return await callback() }
    finally { await db.exec('reset role') }
  }

  await t.test('missing new connection returns null and never falls back to the old AI credential', async () => {
    assert.equal(await service(read), null)
    assert.equal((await db.query("select name from vault.secrets where name='ek_invoice_google_refresh'")).rows.length, 0)
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from vault.secrets')).rows[0].count, 1)
  })

  await t.test('an authenticated service write returns only saved; reads return the new token', async () => {
    const token = 'fake-new-token:+/._~=#'
    assert.equal(await service(() => write(token)), 'saved')
    assert.equal(await service(read), token)
    const value = await stored()
    assert.equal(value.name, 'ek_invoice_google_refresh')
    assert.equal(value.secret, token)
  })

  await t.test('repeated writes update one row and do not touch the former AI credential', async () => {
    const first = await stored()
    for (const token of ['fake-replacement-one', 'fake-replacement-two', 'fake-replacement-three']) {
      assert.equal(await service(() => write(token)), 'saved')
      assert.equal((await stored()).id, first.id)
    }
    assert.equal((await db.query<{ count: number }>('select count(*)::int as count from vault.secrets')).rows[0].count, 2)
    assert.equal((await db.query<{ secret: string }>("select secret from vault.secrets where name='ek_ai_google_refresh'")).rows[0].secret, 'fake-legacy-token-stays-private')
  })

  await t.test('reads do not mutate the credential or its metadata', async () => {
    const before = await stored()
    assert.equal(await service(read), before.secret)
    assert.equal(await service(read), before.secret)
    assert.deepEqual(await stored(), before)
  })

  await t.test('empty, short, oversized, whitespace and control-character values fail without overwriting or echoing', async () => {
    const before = await stored()
    for (const invalid of ['', 'abc', '    ', ' fake-token', 'fake-token ', 'fake token', 'fake\ttoken', 'fake\ntoken', 'fake\rtoken', 'fake\u007ftoken', 'võlts-token', 'z'.repeat(8193)]) {
      await assert.rejects(service(() => write(invalid)), (error: any) => {
        assert.equal(error.code, '22023')
        assert.equal(error.message, 'Invalid Google refresh token.')
        return true
      })
      assert.deepEqual(await stored(), before)
    }
  })

  await t.test('opaque ASCII tokens are preserved exactly at both supported length boundaries', async () => {
    for (const valid of ['abcd', 'x'.repeat(8192)]) {
      assert.equal(await service(() => write(valid)), 'saved')
      assert.equal(await service(read), valid)
    }
  })

  await t.test('browser and anonymous roles cannot read or write credentials through the RPC or Vault', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`)
      try {
        await assert.rejects(read(), { code: '42501' })
        await assert.rejects(write('fake-unauthorized-change'), { code: '42501' })
        await assert.rejects(db.query('select decrypted_secret from vault.decrypted_secrets'), { code: '42501' })
      } finally { await db.exec('reset role') }
    }
    await db.exec('set role service_role')
    try {
      await assert.rejects(db.query('select decrypted_secret from vault.decrypted_secrets'), { code: '42501' })
      assert.equal((await read())?.length, 8192)
    } finally { await db.exec('reset role') }
  })
})
