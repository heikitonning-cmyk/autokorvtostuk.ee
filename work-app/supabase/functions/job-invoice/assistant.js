import { readiness, notify } from './assistant-mail.js';

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const bearer=/^[A-Za-z0-9_-]{43}$/;
export class AssistantError extends Error {}
const fail=message=>{throw new AssistantError(message)};
const errors={
 actor:'Ainult aktiivne omanikust juhataja saab arveülesande kinnitada.',
 disabled:'Assistendi arveühendus ei ole veel aktiveeritud.',
 expired:'Arveülesande volitus aegus. Ava tööäpis uus eelvaade.',
 invalid:'Arveülesande volitus puudub või on vigane.',
 token:'Arveülesande volitus puudub või on vigane.',
 conflict:'Arveülesande andmed muutusid. Kontrolli tööäpis uut eelvaadet.',
 job:'Töö, saateleht või arve andmed muutusid. Ava uus eelvaade.',
 duplicate:'Selle töö arve on juba töötlemisel. Kontrolli olemasolevat tulemust.',
 changed:'Töö või arve andmed muutusid. Ava tööäpis uus eelvaade.',
 receipt:'Selle töö varasem arve saatmine vajab kontrollimist. Kordussaatmine on peatatud.',
};
async function taskRpc(ctx,op,p){
 const result=await ctx.rpc('ek_invoice_assistant',{p_op:op,p});
 if(!result||result.error)fail(errors[result?.error]||'Arveülesannet ei saanud kinnitada. Kontrolli selle olekut tööäpis.');
 return result;
}
export async function taskTokenHash(token){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
 return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
function newToken(){
 const bytes=crypto.getRandomValues(new Uint8Array(32));
 return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');
}
function preview(execution){
 const b=execution.approved_body,d=b.delivery;
 return {site:execution.site,party:b.party,code:b.code,amount_cents:execution.amount_cents,
   date:b.date,due:b.due,description:b.lines.map(l=>l.label).join('; '),
   destination:d.method==='email'?d.email:'E-arve · '+d.code,method:d.method,sheet_number:execution.sheet_number,...(b.invoice_info?{invoice_info:b.invoice_info}:{})};
}
async function delivery(ctx,execution){
 const result=await ctx.rpc('ek_dispatch',{p_op:'view',p:{job_id:execution.job_id,actor:execution.actor}});
 const f=result?.fact,d=result?.doc;
 if(!f?.delivery)return undefined;
 return {state:f.delivery,method:f.method,sent_at:f.sent,invoice_number:d?.body?.number,
   failure_stage:f.delivery==='sent'?null:f.failure_stage??null,
   failure_message:f.delivery==='sent'?null:f.failure_message??null};
}
export function createAssistantOperations({mailReady=readiness,notifyMail=notify}={}){
 return async(input,ctx)=>{
  if(input.op==='fin_assistant_status'){
   if(!uuid.test(input.job_id))fail('Vigane töö.');
   const result=await taskRpc(ctx,'status',{actor:ctx.actor,job_id:input.job_id});
   const receipt=await delivery(ctx,{actor:ctx.actor,job_id:input.job_id});
   return {task:result.task??null,...(receipt?{receipt}:{})};
  }
  const config=await taskRpc(ctx,'settings',{actor:ctx.actor});
  if(input.op==='fin_assistant_capabilities'){
   const mail=await mailReady(ctx);
   return {enabled:config.enabled===true,ready:mail.ready===true,send:config.enabled===true&&mail.ready===true,
     ...(!mail.ready?{error:mail.error||'Ülesande teavituskanal vajab ühendamist.'}:{})};
  }
  if(input.op!=='fin_enqueue'||input.confirm!==true)fail('Kinnita konkreetne arve eelvaade.');
  if(!config.enabled)fail(errors.disabled);
  const mail=await mailReady(ctx);
  if(!mail.ready)fail(mail.error||'Ülesande teavituskanal vajab ühendamist.');
  const token=newToken();
  const queued=await taskRpc(ctx,'enqueue',{actor:ctx.actor,job_id:input.job_id,id:input.id,rev:input.rev,
   token:input.token,version:input.version,sheet_id:input.sheet_id,task_id:crypto.randomUUID(),token_hash:await taskTokenHash(token)});
  if(!queued.created)return {task:queued.task};
  const e=queued.execution,b=e.approved_body;
  let notice;
  try{
   notice=await notifyMail({id:queued.task.id,token,site:e.site,payer_name:b.party,amount_cents:e.amount_cents,
     recipient_email:b.delivery.email||null,delivery_method:b.delivery.method,recipient_code:b.delivery.code,
     invoice_number:b.number,sheet_number:e.sheet_number},ctx);
  }catch{notice={state:'unknown',error:'Ülesande teavituse tulemus vajab kontrollimist.'};}
  if(notice.state==='sent'&&notice.message_id){
   await taskRpc(ctx,'notified',{task_id:queued.task.id,message_id:notice.message_id});
  }else{
   await taskRpc(ctx,'notify_failed',{task_id:queued.task.id,state:notice.state==='blocked'?'failed':'unknown',
     failure_message:notice.error||'Ülesande teavituse tulemus vajab kontrollimist.'});
  }
  const status=await taskRpc(ctx,'status',{actor:ctx.actor,job_id:input.job_id});
  return {task:status.task};
 };
}

const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':
 '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
function businessBody(body){
 // Sequential numbering and the already-verified remote client ID can change
 // while a task waits. Recipient, dates, taxes, price and all lines cannot.
 const {number,client,...rest}=body||{};
 return canonical(rest);
}
function safeFailure(error,ctx){
 if(error instanceof AssistantError||(ctx.FinanceError&&error instanceof ctx.FinanceError))
  return String(error.message).replace(/[\x00-\x1f\x7f]/g,' ').slice(0,500);
 return 'Arveülesande täitmine katkes. Kontrolli tööäpis tegelikku saatmise tulemust.';
}
export async function runAssistantTask(input,ctx){
 if(!['view','execute'].includes(input.op)||typeof input.task_id!=='string'||typeof input.token!=='string'||!uuid.test(input.task_id)||!bearer.test(input.token))fail(errors.invalid);
 if(input.op==='execute'&&input.confirm!==true)fail('Kinnita selle arveülesande täitmine.');
 const auth={task_id:input.task_id,token_hash:await taskTokenHash(input.token)};
 const details=await taskRpc(ctx,'capabilities',auth);
 const e=details.execution;
 const publicResult=async task=>{const receipt=await delivery(ctx,e);return {task,preview:preview(e),...(receipt?{receipt}:{})};};
 if(input.op==='view')return publicResult(details.task);
 const started=await taskRpc(ctx,'begin',auth);
 if(!started.claimed)return publicResult(started.task);
 let message;
 try{
  const context={...ctx,actor:e.actor};
  const result=await ctx.finance({op:'fin_preview',job_id:e.job_id,destination:e.approved_body.delivery},context);
  const a=result?.approval;
  if(!a||a.id!==e.doc_id||a.version!==e.version||a.sheet_id!==e.sheet_id||a.total!==e.amount_cents)fail(errors.conflict);
  const state=await ctx.rpc('ek_dispatch',{p_op:'view',p:{job_id:e.job_id,actor:e.actor}});
  if(!state?.doc||state.doc.id!==e.doc_id||state.doc.rev!==a.rev||businessBody(state.doc.body)!==businessBody(e.approved_body))fail(errors.conflict);
  await ctx.finance({op:'fin_send',confirm:true,job_id:e.job_id,id:a.id,rev:a.rev,token:a.token,
    version:a.version,sheet_id:a.sheet_id},context);
 }catch(error){message=safeFailure(error,ctx);}
 const finished=await taskRpc(ctx,'finish',{...auth,...(message?{failure_message:message}:{})});
 return publicResult(finished.task);
}
