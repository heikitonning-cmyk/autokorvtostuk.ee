import test from "node:test";
import assert from "node:assert/strict";
import {createHandler,rawMessage,mimePhoto,trustedPhotoUrl,maxBytes} from "./handler.js";
const actor="11111111-1111-4111-8111-111111111111", job="22222222-2222-4222-8222-222222222222", id="33333333-3333-4333-8333-333333333333", a="44444444-4444-4444-8444-444444444444", b="55555555-5555-4555-8555-555555555555";
const claim={state:"claimed",id,job_id:job,address:"Näidistee 1",recipient:"customer@example.test",photo_ids:[a,b]};
const jpg=new Uint8Array([255,216,255,1,2,3]), png=new Uint8Array([137,80,78,71,13,10,26,10,11,12]);
const decode=raw=>Buffer.from(raw,"base64url").toString("utf8");
test("MIME contains only selected image attachments; header injection and unsupported types rejected",()=>{
 const raw=decode(rawMessage(claim,[jpg,png]));
 assert.match(raw,/To: customer@example.test/);assert.match(raw,/Content-Type: multipart\/mixed/);
 assert.equal((raw.match(/Content-Disposition: attachment/g)||[]).length,2);
 assert.match(raw,/Content-Type: image\/jpeg; name="foto-1.jpg"/);assert.match(raw,/Content-Type: image\/png; name="foto-2.png"/);
 assert.ok(raw.includes(Buffer.from(jpg).toString("base64")));assert.ok(raw.includes(Buffer.from(png).toString("base64")));
 assert.throws(()=>rawMessage({...claim,recipient:"customer@example.test\r\nBcc: other@example.test"},[jpg]));
 assert.throws(()=>rawMessage(claim,[new TextEncoder().encode("<svg>")]));
 assert.equal(mimePhoto(jpg)[0],"image/jpeg");assert.equal(mimePhoto(png)[0],"image/png");
 assert.equal(trustedPhotoUrl("http://dl.dropboxusercontent.com/file","https://db.example.test"),null);
 assert.equal(trustedPhotoUrl("https://dl.dropboxusercontent.com.evil.test/file","https://db.example.test"),null);
 assert.ok(trustedPhotoUrl("https://dl.dropboxusercontent.com/file","https://db.example.test"));
 assert.ok(trustedPhotoUrl("https://db.example.test/storage/v1/object/sign/job-photos/file?token=short","https://db.example.test"));
});
function fixture({role="manager",claimState="claimed",failure="",tokenScope="https://www.googleapis.com/auth/gmail.modify",mailbox="info@tostuk24.ee"}={}){
 let sends=0,finished=[],claims=0,downloaded=[];
 const env=n=>({SUPABASE_URL:"https://db.example.test",SUPABASE_ANON_KEY:"anon",SUPABASE_SERVICE_ROLE_KEY:"service",EK_GOOGLE_CLIENT_ID:"id",EK_GOOGLE_CLIENT_SECRET:"secret"})[n];
 const fetchImpl=async(url,options)=>{
  if(url.endsWith("/auth/v1/user"))return Response.json({id:actor});
  if(url.includes("/rest/v1/users?"))return Response.json([{active:true,role}]);
  if(url.endsWith("/claim_job_photo_mail")){
   claims++;assert.deepEqual(JSON.parse(options.body),{p_actor:actor,p_job:job,p_photo_ids:[a,b],p_recipient:"customer@example.test"});
   return Response.json({...claim,state:claimState});
  }
  if(url.endsWith("/functions/v1/photo-archive")){
   assert.equal(options.headers.Authorization,"Bearer user");const selected=JSON.parse(options.body).photoId;
   return Response.json({url:selected===a?"https://db.example.test/storage/v1/object/sign/job-photos/fixture":"https://dl.dropboxusercontent.com/fixture"});
  }
  if(url.includes("object/sign/job-photos")){
   downloaded.push("storage");assert.equal(options.headers,undefined);
   if(failure==="size")return new Response(jpg,{headers:{"Content-Length":String(maxBytes+1)}});
   if(failure==="redirect")return new Response(null,{status:302,headers:{location:"https://evil.example.test/file"}});
   return new Response(jpg);
  }
  if(url.includes("dropboxusercontent.com")){assert.equal(options.headers,undefined);downloaded.push("dropbox");return new Response(png)}
  if(url.endsWith("/ek_ai_google_mailbox")){assert.equal(JSON.parse(options.body).p_mailbox,"info@tostuk24.ee");return Response.json("refresh")}
  if(url.includes("oauth2.googleapis.com"))return Response.json({access_token:"access",scope:tokenScope});
  if(url.endsWith("/profile"))return Response.json({emailAddress:mailbox});
  if(url.endsWith("/messages/send")){sends++;if(failure==="send")throw new Error("timeout");assert.match(decode(JSON.parse(options.body).raw),/To: customer@example.test/);return Response.json({id:"message1",labelIds:["SENT"]})}
  if(url.endsWith("/finish_job_photo_mail")){finished.push(JSON.parse(options.body));return Response.json(true)}
  throw new Error("Unexpected request");
 };
 const handler=createHandler({env,fetchImpl});
 return {send:(body={jobId:job,photoIds:[a,b],recipient:"customer@example.test",confirm:true})=>handler(new Request("https://db.example.test/functions/v1/job-photo-mail",{method:"POST",headers:{authorization:"Bearer user","Content-Type":"application/json"},body:JSON.stringify(body)})),stats:()=>({sends,finished,claims,downloaded})};
}
test("manager only, explicit confirmation, no duplicates or excess selections",async()=>{
 const denied=fixture({role:"operator"});assert.equal((await denied.send()).status,403);assert.equal(denied.stats().sends,0);assert.equal(denied.stats().claims,0);
 for(const body of [{jobId:job,photoIds:[a,b],recipient:"customer@example.test",confirm:false},{jobId:job,photoIds:[a,a],recipient:"customer@example.test",confirm:true},{jobId:job,photoIds:Array(11).fill(a),recipient:"customer@example.test",confirm:true},{jobId:job,photoIds:[a],recipient:"other@example.test\nBcc: more@example.test",confirm:true}]){
  const f=fixture();assert.equal((await f.send(body)).status,400);assert.equal(f.stats().sends,0);assert.equal(f.stats().claims,0);
 }
});
test("confirmed selected storage and Dropbox images delivered once; invalid or duplicate claim never sends",async()=>{
 const f=fixture();assert.equal((await(await f.send()).json()).state,"sent");
 assert.deepEqual(f.stats(),{sends:1,claims:1,downloaded:["storage","dropbox"],finished:[{p_id:id,p_state:"sent",p_message_id:"message1"}]});
 for(const state of ["already","unknown","invalid"]){const dup=fixture({claimState:state});assert.equal((await(await dup.send()).json()).state,state);assert.equal(dup.stats().sends,0);assert.deepEqual(dup.stats().downloaded,[])}
});
test("Gmail unknown POST is locked; pre-send size, unsafe redirect and wrong account are safe failures",async()=>{
 const unknown=fixture({failure:"send"});assert.equal((await(await unknown.send()).json()).state,"unknown");assert.equal(unknown.stats().sends,1);assert.equal(unknown.stats().finished[0].p_state,"unknown");
 for(const options of [{failure:"size"},{failure:"redirect"},{tokenScope:"bad"},{mailbox:"wrong@example.test"}]){
  const f=fixture(options);assert.equal((await(await f.send()).json()).state,"failed");assert.equal(f.stats().sends,0);assert.equal(f.stats().finished[0].p_state,"failed");
 }
});
