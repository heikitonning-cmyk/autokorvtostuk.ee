// Explicitly requested, one-way internal work notices. The recipient and job
// content come only from the saved job, never from the HTTP request.
const sender="info@tostuk24.ee";
const gmail="https://gmail.googleapis.com/gmail/v1/users/me/";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const email=/^[A-Za-z0-9._%+!-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const gmailId=/^[A-Za-z0-9_-]{1,160}$/;
const counts=()=>({sent:0,already:0,skipped:0,failed:0,unknown:0});
const scope="https://www.googleapis.com/auth/gmail.modify";
const text=(v,max)=>typeof v==="string"?v.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,max):"";
const encode=value=>btoa(Array.from(new TextEncoder().encode(value),c=>String.fromCharCode(c)).join(""));
const base64url=value=>encode(value).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
function workerTask(description){
  return (description??"").replace(/\\r\\n|\\n/g,"\n").split(/\r?\n|(?<=[.!?;])\s+/)
    .map(part=>part.trim())
    .filter(part=>part&&!/€|\b\d+(?:[.,]\d+)?\s*euro(?:t)?\b|https?:\/\/mail\.google\.com|^Kirjavahetus:|^(?:Hind on|Lõplik maksumus|Arveldus|Käibemaks|Kokkulepitud arvestus|Kokkulepe:|Lisatöömeeste sõidutasu|Kuvatud eeldatav hind)/i.test(part))
    .join("\n");
}
export function rawMessage(job) {
  if(!uuid.test(job.id)||!uuid.test(job.job_id)||typeof job.email!=="string"||job.email.length>254||!email.test(job.email))throw new Error("Invalid stored recipient");
  const date=/^\d{4}-\d{2}-\d{2}$/.test(job.date??"")?job.date.split("-").reverse().join("."):"Täpsustamisel";
  const start=/^\d{2}:\d{2}$/.test(job.start??"")?job.start:"";
  const end=/^\d{2}:\d{2}$/.test(job.end??"")?job.end:"";
  const details=workerTask(typeof job.description==="string"?job.description.slice(0,2000):"");
  const body=["Autokorvtõstuki tööplaanis on sulle määratud töö.","","Kuupäev: "+date,"Kellaaeg: "+(start||"täpsustamisel")+(end?" – "+end:""),
    "Aadress: "+text(job.address,500),...(details?["Tööülesanne: "+details]:[]),
    ...(text(job.phone,50)?["Tellija telefon: "+text(job.phone,50)]:[]),"","Ava töö äpis: https://app.autokorvtostuk.ee/operator/jobs/"+job.job_id,
    "Kui aeg või töö muutub, vaata viimast infot äpist."].join("\r\n");
  const subject="=?UTF-8?B?"+encode("Autokorvtõstuk – tööteavitus")+"?=";
  return base64url(["From: =?UTF-8?B?"+encode("Autokorvtõstuk")+"?= <"+sender+">","To: "+job.email,"Subject: "+subject,
    "Message-ID: <tostuk24.job."+job.id+"@app.autokorvtostuk.ee>","Date: "+new Date().toUTCString(),
    "MIME-Version: 1.0","Content-Type: text/plain; charset=UTF-8","Content-Transfer-Encoding: base64",
    "Auto-Submitted: auto-generated","",encode(body).match(/.{1,76}/g).join("\r\n")].join("\r\n"));
}
export function createHandler({env,fetchImpl=fetch}){
  const root=env("SUPABASE_URL"),anon=env("SUPABASE_ANON_KEY"),service=env("SUPABASE_SERVICE_ROLE_KEY");
  const request=async(url,options)=>{
    const response=await fetchImpl(url,{...options,redirect:"error",signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw new Error("Upstream request failed");
    return response.json();
  };
  const rpc=(name,args)=>request(root+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(args)});
  const connect=async()=>{
    const client=env("EK_GOOGLE_CLIENT_ID"),secret=env("EK_GOOGLE_CLIENT_SECRET");
    if(!client||!secret)throw new Error("Google configuration missing");
    const refresh=await rpc("ek_ai_google_mailbox",{p_mailbox:sender});
    if(typeof refresh!=="string"||!refresh)throw new Error("Google connection missing");
    const token=await request("https://oauth2.googleapis.com/token",{method:"POST",body:new URLSearchParams({client_id:client,client_secret:secret,grant_type:"refresh_token",refresh_token:refresh})});
    if(typeof token.access_token!=="string"||!token.access_token||!String(token.scope??"").split(/\s+/).includes(scope))throw new Error("Google send permission missing");
    const headers={Authorization:"Bearer "+token.access_token};
    const profile=await request(gmail+"profile",{headers});
    if(profile.emailAddress?.toLowerCase()!==sender)throw new Error("Unexpected mailbox");
    return raw=>request(gmail+"messages/send",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({raw})});
  };
  return async req=>{
    const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
    if(req.method!=="POST")return reply({error:"Method not allowed"},405);
    const auth=req.headers.get("authorization");
    if(!/^Bearer \S+$/.test(auth??""))return reply({error:"Sign in required"},401);
    if(!root||!anon||!service)return reply({error:"Configuration missing"},503);
    let user;
    try{user=await request(root+"/auth/v1/user",{headers:{apikey:anon,Authorization:auth}})}
    catch{return reply({error:"Sign in required"},401)}
    if(!uuid.test(user.id??"")||user.is_anonymous===true)return reply({error:"Access denied"},403);
    try{
      const profiles=await request(root+"/rest/v1/users?id=eq."+user.id+"&select=active,role",{headers:{apikey:anon,Authorization:auth}});
      if(profiles?.length!==1||profiles[0].active!==true||profiles[0].role!=="manager")return reply({error:"Manager required"},403);
    }catch{return reply({error:"Manager required"},403)}
    let input;
    try{
      if(Number(req.headers.get("content-length"))>8192)return reply({error:"Invalid request"},413);
      const raw=await req.text();if(raw.length>8192)return reply({error:"Invalid request"},413);
      input=JSON.parse(raw);
    }catch{return reply({error:"Invalid request"},400)}
    if(input?.readiness===true&&Object.keys(input).length===1){
      try{await connect();return reply({ready:true,mailbox:sender})}catch{return reply({ready:false,mailbox:sender})}
    }
    if(!input||Object.keys(input).length!==1||!Array.isArray(input.jobIds)||!input.jobIds.length||input.jobIds.length>50||input.jobIds.some(id=>typeof id!=="string"||!uuid.test(id)))return reply({error:"Invalid jobs"},400);
    const ids=[...new Set(input.jobIds.map(id=>id.toLowerCase()))],out=counts();
    let send;
    try{send=await connect()}catch{out.failed=ids.length;return reply(out)}
    await Promise.all(ids.map(async jobId=>{
      let claim;
      try{claim=await rpc("claim_job_work_notification",{p_actor:user.id,p_job:jobId})}
      catch{out.failed++;return}
      if(["already","skipped","unknown"].includes(claim?.state)){out[claim.state]++;return}
      if(claim?.state!=="claimed"||!uuid.test(claim.id??"")){out.unknown++;return}
      let raw;
      try{raw=rawMessage(claim)}
      catch{
        try{await rpc("finish_job_work_notification",{p_id:claim.id,p_state:"failed",p_message_id:null});out.failed++}catch{out.unknown++}
        return;
      }
      let state="unknown",messageId=null;
      try{
        const result=await send(raw);
        if(gmailId.test(result?.id??"")&&(!result.labelIds||result.labelIds.includes("SENT"))){state="sent";messageId=result.id}
      }catch{/* Following a Gmail POST, never guess or automatically retry. */}
      try{
        const recorded=await rpc("finish_job_work_notification",{p_id:claim.id,p_state:state,p_message_id:messageId});
        out[recorded===true?state:"unknown"]++;
      }catch{out.unknown++}
    }));
    return reply(out);
  };
}
