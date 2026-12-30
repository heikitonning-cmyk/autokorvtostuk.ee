import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistantOperations, runAssistantTask, AssistantError, taskTokenHash } from './assistant.js';

const owner='7a526b14-5852-422c-8dcf-14afbc726fb1';
const job='11111111-1111-4111-8111-111111111111';
const taskId='22222222-2222-4222-8222-222222222222';
const sheet='33333333-3333-4333-8333-333333333333';
const doc='44444444-4444-4444-8444-444444444444';
const token='a'.repeat(43);
const approved={date:'2026-12-15',due:'2026-12-22',party:'Näide OÜ',code:'12345678',number:'26044',client:'',basis:'gross',template:'111',note:'Saateleht 26010',lines:[{qty:'1',unit:'kmpl',price:'105,00',vat:'0',label:'Tõstukiteenus vastavalt saatelehele nr 26010',product:'1106764'}],delivery:{method:'email',email:'billing@example.com',code:'12345678',sheet_id:sheet}};
const execution={actor:owner,job_id:job,doc_id:doc,doc_rev:1,version:3,sheet_id:sheet,amount_cents:10500,approved_body:approved,site:'Näidise 1',sheet_number:'26010'};
const initialTask={id:taskId,job_id:job,state:'queued',notification_state:'pending'};

function setup({enabled=true,created=true,claimed=true,ready=true,delivery=null,mutateBody,throwAt,mailState='sent'}={}){
 const calls=[],financeCalls=[],notifications=[];
 let task={...initialTask},body=structuredClone(approved);
 const rpc=async(name,args)=>{
  calls.push({name,args});
  if(name==='ek_invoice_assistant'){
   const op=args.p_op;
   if(op==='settings')return {enabled};
   if(op==='enqueue')return {created,task,execution};
   if(op==='status')return {task};
   if(op==='capabilities')return {task,execution};
   if(op==='begin'){if(claimed)task={...task,state:'running'};return {claimed,task,execution};}
   if(op==='notified'){task={...task,notification_state:'sent'};return {task};}
   if(op==='notify_failed'){task={...task,notification_state:args.p.state};return {task};}
   if(op==='finish'){task={...task,state:delivery==='sent'?'completed':delivery?'unknown':'failed'};return {task};}
  }
  if(name==='ek_dispatch'&&args.p_op==='view')return {fact:{delivery,method:'email',sent:delivery==='sent'?'2026-12-15T20:00:00Z':null,sheet_id:sheet,version:3,total:10500,amount_cents:10500,signed:true,status:delivery?'unpaid':'draft'},doc:{id:doc,rev:2,body}};
  throw new Error('Unexpected RPC');
 };
 const finance=async input=>{
  financeCalls.push(input);
  if(throwAt===input.op)throw new AssistantError('Kontrolli andmeid.');
  if(input.op==='fin_preview'){
   body={...body,number:'26045',client:'123'};
   if(mutateBody)body=mutateBody(body);
   return {approval:{id:doc,rev:2,token:doc,version:3,sheet_id:sheet,total:10500,party:body.party,code:body.code,date:body.date,due:body.due}};
  }
  return {receipt:{state:'sent',sent_at:'forged',invoice_number:'untrusted'}};
 };
 const operations=createAssistantOperations({mailReady:async()=>({ready}),notifyMail:async value=>{notifications.push(value);return {state:mailState,message_id:'gmail-id',error:'Teavituse olek on kontrollimata.'};}});
 const ctx={rpc,actor:owner,env:()=>undefined,finance,FinanceError:AssistantError};
 return {operations,ctx,calls,financeCalls,notifications};
}

test('a disabled or disconnected Assistant cannot consume an invoice confirmation',async()=>{
 for(const opts of [{enabled:false},{ready:false}]){
  const x=setup(opts);
  await assert.rejects(()=>x.operations({op:'fin_enqueue',confirm:true,job_id:job},x.ctx));
  assert.ok(!x.calls.some(c=>c.args.p_op==='enqueue'));
  assert.equal(x.notifications.length,0);
 }
});

test('enqueue sends exactly the server-approved invoice task and never exposes its capability',async()=>{
 const x=setup();
 const result=await x.operations({op:'fin_enqueue',confirm:true,job_id:job,id:doc,rev:1,token:doc,version:3,sheet_id:sheet,email:'attacker@example.com',actor:'attacker'},x.ctx);
 assert.equal(x.notifications.length,1);
 const notification=x.notifications[0];
 assert.equal(notification.recipient_email,'billing@example.com');
 assert.equal(notification.amount_cents,10500);
 assert.match(notification.token,/^[A-Za-z0-9_-]{43}$/);
 assert.equal(x.calls.find(c=>c.args.p_op==='enqueue').args.p.actor,owner);
 assert.equal(result.task.notification_state,'sent');
 assert.ok(!JSON.stringify(result).includes(notification.token));
 assert.ok(!JSON.stringify(result).includes('approved_body'));
 assert.equal(x.financeCalls.length,0);
});

test('a repeated click never sends another task email',async()=>{
 const x=setup({created:false});
 const result=await x.operations({op:'fin_enqueue',confirm:true,job_id:job},x.ctx);
 assert.equal(result.task.id,taskId);
 assert.equal(x.notifications.length,0);
});

test('an uncertain task notification is retained without claiming invoice success',async()=>{
 const x=setup({mailState:'unknown'});
 const result=await x.operations({op:'fin_enqueue',confirm:true,job_id:job},x.ctx);
 assert.equal(result.task.notification_state,'unknown');
 assert.equal(result.receipt,undefined);
 assert.equal(x.financeCalls.length,0);
});

test('opening a task is read-only and excludes internal credentials and approval challenges',async()=>{
 const x=setup();
 const result=await runAssistantTask({op:'view',task_id:taskId,token},x.ctx);
 assert.equal(result.preview.party,'Näide OÜ');
 assert.equal(result.preview.amount_cents,10500);
 assert.equal(result.preview.destination,'billing@example.com');
 assert.equal(x.financeCalls.length,0);
 assert.ok(!x.calls.some(c=>c.args.p_op==='begin'));
 assert.ok(!JSON.stringify(result).includes('approved_body'));
 assert.ok(!JSON.stringify(result).includes(owner));
});

test('a task cannot execute without the explicit action or with a malformed capability',async()=>{
 for(const input of [{op:'execute',task_id:taskId,token},{op:'execute',confirm:true,task_id:taskId,token:'bad'},{op:'delete',task_id:taskId,token}]){
  const x=setup();await assert.rejects(()=>runAssistantTask(input,x.ctx));
  assert.equal(x.financeCalls.length,0);
 }
});

test('an already claimed task cannot start another finance send',async()=>{
 const x=setup({claimed:false});
 await runAssistantTask({op:'execute',confirm:true,task_id:taskId,token},x.ctx);
 assert.equal(x.financeCalls.length,0);
});

test('changed recipient or business data stop before any invoice send',async()=>{
 for(const mutateBody of [b=>({...b,party:'Teine OÜ'}),b=>({...b,delivery:{...b.delivery,email:'wrong@example.com'}}),b=>({...b,due:'2026-12-30'}),b=>({...b,lines:[{...b.lines[0],price:'106,00'}]})]){
  const x=setup({mutateBody});
  const result=await runAssistantTask({op:'execute',confirm:true,task_id:taskId,token},x.ctx);
  assert.equal(result.task.state,'failed');
  assert.deepEqual(x.financeCalls.map(c=>c.op),['fin_preview']);
 }
});

test('a new sequential invoice number and resolved client ID preserve approved business data',async()=>{
 const x=setup({delivery:'sent'});
 const result=await runAssistantTask({op:'execute',confirm:true,task_id:taskId,token},x.ctx);
 assert.deepEqual(x.financeCalls.map(c=>c.op),['fin_preview','fin_send']);
 assert.equal(result.task.state,'completed');
 assert.equal(result.receipt.state,'sent');
 assert.equal(result.receipt.invoice_number,'26045');
 assert.notEqual(result.receipt.invoice_number,'untrusted');
});

test('finance success without a persisted verified receipt cannot mark the invoice sent',async()=>{
 const x=setup();
 const result=await runAssistantTask({op:'execute',confirm:true,task_id:taskId,token},x.ctx);
 assert.equal(result.task.state,'failed');
 assert.equal(result.receipt,undefined);
});

test('a failed attempt is finalized without hiding an unknown delivery result',async()=>{
 const x=setup({throwAt:'fin_send',delivery:'unknown'});
 const result=await runAssistantTask({op:'execute',confirm:true,task_id:taskId,token},x.ctx);
 assert.equal(result.task.state,'unknown');
 assert.equal(result.receipt.state,'unknown');
 assert.ok(x.calls.some(c=>c.args.p_op==='finish'));
});

test('capability hash is stable SHA256 without storing the raw token',async()=>{
 const hash=await taskTokenHash(token);
 assert.match(hash,/^[a-f0-9]{64}$/);
 assert.equal(hash,await taskTokenHash(token));
 assert.notEqual(hash,await taskTokenHash('b'.repeat(43)));
});
