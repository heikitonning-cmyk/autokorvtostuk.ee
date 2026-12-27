import test from "node:test";
import assert from "node:assert/strict";
import {createHandler,rawMessage} from "./handler.js";
const actor="11111111-1111-4111-8111-111111111111", job="22222222-2222-4222-8222-222222222222", id="33333333-3333-4333-8333-333333333333";
const claim={state:"claimed",id,job_id:job,email:"worker@example.test",address:"Näidistee 1",date:"2027-01-03",start:"08:15",end:"09:45",description:"Pese fassaad. Hind on 45 €.",phone:"5550000"};
const decode=raw=>Buffer.from(raw,"base64url").toString("utf8");
test("work email contains the saved job data, only the one assigned driver, no pricing",()=>{
 const raw=decode(rawMessage(claim)),body=Buffer.from(raw.split("\r\n\r\n")[1],"base64").toString("utf8");
 const from=raw.match(/^From: =\?UTF-8\?B\?([^?]+)\?= <info@tostuk24\.ee>\r$/m);
 assert.ok(from,'Sender display name must be MIME-encoded');assert.equal(Buffer.from(from[1],"base64").toString("utf8"),"Autokorvtõstuk");
 const subject=raw.match(/^Subject: =\?UTF-8\?B\?([^?]+)\?=\r$/m);
 assert.ok(subject);assert.equal(Buffer.from(subject[1],"base64").toString("utf8"),"Autokorvtõstuk – tööteavitus");
 assert.match(body,/Autokorvtõstuki tööplaanis/);assert.doesNotMatch(body,/Tõstuk24/);
 assert.match(raw,/To: worker@example.test\r\n/); assert.match(body,/03\.01\.2027/); assert.match(body,/08:15 – 09:45/); assert.match(body,/Näidistee 1/);assert.match(body,/Pese fassaad/);assert.doesNotMatch(body,/45 €|Hind on/);assert.match(body,new RegExp(job));
 assert.throws(()=>rawMessage({...claim,email:"worker@example.test\r\nBcc: other@example.test"}));
});
function fixture({role="manager",claimState="claimed",failure="",tokenScope="https://www.googleapis.com/auth/gmail.modify",mailbox="info@tostuk24.ee"}={}){
 let sends=0,finished=[],claims=0;
 const env=n=>({SUPABASE_URL:"https://db.example.test",SUPABASE_ANON_KEY:"anon",SUPABASE_SERVICE_ROLE_KEY:"service",EK_GOOGLE_CLIENT_ID:"id",EK_GOOGLE_CLIENT_SECRET:"secret"})[n];
 const fetchImpl=async(url,options)=>{
   if(url.endsWith("/auth/v1/user"))return Response.json({id:actor});
   if(url.includes("/rest/v1/users?"))return Response.json([{active:true,role}]);
   if(url.endsWith("/ek_ai_google_mailbox")){assert.equal(JSON.parse(options.body).p_mailbox,"info@tostuk24.ee");return Response.json("refresh")}
   if(url.includes("oauth2.googleapis.com"))return Response.json({access_token:"access",scope:tokenScope});
   if(url.endsWith("/profile"))return Response.json({emailAddress:mailbox});
   if(url.endsWith("/claim_job_work_notification")){claims++;assert.deepEqual(JSON.parse(options.body),{p_actor:actor,p_job:job});return Response.json({...claim,state:claimState})}
   if(url.endsWith("/messages/send")){sends++;if(failure==="send")throw new Error("timeout");assert.match(decode(JSON.parse(options.body).raw),/To: worker@example.test/);return Response.json({id:"message1",labelIds:["SENT"]})}
   if(url.endsWith("/finish_job_work_notification")){finished.push(JSON.parse(options.body));return Response.json(true)}
   throw new Error("Unexpected request");
 };
 const handler=createHandler({env,fetchImpl});
 return {send:(body={jobIds:[job]})=>handler(new Request("https://db.example.test/functions/v1/job-notification",{method:"POST",headers:{authorization:"Bearer user","Content-Type":"application/json"},body:JSON.stringify(body)})),stats:()=>({sends,finished,claims})};
}
test("checks manager, scope and mailbox before any delivery",async()=>{
 const denied=fixture({role:"operator"});assert.equal((await denied.send()).status,403);assert.equal(denied.stats().sends,0);
 for(const options of [{tokenScope:"bad"},{mailbox:"wrong@example.test"}]){const f=fixture(options);assert.equal((await (await f.send()).json()).failed,1);assert.equal(f.stats().claims,0);assert.equal(f.stats().sends,0)}
 const bad=fixture();assert.equal((await bad.send({jobIds:[job],email:"other@example.test"})).status,400);assert.equal(bad.stats().sends,0);
 const ready=fixture();assert.equal((await (await ready.send({readiness:true})).json()).ready,true);assert.equal(ready.stats().sends,0);
});
test("confirmed Gmail result recorded once; duplicate or skipped claims do not send",async()=>{
 const f=fixture();assert.equal((await (await f.send()).json()).sent,1);assert.deepEqual(f.stats(),{sends:1,claims:1,finished:[{p_id:id,p_state:"sent",p_message_id:"message1"}]});
 for(const state of ["already","skipped","unknown"]){const dup=fixture({claimState:state});assert.equal((await (await dup.send()).json())[state],1);assert.equal(dup.stats().sends,0)}
});
test("ambiguous Gmail POST never automatically retries",async()=>{
 const f=fixture({failure:"send"});assert.equal((await (await f.send()).json()).unknown,1);assert.deepEqual(f.stats().finished,[{p_id:id,p_state:"unknown",p_message_id:null}]);assert.equal(f.stats().sends,1);
});
