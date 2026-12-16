import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, finance, FinanceError, settings, payload } from './finance.js';
import { iso, plus } from './ledger.js';

const owner = '7a526b14-5852-422c-8dcf-14afbc726fb1';
const jobId = '11111111-1111-4111-8111-111111111111';
const sheetId = 'f7f114f9-c720-4ff7-ac20-f46dd514ff5b';
const docId = '22222222-2222-4222-8222-222222222222';
const challenge = '63175435-aafa-40ab-87e1-a66513c67edc';
const testPassword = 'fixture-password-not-a-real-credential';
const testPublic = 'fixturepublicvalue0123456789';
const values = {
  RIK_API_KEY: `ApiKey ID: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\nApiKey public value: ${testPublic}\nPassword: ${testPassword}`,
  FIXIE_URL: 'https://fixture-user:fixture-proxy-password@fixture.usefixie.com',
  FIXIE_IPS: '192.0.2.1 192.0.2.2',
};
const env = key => values[key];

test('the dedicated invoice service rejects unrelated operations before database or model access', async () => {
  for (const op of ['fin_list', 'fin_save', 'fin_archive', 'fin_history', 'fin_ai', 'fin_read', 'fin_prepare', 'fin_commit']) {
    let calls = 0;
    await assert.rejects(finance({op, job_id: jobId, id: docId, rev: 1}, {
      env, actor: owner,
      rpc: async () => { calls++; throw new Error('Unrelated database access'); },
      ai: async () => { calls++; throw new Error('Unexpected model access'); },
      aiReady: true,
    }));
    assert.equal(calls, 0, op);
  }
});

function stubHttp(t, makeResponse) {
  const previous = globalThis.Deno;
  globalThis.Deno = { createHttpClient: () => ({ close() {} }) };
  t.after(() => { if (previous === undefined) delete globalThis.Deno; else globalThis.Deno = previous; });
  t.mock.method(globalThis, 'fetch', async (url, options) => makeResponse(url, options));
}

function scenario({ failStage, errorFactory, existingClient = false, invalidTemplate = false } = {}) {
  const day = iso(), number = day.slice(2, 4) + '044';
  const fact = {
    signed: true, sheet_id: sheetId, sheet: '26010', customer: 'Näide OÜ',
    status: 'draft', delivery: null, total: 10500, amount_cents: 10500, job_id: jobId,
    method: 'later', code: '', email: '', workday: day, version: 3,
  };
  const doc = {
    id: docId, rev: 2, kind: 'sale', state: 'draft', job_id: jobId,
    body: {
      date: day, due: plus(day, 7), number, party: 'Näide OÜ', code: '12345678',
      address: '', basis: 'gross', note: 'Saateleht 26010', client: existingClient ? '77' : '',
      template: invalidTemplate ? '' : '111',
      lines: [{ qty: '1', vat: '0', unit: 'kmpl', label: 'Tõstukiteenus vastavalt saatelehele nr 26010', price: '105,00', product: '1106764' }],
      delivery: { method: 'email', email: 'recipient@example.test', code: '12345678', sheet_id: sheetId },
    },
  };
  const input = { op: 'fin_send', job_id: jobId, confirm: true, id: docId, rev: 2, token: challenge, version: 3, sheet_id: sheetId };
  const client = { id: 77, code: '12345678', name: 'Näide OÜ', is_client: true, is_deleted: false };
  const remoteCalls = [], clientPosts = [], finishes = [];
  let registered = false;
  const rpc = async (name, { p_op, p }) => {
    assert.equal(name, 'ek_dispatch');
    assert.equal(p.job_id, jobId);
    if (p_op === 'view') return { fact: structuredClone(fact), doc: structuredClone(doc) };
    if (p_op === 'claim') return { id: docId, rev: 3 };
    if (p_op === 'finish') {
      finishes.push(structuredClone(p));
      Object.assign(fact, { delivery: p.result, sent: p.result === 'sent' ? '2026-12-15T16:08:24Z' : null, method: 'email', failure_stage: p.failure_stage, failure_message: p.failure_message });
      return { id: docId, state: p.result === 'sent' ? 'created' : 'unknown' };
    }
    assert.fail(`Unexpected database operation ${p_op}`);
  };
  const transport = async (cfg, path, method = 'GET', body) => {
    remoteCalls.push({ path, method });
    if (path === 'clients' && method === 'POST') clientPosts.push(structuredClone(body));
    const stage = path === 'clients' && method === 'POST' ? 'client_create'
      : path === 'clients/77' && !existingClient ? 'client_verify'
      : path === 'sale_invoices' && method === 'POST' ? 'invoice_create'
      : path === 'sale_invoices/88' ? registered ? 'registration_verify' : 'invoice_verify'
      : path.endsWith('/register') ? 'invoice_register'
      : path.endsWith('/delivery_options') ? 'delivery_options'
      : path.endsWith('/deliver') ? 'invoice_deliver' : null;
    if (stage === failStage) {
      if (errorFactory) throw await errorFactory(cfg, path, method, body);
      throw new Error('Private upstream detail: Authorization: Bearer do-not-log-this-token');
    }
    if (path === 'clients' && method === 'GET') return { items: existingClient ? [client] : [], total_pages: existingClient ? 1 : 0, current_page: 1 };
    if (path === 'sale_invoices' && method === 'GET') return { items: [{ id: 5, number: day.slice(2, 4) + '043', create_date: '2000-01-01', clients_id: 999, gross_price: 10 }], total_pages: 1, current_page: 1 };
    if (path === 'clients' && method === 'POST') return { code: 0, created_object_id: 77, messages: ['OK'] };
    if (path === 'clients/77') return client;
    if (path === 'sale_invoices' && method === 'POST') return { code: 0, created_object_id: 88, messages: ['OK'] };
    if (path === 'sale_invoices/88') return {
      id: 88, clients_id: 77, cl_currencies_id: 'EUR', gross_price: 105, net_price: 105,
      number, create_date: day, term_days: 7, status: registered ? 'CONFIRMED' : 'PROJECT', deliveries: [],
      items: [{ amount:1,unit:'kmpl',unit_net_price:105,total_net_price:105,vat_rate:0,vat_amount:0,products_id: 1106764, custom_title: 'Tõstukiteenus vastavalt saatelehele nr 26010' }],
    };
    if (path === 'sale_invoices/88/register') { registered = true; return { code: 0, messages: ['OK'] }; }
    if (path === 'sale_invoices/88/delivery_options') return { can_send_email: true, can_send_einvoice: false };
    if (path === 'sale_invoices/88/deliver') return { code: 0, messages: ['OK'] };
    assert.fail(`Unexpected remote operation ${method} ${path}`);
  };
  return { input, ctx: { env, rpc, actor: owner, transport }, remoteCalls, clientPosts, finishes };
}

test('connect retains the documented RIK validation message and HTTP/API codes on a rejected POST', async t => {
  stubHttp(t, () => Response.json({ code: 101, messages: ['Required field not filled: is_juridical_entity'] }, { status: 400 }));
  await assert.rejects(connect(settings(env), 'clients', 'POST', { name: 'Fixture' }), error => {
    assert.ok(error instanceof FinanceError);
    assert.match(error.message, /HTTP 400/);
    assert.match(error.message, /101/);
    assert.match(error.message, /Required field not filled: is_juridical_entity/);
    return true;
  });
});

test('connect excludes raw payloads and credentials and bounds retained API messages', async t => {
  stubHttp(t, () => Response.json({ code: 101, messages: [
    `Invalid field; ${testPassword}; ${testPublic}; fixture-proxy-password; Authorization: Bearer hidden-session-token`,
    'Validation detail '.repeat(1000),
  ], request_payload: 'RAW_PAYLOAD_MUST_NOT_BE_RECORDED' }, { status: 409 }));
  await assert.rejects(connect(settings(env), 'clients', 'POST', {}), error => {
    assert.ok(error instanceof FinanceError);
    assert.ok(error.message.length <= 500);
    for (const secret of [testPassword, testPublic, 'fixture-proxy-password', 'hidden-session-token', 'RAW_PAYLOAD_MUST_NOT_BE_RECORDED']) assert.ok(!error.message.includes(secret));
    assert.match(error.message, /101/);
    return true;
  });
});

test('client rejection persists its exact stage and safe RIK diagnostic and returns it in the receipt', async t => {
  stubHttp(t, () => Response.json({ code: 101, messages: ['Required field not filled: is_juridical_entity'] }, { status: 400 }));
  const run = scenario({ failStage: 'client_create', errorFactory: async (cfg, path, method, body) => {
    try { await connect(cfg, path, method, body); } catch (error) { return error; }
    assert.fail('Expected a rejected RIK response');
  } });
  const result = await finance(run.input, run.ctx);
  assert.equal(result.receipt.state, 'unknown');
  assert.equal(result.receipt.failure_stage, 'client_create');
  assert.match(result.receipt.failure_message, /HTTP 400/);
  assert.match(result.receipt.failure_message, /is_juridical_entity/);
  assert.equal(run.finishes.length, 1);
  assert.equal(run.finishes[0].failure_stage, 'client_create');
  assert.equal(run.finishes[0].failure_message, result.receipt.failure_message);
  assert.equal(run.finishes[0].remote_id, null);
  assert.deepEqual(run.remoteCalls.filter(call => call.method !== 'GET'), [{ path: 'clients', method: 'POST' }]);
  const count = run.remoteCalls.length;
  const repeated = await finance(run.input, run.ctx);
  assert.equal(repeated.receipt.failure_stage, 'client_create');
  assert.equal(repeated.receipt.failure_message, result.receipt.failure_message);
  assert.equal(run.remoteCalls.length, count, 'an unknown receipt must not retry a remote write');
});

for (const stage of ['client_verify', 'invoice_create', 'invoice_verify', 'invoice_register', 'registration_verify', 'delivery_options', 'invoice_deliver']) {
  test(`a ${stage} failure is recorded without exposing arbitrary exception messages`, async () => {
    const run = scenario({ failStage: stage });
    const result = await finance(run.input, run.ctx);
    assert.equal(result.receipt.state, 'unknown');
    assert.equal(run.finishes[0].failure_stage, stage);
    assert.equal(result.receipt.failure_stage, stage);
    assert.ok(typeof result.receipt.failure_message === 'string' && result.receipt.failure_message.length > 0 && result.receipt.failure_message.length <= 500);
    assert.ok(!result.receipt.failure_message.includes('do-not-log-this-token'));
    assert.ok(!result.receipt.failure_message.includes('Private upstream detail'));
    assert.equal(run.finishes[0].remote_id, ['client_verify', 'invoice_create'].includes(stage) ? null : 88);
  });
}

test('local invoice preparation failure is recorded before any sales-invoice write', async () => {
  const run = scenario({ invalidTemplate: true, existingClient: true });
  const result = await finance(run.input, run.ctx);
  assert.equal(result.receipt.state, 'unknown');
  assert.equal(result.receipt.failure_stage, 'invoice_prepare');
  assert.equal(run.finishes[0].failure_stage, 'invoice_prepare');
  assert.equal(run.finishes[0].remote_id, null);
  assert.ok(!run.remoteCalls.some(call => call.method !== 'GET'));
});

test('new company client creation declares juridical identity and preserves the approved recipient', async () => {
  const run = scenario();
  const result = await finance(run.input, run.ctx);
  assert.equal(result.receipt.state, 'sent');
  assert.deepEqual(run.clientPosts, [{
    is_client: true, is_supplier: false, is_member: false,
    is_juridical_entity: true, is_physical_entity: false,
    name: 'Näide OÜ', code: '12345678', cl_code_country: 'EST', cl_invoice_country: 'EST',
    send_invoice_to_email: true, send_invoice_to_accounting_email: false,
    email: 'recipient@example.test',
  }]);
});

test('successful send persists and returns no failure diagnostics', async () => {
  const run = scenario();
  const result = await finance(run.input, run.ctx);
  assert.equal(result.receipt.state, 'sent');
  assert.ok(result.receipt.sent_at);
  assert.equal(run.finishes[0].remote_id, 88);
  assert.equal(run.finishes[0].failure_stage, null);
  assert.equal(run.finishes[0].failure_message, null);
  assert.equal(result.receipt.failure_stage, null);
  assert.equal(result.receipt.failure_message, null);
});

test('reviewing an uncertain delivery is an owner-only read and never clears the lock', async () => {
  const run=scenario({failStage:'client_create'});
  await finance(run.input,run.ctx);
  const review={op:'fin_review',job_id:jobId};
  const calls=run.remoteCalls.length;
  await assert.rejects(finance({...review,confirm:true},run.ctx));
  await assert.rejects(finance(review,{...run.ctx,actor:jobId}));
  assert.equal(run.remoteCalls.length,calls);
  const report=await finance(review,run.ctx);
  assert.match(report.review,/vastet ei leitud/);
  assert.ok(run.remoteCalls.slice(calls).every(x=>x.method==='GET'));
  assert.equal((await finance(run.input,run.ctx)).receipt.state,'unknown');
  assert.equal(run.finishes.length,1);
});

test('review flags possible duplicate even when only the amount matches the list', async () => {
  const run=scenario({failStage:'client_create'});
  await finance(run.input,run.ctx);
  const review={op:'fin_review',job_id:jobId};
  const result=await finance(review,{...run.ctx,transport:async(_,path,method)=>{
    assert.equal(method,'GET');
    if(path==='clients')return {items:[],total_pages:0};
    if(path==='sale_invoices')return {items:[{id:7,number:'OTHER',gross_price:105,create_date:iso()}],current_page:1,total_pages:1};
    assert.equal(path,'sale_invoices/7');
    return {number:'OTHER',items:[{custom_title:'Saateleht 26010'}]};
  }});
  assert.match(result.review,/OTHER \(saateleht, summa\)/);
  assert.equal(run.finishes.length,1);
});

test('never report success if a delivery receipt cannot be read back', async () => {
  const run=scenario();
  const rpc=run.ctx.rpc;
  run.ctx.rpc=async(name,args)=>{
    const result=await rpc(name,args);
    if(args.p_op==='view'&&run.finishes.length)result.fact.sent=null;
    return result;
  };
  await assert.rejects(finance(run.input,run.ctx),/Saatmiskinnitust/);
  assert.equal(run.finishes.length,1);
});

test('sales send a positive writable unit price, never calculated total fields', async()=>{
  const run=scenario();
  const orig=run.ctx.transport;
  let sent;
  run.ctx.transport=async(cfg,path,method,body)=>{
    if(path==='sale_invoices'&&method==='POST')sent=structuredClone(body);
    return orig(cfg,path,method,body);
  };
  assert.equal((await finance(run.input,run.ctx)).receipt.state,'sent');
  assert.equal(sent.items[0].unit_net_price,105);
  assert.equal(sent.items[0].amount,1);
  assert.equal(sent.items[0].vat_rate,0);
  assert.ok(!('total_net_price' in sent.items[0]));
  assert.ok(!('gross_price' in sent));
});

test('sales price preserves cents and rejects zero before a create',async()=>{
  const run=scenario();
  const {doc}=await run.ctx.rpc('ek_dispatch',{p_op:'view',p:{job_id:jobId}});
  doc.body.client='77';
  for(const price of [1,9000,10500,13847,123456]){
    doc.body.lines[0].price=(price/100).toFixed(2);
    assert.equal(payload(doc).items[0].unit_net_price,price/100);
  }
  doc.body.lines[0].price='0';
  assert.throws(()=>payload(doc));
});
for(const field of ['gross_price','net_price','unit_net_price','total_net_price','amount','vat_rate','vat_amount','deliveries']){
  test('a mismatch in '+field+' blocks registration and delivery',async()=>{
    const run=scenario();
    const orig=run.ctx.transport;
    run.ctx.transport=async(cfg,path,method,body)=>{
      const result=await orig(cfg,path,method,body);
      if(path==='sale_invoices/88'){
        const target=Object.hasOwn(result,field)?result:result.items[0];
        target[field]=field==='deliveries'?[{}]:field.startsWith('vat')?1:0;
      }
      return result;
    };
    assert.equal((await finance(run.input,run.ctx)).receipt.failure_stage,'invoice_verify');
    assert.equal(run.remoteCalls.filter(c=>c.method==='PATCH').length,0);
  });
}
