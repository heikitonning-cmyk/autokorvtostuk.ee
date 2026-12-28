// Explicit manager photo mail, using the same verified company Google mailbox as job notices.
const sender="info@tostuk24.ee";
const gmail="https://gmail.googleapis.com/gmail/v1/users/me/";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const email=/^[A-Za-z0-9._%+!-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const gmailId=/^[A-Za-z0-9_-]{1,160}$/;
const scope="https://www.googleapis.com/auth/gmail.modify";
export const maxPhotos=10,maxBytes=10*1024*1024;
const clean=v=>typeof v==="string"?v.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g," ").trim().slice(0,250):"";
const encoder=new TextEncoder();
const encodeBytes=bytes=>{
 let binary="";
 for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
 return btoa(binary);
};
const encode=v=>encodeBytes(encoder.encode(v));
const wrap=v=>v.match(/.{1,76}/g)?.join("\r\n")||"";
const base64url=value=>encode(value).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
export function mimePhoto(bytes){
 const match=(offset,...values)=>values.every((v,i)=>bytes[offset+i]===v);
 if(match(0,255,216,255))return ["image/jpeg","jpg"];
 if(match(0,137,80,78,71,13,10,26,10))return ["image/png","png"];
 if(match(0,71,73,70,56)&&(bytes[4]===55||bytes[4]===57)&&bytes[5]===97)return ["image/gif","gif"];
 if(match(0,82,73,70,70)&&match(8,87,69,66,80))return ["image/webp","webp"];
 if(match(4,102,116,121,112)){
  const brands=String.fromCharCode(...bytes.subarray(8,12));
  if(["heic","heix","hevc","hevx","mif1","msf1"].includes(brands))return ["image/heic","heic"];
  if(["avif","avis"].includes(brands))return ["image/avif","avif"];
 }
 return null;
}
export function rawMessage(claim,photos){
 if(!uuid.test(claim.id??"")||!uuid.test(claim.job_id??"")||typeof claim.recipient!=="string"||claim.recipient.length>254||!email.test(claim.recipient)||photos.length<1||photos.length>maxPhotos||photos.reduce((n,p)=>n+p.length,0)>maxBytes)throw new Error("Invalid attachments");
 const boundary="photos-"+claim.id;
 const subject="=?UTF-8?B?"+encode("Töö fotod") +"?=";
 const body=["Tere!","","Saadame Teile objekti tööde fotod.",...(clean(claim.address)?["Objekt: "+clean(claim.address)]:[]),"","Lugupidamisega","Euro Kapital OÜ / Autokorvtõstuk"].join("\r\n");
 const lines=["From: =?UTF-8?B?"+encode("Autokorvtõstuk")+"?= <"+sender+">","To: "+claim.recipient,"Subject: "+subject,
 "Message-ID: <tostuk24.photos."+claim.id+"@app.autokorvtostuk.ee>","MIME-Version: 1.0",'Content-Type: multipart/mixed; boundary="'+boundary+'"',"",
 "--"+boundary,"Content-Type: text/plain; charset=UTF-8","Content-Transfer-Encoding: base64","",wrap(encode(body))];
 photos.forEach((p,i)=>{
  const kind=mimePhoto(p);if(!kind)throw new Error("Unsupported photo type");
  const [mime,extension]=kind,name="foto-"+(i+1)+"."+extension;
  lines.push("--"+boundary,"Content-Type: "+mime+'; name="'+name+'"',"Content-Transfer-Encoding: base64",'Content-Disposition: attachment; filename="'+name+'"',"",wrap(encodeBytes(p)));
 });
 lines.push("--"+boundary+"--","");
 return base64url(lines.join("\r\n"));
}
export function trustedPhotoUrl(value,root){
 try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&(
 u.origin===new URL(root).origin&&u.pathname.startsWith("/storage/v1/object/sign/job-photos/")||
 /^(?:[a-z0-9-]+\.)*dropboxusercontent\.com$/i.test(u.hostname)
 )?u:null;}catch{return null;}
}
async function download(fetchImpl,value,root,remaining){
 let url=trustedPhotoUrl(value,root);if(!url)throw new Error("Photo URL not trusted");
 let response;
 for(let i=0;i<4;i++){
  response=await fetchImpl(url.href,{redirect:"manual",signal:AbortSignal.timeout(15000)});
  if(![301,302,303,307,308].includes(response.status))break;
  const location=response.headers.get("location");
  if(!location)throw new Error("Photo unavailable");
  await response.body?.cancel();
  url=trustedPhotoUrl(new URL(location,url).href,root);if(!url)throw new Error("Photo URL not trusted");
 }
 if(!response?.ok||!response.body)throw new Error("Photo unavailable");
 if(Number(response.headers.get("content-length"))>remaining){await response.body.cancel();throw new Error("size")}
 const reader=response.body.getReader(), out=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>remaining)throw new Error("size");out.push(value)}}
 catch(e){await reader.cancel();throw e}
 const bytes=new Uint8Array(total);let at=0;for(const chunk of out){bytes.set(chunk,at);at+=chunk.length}
 if(!mimePhoto(bytes))throw new Error("Unsupported photo type");return bytes;
}
export function createHandler({env,fetchImpl=fetch}){
 const root=env("SUPABASE_URL"),anon=env("SUPABASE_ANON_KEY"),service=env("SUPABASE_SERVICE_ROLE_KEY");
 const request=async(url,options)=>{
  const response=await fetchImpl(url,{...options,redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error("Upstream request failed");return response.json();
 };
 const rpc=(name,args)=>request(root+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:service,Authorization:"Bearer "+service,"Content-Type":"application/json"},body:JSON.stringify(args)});
 async function connect(){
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
 }
 return async req=>{
  const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
  if(req.method!=="POST")return reply({error:"Method not allowed"},405);
  const auth=req.headers.get("authorization");
  if(!/^Bearer \S+$/.test(auth??""))return reply({error:"Logi sisse."},401);
  if(!root||!anon||!service)return reply({error:"Foto saatmise ühendus puudub."},503);
  let user;
  try{user=await request(root+"/auth/v1/user",{headers:{apikey:anon,Authorization:auth}})}
  catch{return reply({error:"Logi sisse."},401)}
  if(!uuid.test(user.id??"")||user.is_anonymous===true)return reply({error:"Keelatud."},403);
  try{
   const profiles=await request(root+"/rest/v1/users?id=eq."+user.id+"&select=active,role",{headers:{apikey:anon,Authorization:auth}});
   if(profiles?.length!==1||profiles[0].active!==true||profiles[0].role!=="manager")return reply({error:"Ainult juhile."},403);
  }catch{return reply({error:"Ainult juhile."},403)}
  let input;
  try{if(Number(req.headers.get("content-length"))>8192)return reply({error:"Vigane päring."},413);
   const raw=await req.text();if(raw.length>8192)return reply({error:"Vigane päring."},413);input=JSON.parse(raw);
  }catch{return reply({error:"Vigane päring."},400)}
  if(!input||Object.keys(input).length!==4||input.confirm!==true||!uuid.test(input.jobId??"")||typeof input.recipient!=="string"||input.recipient.length>254||!email.test(input.recipient)||!Array.isArray(input.photoIds)||!input.photoIds.length||input.photoIds.length>maxPhotos||input.photoIds.some(id=>typeof id!=="string"||!uuid.test(id))||new Set(input.photoIds.map(id=>id.toLowerCase())).size!==input.photoIds.length)return reply({error:"Kontrolli fotode valikut ja saajat."},400);
  let claim;
  try{claim=await rpc("claim_job_photo_mail",{p_actor:user.id,p_job:input.jobId,p_photo_ids:input.photoIds,p_recipient:input.recipient})}
  catch{return reply({state:"failed",error:"Foto saatmist ei alustatud."},503)}
  if(["already","unknown","invalid"].includes(claim?.state))return reply({state:claim.state});
  if(claim?.state!=="claimed"||!uuid.test(claim.id??""))return reply({state:"unknown"});
  const finish=async(state,id=null)=>{
   try{return await rpc("finish_job_photo_mail",{p_id:claim.id,p_state:state,p_message_id:id})===true?state:"unknown"}
   catch{return "unknown"}
  };
  let send,raw;
  try{
   if(claim.job_id!==input.jobId.toLowerCase()||claim.recipient!==input.recipient.toLowerCase()||!Array.isArray(claim.photo_ids)||claim.photo_ids.length!==input.photoIds.length||claim.photo_ids.some(id=>!input.photoIds.map(x=>x.toLowerCase()).includes(id)))throw new Error("Invalid claim");
   const photos=[];let remaining=maxBytes;
   for(const id of claim.photo_ids){
    // Use the signed-in manager's existing photo-archive view, even for Dropbox-only photos.
    const result=await request(root+"/functions/v1/photo-archive",{method:"POST",headers:{apikey:anon,Authorization:auth,"Content-Type":"application/json"},body:JSON.stringify({action:"view",photoId:id})});
    const bytes=await download(fetchImpl,result.url,root,remaining);
    photos.push(bytes);remaining-=bytes.length;
   }
   raw=rawMessage(claim,photos);send=await connect();
  }catch(e){const state=await finish("failed");return reply({state,error:state==="failed"?(e?.message==="size"?"Fotode kogumaht ületab 10 MB. Vali vähem fotosid.":"Fotode saatmist ei alustatud. Kontrolli nende kättesaadavust ja proovi uuesti."):undefined})}
  let state="unknown",messageId=null;
  try{
   const result=await send(raw);
   if(gmailId.test(result?.id??"")&&(!result.labelIds||result.labelIds.includes("SENT"))){state="sent";messageId=result.id}
  }catch{/* Ambiguous Gmail POST: never retry. */}
  return reply({state:await finish(state,messageId)});
 };
}
