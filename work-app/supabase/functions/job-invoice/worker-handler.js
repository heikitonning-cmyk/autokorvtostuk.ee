import { runAssistantTask, AssistantError } from './assistant.js';
import {readiness} from './assistant-mail.js';

const originAllowed='https://app.autokorvtostuk.ee';
const rpcOperations={ek_invoice_assistant:new Set(['capabilities','begin','finish']),ek_dispatch:new Set(['view','claim','finish']),ek_finance:new Set(['save','prepare'])};
export function createAssistantWorker({env,finance,FinanceError,fetchImpl=fetch,runTask=runAssistantTask,mailReady=readiness}){
 return async req=>{
  const origin=req.headers.get('origin');
  const headers={'Cache-Control':'private, no-store, max-age=0','Referrer-Policy':'no-referrer',Vary:'Origin'};
  if(origin===originAllowed)Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'content-type, apikey','Access-Control-Allow-Methods':'POST, OPTIONS'});
  const reply=(body,status=200)=>Response.json(body,{status,headers});
  if(origin&&origin!==originAllowed)return reply({error:'Ligipääs keelatud.'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(req.method!=='POST')return reply({error:'Lubamatu meetod.'},405);
  let input;
  try{
   if(Number(req.headers.get('content-length'))>2048)return reply({error:'Sisend on liiga pikk.'},413);
   const reader=req.body?.getReader();if(!reader)return reply({error:'Volitus puudub.'},401);
   let size=0,raw='';const decoder=new TextDecoder('utf-8',{fatal:true});
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();return reply({error:'Sisend on liiga pikk.'},413);}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();}finally{reader.releaseLock();}
   const parsed=JSON.parse(raw);
   if(!parsed||Array.isArray(parsed)||typeof parsed!=='object')return reply({error:'Volitus puudub.'},401);
   input=Object.fromEntries(['op','task_id','token','confirm'].filter(k=>Object.hasOwn(parsed,k)).map(k=>[k,parsed[k]]));
   if(!['view','execute','readiness'].includes(input.op)||typeof input.task_id!=='string'||typeof input.token!=='string'||! /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.task_id)||! /^[A-Za-z0-9_-]{43}$/.test(input.token))return reply({error:'Arveülesande volitus puudub või on vigane.'},401);
   if(input.op==='execute'&&input.confirm!==true)return reply({error:'Kinnita selle arveülesande täitmine.'},400);
  }catch{return reply({error:'Kontrolli arveülesande linki.'},400);}
  const rpc=async(name,args)=>{
   const probeOperation=input.op==='readiness'&&((name==='ek_invoice_assistant'&&args?.p_op==='probe')||
     (name==='ek_invoice_google_token'&&args&&typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).length===0));
   if(input.op==='readiness'?!probeOperation:(!Object.hasOwn(rpcOperations,name)||!rpcOperations[name].has(args?.p_op)))throw new Error('RPC outside delegated task');
   const key=env('SUPABASE_SERVICE_ROLE_KEY');
   if(!key||!env('SUPABASE_URL'))throw new Error('Missing service configuration');
   const response=await fetchImpl(env('SUPABASE_URL')+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(args),redirect:'error',signal:AbortSignal.timeout(12000)});
   if(!response.ok)throw new Error('Task storage request failed');
   return response.json();
  };
  try{
   if(input.op==='readiness'){
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input.token));
    const token_hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    const proof=await rpc('ek_invoice_assistant',{p_op:'probe',p:{probe_id:input.task_id,token_hash}});
    if(proof?.valid!==true)return reply({error:'Kontrolli volitus puudub või aegus.'},401);
    const result=await mailReady({env,rpc,fetchImpl});
    return reply({ready:result.ready===true,...(result.ready?{}:{error:result.error||'Teavituskanal ei ole valmis.'})});
   }
   return reply(await runTask(input,{env,rpc,finance,FinanceError}));
  }
  catch(error){
   if(error instanceof AssistantError)return reply({error:error.message.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,500)},409);
   return reply({error:'Ülesande tulemus jäi kontrollimata. Ava sama link uuesti; uut arvet ära käivita.'},503);
  }
 };
}
