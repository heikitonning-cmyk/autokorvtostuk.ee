import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistantWorker } from './worker-handler.js';
import { taskTokenHash } from './assistant.js';

const root='https://example.supabase.co';
const origin='https://app.autokorvtostuk.ee';
const endpoint=root+'/functions/v1/invoice-assistant';
const owner='7a526b14-5852-422c-8dcf-14afbc726fb1';
const taskId='11111111-1111-4111-8111-111111111111';
const job='22222222-2222-4222-8222-222222222222';
const doc='33333333-3333-4333-8333-333333333333';
const sheet='44444444-4444-4444-8444-444444444444';
const token='a'.repeat(43);
const approved={date:'2026-12-15',due:'2026-12-22',party:'Näide OÜ',code:'12345678',number:'26999',client:'',basis:'gross',template:'111',note:'Saateleht 26990',lines:[{qty:'1',unit:'kmpl',price:'105,00',vat:'0',label:'Tõstukiteenus vastavalt saatelehele nr 26990',product:'1106764'}],delivery:{method:'email',email:'billing@example.com',code:'12345678',sheet_id:sheet}};

async function setup({runTask,claimed=true,storageError=false,environment={}}={}){
  const expectedHash=await taskTokenHash(token);
  const calls=[],financeCalls=[];
  let state='queued',sent=false;
  const execution={actor:owner,job_id:job,doc_id:doc,doc_rev:1,version:3,sheet_id:sheet,amount_cents:10500,approved_body:approved,site:'Näidise 1',sheet_number:'26990'};
  const env=name=>({SUPABASE_URL:root,SUPABASE_SERVICE_ROLE_KEY:'server-secret',...environment})[name];
  const fetchImpl=async(url,init)=>{
    calls.push({url,init});
    if(storageError)throw new Error('server-secret private internal detail');
    const name=String(url).split('/').at(-1);
    const args=JSON.parse(init.body);
    if(name==='ek_invoice_assistant'){
      if(args.p?.task_id!==taskId||args.p?.token_hash!==expectedHash)return Response.json({error:'token'});
      if(args.p_op==='capabilities')return Response.json({task:{id:taskId,job_id:job,state},execution});
      if(args.p_op==='begin'){
        if(claimed)state='running';
        return Response.json({claimed,task:{id:taskId,job_id:job,state},execution});
      }
      if(args.p_op==='finish'){
        state=sent?'completed':'failed';
        return Response.json({task:{id:taskId,job_id:job,state}});
      }
    }
    if(name==='ek_dispatch'&&args.p_op==='view')return Response.json({
      fact:{delivery:sent?'sent':null,method:'email',sent:sent?'2026-12-15T20:00:00Z':null},
      doc:{id:doc,rev:2,body:approved},
    });
    throw new Error('Unexpected RPC');
  };
  const finance=async(input,ctx)=>{
    financeCalls.push({input,actor:ctx.actor});
    if(input.op==='fin_preview')return {approval:{id:doc,rev:2,token:doc,version:3,sheet_id:sheet,total:10500}};
    if(input.op==='fin_send'){sent=true;return {receipt:{state:'sent'}};}
    throw new Error('Unexpected finance operation');
  };
  return {handler:createAssistantWorker({env,fetchImpl,finance,...(runTask?{runTask}:{})}),calls,financeCalls,expectedHash};
}

function request(input={op:'view',task_id:taskId,token},headers={}){
  return new Request(endpoint,{method:'POST',headers:{'content-type':'application/json',...headers},body:typeof input==='string'?input:JSON.stringify(input)});
}

test('a valid delegated capability opens only its stored preview without finance writes',async()=>{
  const x=await setup();
  const response=await x.handler(request());
  assert.equal(response.status,200);
  const value=await response.json();
  assert.equal(value.task.id,taskId);
  assert.equal(value.preview.party,'Näide OÜ');
  assert.equal(value.preview.amount_cents,10500);
  assert.equal(value.preview.destination,'billing@example.com');
  assert.deepEqual(x.financeCalls,[]);
  assert.deepEqual(x.calls.map(c=>JSON.parse(c.init.body).p_op),['capabilities','view']);
  for(const secret of [token,'server-secret',owner,'approved_body','token_hash'])assert.equal(JSON.stringify(value).includes(secret),false);
  assert.match(response.headers.get('cache-control'),/no-store/);
  assert.equal(response.headers.get('referrer-policy'),'no-referrer');
});

test('a forged valid-shaped capability is rejected before task claiming or finance',async()=>{
  const x=await setup();
  const response=await x.handler(request({op:'execute',confirm:true,task_id:taskId,token:'b'.repeat(43)}));
  assert.equal(response.status,409);
  assert.equal(x.calls.length,1);
  assert.equal(JSON.parse(x.calls[0].init.body).p_op,'capabilities');
  assert.deepEqual(x.financeCalls,[]);
  const result=await response.text();
  assert.equal(result.includes('server-secret'),false);
  assert.equal(result.includes('b'.repeat(43)),false);
});

test('a valid token for one task does not authorize another task ID',async()=>{
  const x=await setup();
  const response=await x.handler(request({op:'execute',confirm:true,task_id:job,token}));
  assert.equal(response.status,409);
  assert.deepEqual(x.financeCalls,[]);
});

test('caller-supplied actor, job, recipient and credentials cannot change the approved execution',async()=>{
  const x=await setup();
  const response=await x.handler(request({op:'execute',confirm:true,task_id:taskId,token,
    actor:'forged-actor',job_id:'forged-job',recipient_email:'attacker@example.com',amount_cents:1,
    finance:'fin_delete',rpc:'ek_ai_manager',SUPABASE_SERVICE_ROLE_KEY:'forged-key'}));
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.task.state,'completed');
  assert.equal(result.receipt.state,'sent');
  assert.deepEqual(x.financeCalls.map(c=>c.input.op),['fin_preview','fin_send']);
  assert.ok(x.financeCalls.every(c=>c.actor===owner&&c.input.job_id===job));
  assert.equal(x.financeCalls[0].input.destination.email,'billing@example.com');
  for(const call of x.calls){
    assert.equal(call.init.headers.Authorization,'Bearer server-secret');
    assert.equal(call.init.headers.apikey,'server-secret');
    assert.equal(call.init.body.includes(token),false);
    assert.equal(call.init.body.includes('forged'),false);
  }
  assert.equal(JSON.stringify(result).includes(token),false);
  assert.equal(JSON.stringify(result).includes('server-secret'),false);
});

test('GET and unsupported methods cannot use a capability or initiate a send',async()=>{
  for(const method of ['GET','PUT','PATCH','DELETE']){
    const x=await setup();
    const response=await x.handler(new Request(endpoint,{method}));
    assert.equal(response.status,405);
    assert.deepEqual(x.calls,[]);
    assert.deepEqual(x.financeCalls,[]);
  }
});

test('execution requires an exact true confirmation before accessing stored task data',async()=>{
  for(const confirm of [undefined,false,'true',1]){
    const x=await setup();
    const response=await x.handler(request({op:'execute',task_id:taskId,token,confirm}));
    assert.equal(response.status,400);
    assert.deepEqual(x.calls,[]);
    assert.deepEqual(x.financeCalls,[]);
  }
});

test('malformed token, task, action or JSON cannot access privileged RPCs',async()=>{
  for(const input of [
    'not-json','null','[]',
    {op:'view',task_id:taskId},
    {op:'view',task_id:taskId,token:'short'},
    {op:'view',task_id:taskId,token:[token]},
    {op:'view',task_id:[taskId],token},
    {op:'view',task_id:'bad',token},
    {op:'setup',task_id:taskId,token},
    {op:'fin_send',task_id:taskId,token,confirm:true},
  ]){
    const x=await setup();
    const response=await x.handler(request(input));
    assert.ok([400,401].includes(response.status));
    assert.deepEqual(x.calls,[]);
    assert.deepEqual(x.financeCalls,[]);
  }
});

test('cross-origin calls are rejected before task verification; trusted OPTIONS has no side effects',async()=>{
  const blocked=await setup();
  assert.equal((await blocked.handler(request(undefined,{origin:'https://attacker.example'}))).status,403);
  assert.deepEqual(blocked.calls,[]);
  const x=await setup();
  const response=await x.handler(new Request(endpoint,{method:'OPTIONS',headers:{origin}}));
  assert.equal(response.status,204);
  assert.equal(response.headers.get('access-control-allow-origin'),origin);
  assert.deepEqual(x.calls,[]);
});

test('a server-to-server task call without Origin still needs its exact bounded capability',async()=>{
  const x=await setup();
  const response=await x.handler(request());
  assert.equal(response.status,200);
  assert.equal(response.headers.has('access-control-allow-origin'),false);
  assert.equal(JSON.parse(x.calls[0].init.body).p.token_hash,x.expectedHash);
});

test('oversized declared or streamed bodies are rejected without task access',async()=>{
  const declared=await setup();
  assert.equal((await declared.handler(request(undefined,{'content-length':'3000'}))).status,413);
  assert.deepEqual(declared.calls,[]);
  const x=await setup();
  const payload=new TextEncoder().encode(JSON.stringify({op:'view',task_id:taskId,token,extra:'õ'.repeat(1300)}));
  const stream=new ReadableStream({start(controller){controller.enqueue(payload.slice(0,1000));controller.enqueue(payload.slice(1000));controller.close();}});
  const response=await x.handler(new Request(endpoint,{method:'POST',body:stream,duplex:'half'}));
  assert.equal(response.status,413);
  assert.deepEqual(x.calls,[]);
});

test('a repeated execution cannot re-enter finance after an existing task claim',async()=>{
  const x=await setup({claimed:false});
  assert.equal((await x.handler(request({op:'execute',confirm:true,task_id:taskId,token}))).status,200);
  assert.deepEqual(x.financeCalls,[]);
});

test('the delegated worker cannot invoke unrelated RPCs, enqueue tasks or read mail credentials',async()=>{
  for(const [name,args] of [
    ['ek_ai_manager',{p_op:'next'}],
    ['ek_ai_google_mailbox',{p_mailbox:'autokorvtostuk@gmail.com'}],
    ['ek_invoice_google_token',{}],
    ['ek_invoice_google_token',{p_refresh:'replacement'}],
    ['ek_invoice_assistant',{p_op:'enqueue'}],
    ['ek_invoice_assistant',{p_op:'notified'}],
    ['ek_invoice_assistant',{p_op:'settings'}],
    ['ek_invoice_assistant',{p_op:'probe'}],
    ['ek_dispatch',{p_op:'facts'}],
    ['ek_finance',{p_op:'archive'}],
  ]){
    const x=await setup({runTask:async(_input,ctx)=>ctx.rpc(name,args)});
    const response=await x.handler(request());
    assert.equal(response.status,503);
    assert.deepEqual(x.calls,[]);
    assert.equal((await response.text()).includes('server-secret'),false);
  }
});

test('storage failures do not expose credentials or internal upstream details',async()=>{
  const x=await setup({storageError:true});
  const response=await x.handler(request());
  assert.equal(response.status,503);
  const body=await response.text();
  assert.equal(body.includes('server-secret'),false);
  assert.equal(body.includes('private internal detail'),false);
  assert.equal(body.includes(token),false);
  assert.deepEqual(x.financeCalls,[]);
});

test('missing server configuration fails before transmitting any privileged RPC request',async()=>{
  for(const environment of [{SUPABASE_SERVICE_ROLE_KEY:''},{SUPABASE_URL:''}]){
    const x=await setup({environment});
    assert.equal((await x.handler(request())).status,503);
    assert.deepEqual(x.calls,[]);
  }
});

test('privileged RPC credentials cannot follow a redirect to another destination',async()=>{
  const x=await setup();
  await x.handler(request());
  assert.ok(x.calls.every(c=>c.init.redirect==='error'));
  assert.ok(x.calls.every(c=>c.init.signal));
});

const probeId='55555555-5555-4555-8555-555555555555';
const probeToken='p'.repeat(43);
async function setupProbe({expired=false,mailReady}={}){
  const expectedHash=await taskTokenHash(probeToken);
  const calls=[],checks=[],finances=[];
  let used=false;
  const env=name=>({SUPABASE_URL:root,SUPABASE_SERVICE_ROLE_KEY:'server-secret'})[name];
  const fetchImpl=async(url,init)=>{
    const args=JSON.parse(init.body);
    calls.push({url,init,args});
    if(String(url).endsWith('/ek_invoice_assistant')&&args.p_op==='probe'){
      const valid=!used&&!expired&&args.p?.probe_id===probeId&&args.p?.token_hash===expectedHash;
      if(valid)used=true;
      return Response.json({valid});
    }
    if(String(url).endsWith('/ek_invoice_assistant')&&args.p_op==='capabilities')return Response.json({error:'token'});
    if(String(url).endsWith('/ek_invoice_google_token'))return Response.json('fake-refresh-secret');
    throw new Error('Forbidden probe RPC reached storage');
  };
  const handler=createAssistantWorker({
    env,fetchImpl,
    finance:async input=>{finances.push(input);throw new Error('Probe must not invoke finance');},
    mailReady:async ctx=>{
      checks.push(true);
      return mailReady?mailReady(ctx):{ready:true,access_token:'must-not-return-this',mailbox:'private-extra'};
    },
  });
  return {handler,calls,checks,finances,expectedHash};
}
const probeRequest=(patch={})=>request({op:'readiness',task_id:probeId,token:probeToken,...patch});

test('a valid setup proof is consumed once and returns only bounded readiness',async()=>{
  const x=await setupProbe();
  const response=await x.handler(probeRequest({actor:'forged',job_id:job,confirm:true}));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ready:true});
  assert.deepEqual(x.calls[0].args,{p_op:'probe',p:{probe_id:probeId,token_hash:x.expectedHash}});
  assert.equal(x.calls[0].init.body.includes(probeToken),false);
  assert.equal(x.checks.length,1);
  assert.deepEqual(x.finances,[]);
  assert.equal((await x.handler(probeRequest())).status,401);
  assert.equal(x.checks.length,1);
});

test('expired or forged setup proof cannot read Gmail credentials or perform a readiness call',async()=>{
  for(const [options,patch] of [[{expired:true},{}],[{},{token:'q'.repeat(43)}],[{},{task_id:taskId}]]){
    const x=await setupProbe(options);
    const response=await x.handler(probeRequest(patch));
    assert.equal(response.status,401);
    assert.equal(x.calls.length,1);
    assert.deepEqual(x.checks,[]);
    assert.deepEqual(x.finances,[]);
  }
});

test('setup proof and an invoice execution capability are separate authorities',async()=>{
  const x=await setupProbe();
  assert.equal((await x.handler(probeRequest({op:'execute',confirm:true}))).status,409);
  assert.deepEqual(x.checks,[]);
  assert.deepEqual(x.finances,[]);
  assert.equal(x.calls[0].args.p_op,'capabilities');
});

test('readiness proof permits only the fixed invoice connection credential lookup',async()=>{
  const x=await setupProbe({mailReady:async ctx=>{
    const value=await ctx.rpc('ek_invoice_google_token',{});
    assert.equal(value,'fake-refresh-secret');
    return {ready:true};
  }});
  assert.equal((await x.handler(probeRequest())).status,200);
  assert.equal(x.calls.length,2);
  assert.deepEqual(x.calls[1].args,{});
  assert.deepEqual(x.finances,[]);
});

test('a readiness-only context cannot reach invoice actions, task records or mailbox writes',async()=>{
  for(const [name,args] of [
    ['ek_dispatch',{p_op:'view'}],
    ['ek_dispatch',{p_op:'claim'}],
    ['ek_dispatch',{p_op:'finish'}],
    ['ek_finance',{p_op:'save'}],
    ['ek_finance',{p_op:'prepare'}],
    ['ek_invoice_assistant',{p_op:'capabilities'}],
    ['ek_invoice_assistant',{p_op:'begin'}],
    ['ek_invoice_assistant',{p_op:'finish'}],
    ['ek_invoice_assistant',{p_op:'issue_probe'}],
    ['ek_ai_google_mailbox',{p_mailbox:'heiki.tonning@gmail.com'}],
    ['ek_ai_google_mailbox',{p_mailbox:'autokorvtostuk@gmail.com'}],
    ['ek_ai_google_mailbox',{p_mailbox:'autokorvtostuk@gmail.com',p_refresh:'replacement'}],
    ['ek_invoice_google_token',{p_refresh:'replacement'}],
    ['ek_invoice_google_token',{p_refresh:null}],
    ['ek_invoice_google_token',{p_mailbox:'autokorvtostuk@gmail.com'}],
  ]){
    const x=await setupProbe({mailReady:async ctx=>ctx.rpc(name,args)});
    const response=await x.handler(probeRequest());
    assert.equal(response.status,503);
    assert.equal(x.calls.length,1);
    assert.deepEqual(x.finances,[]);
    assert.equal((await response.text()).includes('server-secret'),false);
  }
});
