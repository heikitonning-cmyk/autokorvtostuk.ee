import {analyze,fromJob,draft,kinds,sections,checklist,iso,okDate,cents} from "./ledger.js";
const uid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const id=v=>/^[1-9]\d{0,8}$/.test(String(v));
const fail=t=>{throw new FinanceError(t)};
export class FinanceError extends Error{}
// Only this error type contains a bounded, redacted diagnostic safe to persist.
class RikRequestError extends FinanceError{}
function rikFailure(cfg,status,value){
 const secrets=[cfg.permit?.pass,cfg.permit?.pub,cfg.permit?.id,cfg.proxy?.basicAuth?.username,cfg.proxy?.basicAuth?.password]
   .filter(v=>typeof v==="string"&&v.length).sort((a,b)=>b.length-a.length);
 const cleanMessage=value=>{
   let text=value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim();
   for(const secret of secrets)text=text.replaceAll(secret,"[peidetud]");
   return text.replace(/\b(?:x-auth-key|authorization)\s*[:=]\s*[^;,]+/gi,"[autentimine peidetud]")
     .replace(/\b(?:Bearer|Basic)\s+[^\s,;]+/gi,"[autentimine peidetud]")
     .replace(/\beyJ[A-Za-z0-9_.-]+/g,"[peidetud]").replace(/[A-Za-z0-9+/_=-]{48,}/g,"[peidetud]")
     .replace(/\{.*\}/g,"[andmed peidetud]").slice(0,250);
 };
 const messages=Array.isArray(value?.messages)?value.messages.filter(v=>typeof v==="string").slice(0,3).map(cleanMessage).filter(Boolean):[];
 const code=Number.isSafeInteger(value?.code)?", kood "+value.code:"";
 return new RikRequestError(("RIK "+([401,403].includes(status)?"ei lubanud päringut":"ei kinnitanud toimingut")+" (HTTP "+status+code+")."+(messages.length?" "+messages.join("; "):"")).slice(0,500));
}
async function errorResponse(response){
 const reader=response.body?.getReader();
 if(!reader)return null;
 const decoder=new TextDecoder();let size=0,text="";
 try{
   for(;;){
     const {done,value}=await reader.read();if(done)break;
     size+=value.byteLength;
     if(size>65536){await reader.cancel().catch(()=>{});return null;}
     text+=decoder.decode(value,{stream:true});
   }
   return JSON.parse(text+decoder.decode());
 }catch{return null}finally{reader.releaseLock()}
}
const failureMessages={
 client_create:"Uue kliendi loomise kinnitust ei saadud.",
 client_verify:"Loodud kliendi andmeid ei saanud kinnitada.",
 invoice_prepare:"Arve andmeid ei saanud saatmiseks ette valmistada.",
 invoice_create:"Arve loomise kinnitust ei saadud.",
 invoice_verify:"Loodud arve andmeid ei saanud kinnitada.",
 invoice_register:"Arve kinnitamine e-arveldajas jäi kontrollimata.",
 registration_verify:"Kinnitatud arve andmeid ei saanud kontrollida.",
 delivery_options:"Arve saatmisvõimalust ei saanud kinnitada.",
 invoice_deliver:"Arve kohaletoimetamise kinnitust ei saadud."
};
const routes={sale:'sale_invoices',purchase:'purchase_invoices',payment:'transactions',journal:'journals',accounts:'accounts',settings:'invoice_info',currencies:'currencies',clients:'clients',products:'products',vat:'vat_info'};
const err={duplicate:"Sama töö, arvenumbri või perioodi mustand on juba olemas. Ava olemasolev dokument.",conflict:"Dokument on muutunud. Värskenda loendit ja ava see uuesti.",expired:"Kinnitus aegus. Ava uus eelvaade.",job:"Töö, summa või saateleht muutus. Kontrolli neid tõstukiäpis.",actor:"Ainult aktiivne juhataja saab saatmist kinnitada."};
export function clean(kind,src) {
 if(!Object.hasOwn(kinds,kind)||!src||typeof src!=="object")fail("Tundmatu dokument.");
 const b=draft(kind).body;
 const str=(v,max=280)=>{
   if(typeof v!=="string"||v.length>max||/[\0-\x08]/.test(v))fail("Kontrolli andmeid ja väljade pikkust.");
   return v.trim();
 };
 for(const k of Object.keys(b))if(typeof b[k]==="string")b[k]=str(src[k]??"",["note","allocation","activity"].includes(k)?5000:300);
 if(!okDate(b.date))fail("Kontrolli kuupäeva.");
 if(b.lines){
   if(!Array.isArray(src.lines)||!src.lines.length||src.lines.length>80)fail("Lisa 1–80 rida.");
   const keys=Object.keys(b.lines[0]);b.lines=src.lines.map(l=>Object.fromEntries(keys.map(k=>[k,str(l?.[k]??"",k==="label"?200:50)])));
 }
 if(b.basis!==undefined&&!['net','gross'].includes(b.basis))fail("Kontrolli hinna liiki.");
 if(kind==="payment"&&!['in','out'].includes(b.direction))fail("Kontrolli makse suunda.");
 if(kind==="annual"){
   for(const period of ["now","prev"])for(const [,set] of sections)for(const k of Object.keys(set))b[period][k]=str(src[period]?.[k]??"",25);
   b.checks=checklist.map((_,i)=>src.checks?.[i]===true);
   if(!okDate(b.end)||b.end<=b.date)fail("Kontrolli perioodi algust ja lõppu.");
 }
 return b;
}
function readPermit(input) {
  const values = {};
  const data = (input || "").trim();
  if (!data) return {issue:"rik_key_missing"};
  if (data.length > 16384) return {issue:"rik_key_format"};
  for (const raw of data.split(/\r\n?|\n/)) {
    const m = raw.trim().match(/^(ApiKey\s+ID|ApiKey\s+public\s+value|Password)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const label=m[1].toLowerCase().replace(/\s+/g," ");
    if (Object.hasOwn(values,label)) return {issue:"rik_multiple_fields"};
    values[label]=m[2];
  }
  const id=values["apikey id"], pub=values["apikey public value"], pass=values.password;
  if (!id || !pub || !pass) return {issue:"rik_key_incomplete",present:{id:!!id,public_value:!!pub,password:!!pass}};
  if (!/^[\da-f]{32}$/i.test(id) || !/^[A-Za-z0-9+/_=-]{16,4096}$/.test(pub) ||
      /[\x00-\x1f\x7f]/.test(pass)) return {issue:"rik_key_format"};
  return {id,pub,pass};
}
export function settings(env){
 const permit=readPermit(env("RIK_API_KEY"));
 let proxy;
 try{
   const u=new URL(env("FIXIE_URL"));
   if(["http:","https:"].includes(u.protocol)&&u.hostname.endsWith(".usefixie.com")&&u.username&&u.password&&u.pathname==="/"&&!u.search&&!u.hash)
    proxy={url:"https://"+u.hostname+":443",basicAuth:{username:decodeURIComponent(u.username),password:decodeURIComponent(u.password)}};
 }catch{}
 const ok=!!proxy&&!permit.issue&&!!env("FIXIE_IPS");
 // Effective permissions are a strict server allowlist. No write permission by default.
 const scopes=new Set(ok?["accounts.read","currencies.read","settings.read","vat.read",...(env("EK_RIK_SCOPES")||"").split(/[,\s]+/)]:[]);
 const read=Object.keys(routes).filter(k=>scopes.has(k+".read"));
 const write=["sale","purchase","journal"].filter(k=>read.includes(k)&&scopes.has(k+".draft"));
 return {ok,permit,proxy,caps:{ok,read,write,send:write.includes("sale")&&read.includes("clients")&&scopes.has("sale.deliver")}};
}
export async function connect(cfg,path,method="GET",body){
 if(!cfg.ok)fail("Ühenduse seaded on puudulikud.");
 const {permit,proxy}=cfg,bytes=new TextEncoder(),time=new Date().toISOString().slice(0,19);
 const signing=await crypto.subtle.importKey("raw",bytes.encode(permit.pass),{name:"HMAC",hash:"SHA-384"},false,["sign"]);
 const mac=await crypto.subtle.sign("HMAC",signing,bytes.encode(permit.id+":"+time+":/v1/"+path.split("?")[0]));
 const client=Deno.createHttpClient({proxy});
 try{
   const r=await fetch("https://rmp-api.rik.ee/v1/"+path,{method,client,redirect:"error",signal:AbortSignal.timeout(10500),
    headers:{Accept:"application/json",...(body===undefined?{}:{"Content-Type":"application/json"}),"X-AUTH-KEY":permit.pub+":"+btoa(String.fromCharCode(...new Uint8Array(mac))),"X-AUTH-QUERYTIME":time},
    body:body===undefined?undefined:JSON.stringify(body)});
   if(!r.ok)throw rikFailure(cfg,r.status,await errorResponse(r));
   const value=await r.json();
   if(method!=="GET"&&value?.code!==0)throw rikFailure(cfg,r.status,value);
   return value;
 }finally{client.close()}
}
export function readResult(key,value){
 let rows=Array.isArray(value)?value:(value.items||[value]);
 if(!Array.isArray(rows))fail("Ootamatu RIK-i vastus.");
 const fields={
 accounts:"id name_est account_type_est is_valid",currencies:"id name_est name",settings:"invoice_company_name cl_templates_id",vat:"vat_number",
 clients:"id name code",products:"id name code unit net_price",sale:"id number client_name create_date gross_price cl_currencies_id status payment_status",
 purchase:"id number client_name create_date gross_price cl_currencies_id status payment_status",payment:"id date type description amount cl_currencies_id status",
 journal:"id number effective_date title registered"
 }[key].split(" ");
 return {items:rows.map(row=>Object.fromEntries(fields.filter(k=>["string","boolean","number"].includes(typeof row[k])).map(k=>[k,row[k]]))),
  pages:Number(value.total_pages)||1,page:Number(value.current_page)||1};
}
export function payload(d){
 const b=d.body,a=analyze(d);
 if(a.issues.length)fail(a.issues[0]);
 if(d.kind==="journal")return {effective_date:b.date,title:b.title,document_number:b.number,cl_currencies_id:"EUR",postings:b.lines.map(l=>({
   accounts_id:Number(l.account),type:cents(l.debit)>0?"D":"C",amount:Math.max(cents(l.debit)||0,cents(l.credit)||0)/100,cl_currencies_id:"EUR"}))};
 if(!['sale','purchase'].includes(d.kind)||!id(b.client)||b.number.length>30||!b.lines.every(l=>id(l.product)))fail("Kontrolli arve numbrit, partneri RIK-i tunnust ja iga rea toote või artikli tunnust.");
 const sale=d.kind==="sale";
 if(sale&&!id(b.template))fail("Lisa arve malli RIK-i tunnus.");
 const term=(Date.parse(b.due)-Date.parse(b.date))/86400000;
 if(term>9999)fail("Maksetähtaeg on liiga pikk.");
 return {clients_id:+b.client,client_name:b.party,create_date:b.date,journal_date:b.date,term_days:term,cl_currencies_id:"EUR",
   ...(sale?{sale_invoice_type:"INVOICE",cl_templates_id:+b.template,cl_countries_id:"EST",number_suffix:b.number,show_client_balance:false}:{number:b.number,vat_price:a.tax/100}),
   ...(sale?{}:{gross_price:a.total/100}),notes:b.note,items:b.lines.map((l,i)=>{
     const amount=cents(l.qty,3)/1000;
     const row={custom_title:l.label,unit:l.unit,amount};
     if(!sale)return {...row,total_net_price:a.lines[i].net/100,cl_purchase_articles_id:+l.product,vat_rate_dropdown:l.vat};
     // RIK computes sales totals from the writable net unit price. Both
     // total_net_price and the document gross total are read-back values.
     const net=a.lines[i].net,unit=Math.round(net/amount);
     if(!Number.isSafeInteger(unit)||unit<=0||Math.round(unit*amount)!==net)
       fail("Arverea ühikuhind ei anna täpset summat. Kontrolli kogust ja hinda.");
     return {...row,products_id:+l.product,unit_net_price:unit/100,vat_rate:cents(l.vat)/100};
   })};
}
function verifiedSaleBody(d,clientId,total){
 const b=d.body,body=payload({...d,body:{...b,client:String(clientId)}});
 const line=body.items[0];
 if(body.items.length!==1||line.amount!==1||line.unit!=="kmpl"||line.vat_rate!==0||
    !Number.isSafeInteger(total)||total<=0||cents(line.unit_net_price)!==total)
   fail("Arverea hind ei ühti allkirjastatud saatelehe summaga.");
 body.number_prefix=b.number.slice(0,1);body.number_suffix=b.number.slice(1);
 return body;
}
function identityMatches(inv,body,remoteId){
 const l=inv?.items?.[0],expected=body.items[0];
 return inv?.id===remoteId&&inv.clients_id===body.clients_id&&inv.cl_currencies_id==="EUR"&&
   inv.number===body.number_prefix+body.number_suffix&&inv.create_date===body.create_date&&
   inv.term_days===body.term_days&&Array.isArray(inv.items)&&inv.items.length===1&&
   l.products_id===expected.products_id&&l.custom_title===expected.custom_title&&
   cents(l.amount,3)===1000&&l.unit===expected.unit&&cents(l.vat_rate)===0&&
   (l.discount_amount==null||cents(l.discount_amount)===0)&&
   (l.discount_percent==null||cents(l.discount_percent)===0)&&
   Array.isArray(inv.deliveries)&&inv.deliveries.length===0;
}
function priceMatches(inv,total){
 const l=inv.items[0];
 return cents(inv.gross_price)===total&&cents(inv.net_price)===total&&cents(l.unit_net_price)===total&&
   cents(l.total_net_price)===total&&cents(l.vat_amount)===0;
}
export function signed(f,d){
 if(!f?.signed||!f.sheet_id||!f.sheet||!f.customer||f.status!=="draft"||f.delivery||f.total<=0||f.amount_cents!==f.total)
  fail("Kontrolli allkirja, lõpetatud töö summat ja arve olekut. Uuesti saatmine on blokeeritud.");
 if(!["email","einvoice"].includes(f.method))fail("Allkirjastatud saatelehel puudub saatmisviis. Arvelda käsitsi.");
 const email=f.method==="email";
 if(email&&!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(f.email||""))fail("Arve saaja e-post puudub.");
 if((!email||f.code)&&!/^\d{8}$/.test(f.code||""))fail("Kontrolli registrikoodi.");
 if(d){
  const b=d.body;
  if(d.state!=="draft"||d.job_id!==f.job_id||d.kind!=="sale"||b.party!==f.customer||b.party.length>200||b.code!==(f.code||"")||b.date!==iso()||
     analyze(d).total!==f.total||b.lines.length!==1||b.lines[0].label!=="Tõstukiteenus vastavalt saatelehele nr "+f.sheet||
     cents(b.lines[0].qty,3)!==1000||b.lines[0].unit!=="kmpl")
    fail("Kontrolli mustandis tänast kuupäeva, maksjat, registrikoodi, saatelehe rida ja allkirjastatud kogusummat.");
 }
 return {send_email:email,send_einvoice:!email,...(email?{email_addresses:f.email}:{})};
}

// Limited to the authenticated owner-manager's signed job workflow.
// Generic finance editor permissions remain unchanged.
const managerSend=(actor,cfg,env)=>actor==="7a526b14-5852-422c-8dcf-14afbc726fb1"&&cfg.ok&&env("EK_JOB_SEND_DISABLED")!=="true";
const norm=s=>String(s||"").trim().toLowerCase().replace(/\s+/g," ");
async function pages(cfg,path,transport){
 const out=[];
 for(let n=1,last=1;n<=last;n++){
  const p=await transport(cfg,path+(n===1?"":"?page="+n));
  const count=Number(p.total_pages);
  if(!Array.isArray(p.items)||!Number.isInteger(count)||count<0||count>30||
    (n>1&&count!==last)||((count||p.items.length)&&Number(p.current_page)!==n)||(!count&&p.items.length)||(!p.items.length&&n<count))
    fail("E-arveldaja loend jäi poolikuks. Proovi uuesti.");
  out.push(...p.items);last=count;
 }
 return out;
}
// A historical, inconclusive delivery can only be inspected here. Never claim,
// clear a lock, generate an approval token or write to the external ledger.
async function reviewJob(f,d,cfg,transport){
 if(!f?.signed||f.delivery!=="unknown"||!d||d.kind!=="sale"||d.job_id!==f.job_id||
    d.body?.delivery?.sheet_id!==f.sheet_id||!f.sheet||!f.customer||!d.body.number||
    !okDate(f.workday)||!Number.isSafeInteger(f.total)||f.total<=0)
   fail("Selle arve varasemat katset ei saanud üheselt tuvastada.");
 const code=String(f.code||d.body.delivery.code||"");
 const read=path=>transport(cfg,path,"GET");
 const clients=await pages(cfg,"clients",(_,path)=>read(path));
 const same=clients.filter(c=>(code&&String(c.code)===code)||norm(c.name)===norm(f.customer));
 const sales=await pages(cfg,"sale_invoices",(_,path)=>read(path));
 const sheet=String(f.sheet);
 const matching=[];
 for(const x of sales){
   if(!Number.isSafeInteger(x?.id)||x.id<1||!okDate(x.create_date)||!x.number||cents(x.gross_price)==null)
     fail("E-arveldaja arveloendit ei saanud üheselt kontrollida.");
   const number=String(x.number)===String(d.body.number);
   const party=same.some(c=>String(c.id)===String(x.clients_id))||norm(x.client_name)===norm(f.customer);
   const amount=cents(x.gross_price)===f.total;
   const note=String(x.notes||"").includes(sheet);
   if(!number&&!note&&!(x.create_date>=f.workday&&(amount||party)))continue;
   if(matching.length>=6)fail("Võimalikke vasteid on mitu. Kontrolli neid e-arveldajas.");
   const detail=await read("sale_invoices/"+x.id);
   if(String(detail.number)!==String(x.number)||!Array.isArray(detail.items))fail("Võimaliku arve andmed jäid kontrollimata.");
   const reference=note||String(detail.notes||"").includes(sheet)||detail.items.some(l=>String(l.custom_title||"").includes(sheet));
   const reasons=[number&&"number",reference&&"saateleht",party&&"klient",amount&&"summa"].filter(Boolean);
   matching.push(String(x.number).slice(0,30)+" ("+reasons.join(", ")+")");
 }
 const clientInfo=same.length?"Kliendikaardi vasteid "+same.length+".":"Nime ega registrikoodi järgi kliendikaarti ei leitud.";
 const finding=matching.length?"Võimalikud vasted "+matching.join(", ")+".":"Arvenumbrile "+d.body.number+" ega saatelehele "+sheet+" vastet ei leitud. Alates tööpäevast pole ka sama kliendi ega sama summaga arvet.";
 return {review:"Kontrollitud "+sales.length+" müügiarvet. "+finding+" "+clientInfo+" Saatmise lukk jäi alles."};
}
async function resolveJob(f,cfg,transport){
 const clients=await pages(cfg,"clients",transport);
 const matches=clients.filter(c=>!c.is_deleted&&((f.code&&String(c.code)===f.code)||norm(c.name)===norm(f.customer)));
 const c=matches[0];
 if(matches.length>1||(c&&(!id(c.id)||!c.is_client||norm(c.name)!==norm(f.customer)||(f.code&&String(c.code)!==f.code))))
   fail("Kliendi nimi või registrikood ei ühti üheselt e-arveldaja kliendikaardiga.");
 if(!c&&!f.code)fail("Uue ettevõtte lisamiseks sisesta registrikood.");
 const sales=await pages(cfg,"sale_invoices",transport);
 const year=iso().slice(2,4);
 const numbers=sales.map(x=>String(x.number)).filter(x=>x.startsWith(year)&&/^\d{5}$/.test(x)).map(Number);
 const next=String(Math.max(Number(year+"000"),...numbers)+1);
 if(!next.startsWith(year)||next.length!==5)fail("Kontrolli arvenumbrite seeriat.");
 if(sales.some(x=>String(x.number)===next||String(x.notes||"").match(new RegExp("saateleh\\w*\\s*(?:nr\\.?\\s*)?"+String(f.sheet).replace(/\D/g,"")+"\\b","i"))))
   fail("Selle saatelehe viide on juba e-arveldajas. Kontrolli olemasolevat arvet.");
 for(const x of sales.filter(x=>x.create_date>=f.workday&&c&&x.clients_id===c.id&&cents(x.gross_price)===f.total)){
   const existing=await transport(cfg,"sale_invoices/"+x.id);
   if(!Array.isArray(existing.items)||existing.items.some(l=>String(l.custom_title).includes(f.sheet))||
      (x.create_date===f.workday&&!existing.items.some(l=>/saateleh/i.test(l.custom_title))))
     fail("Sama kliendi võimaliku topeltarve tõttu kontrolli e-arveldaja arvet "+x.number+".");
 }
 return {client:c?String(c.id):"",number:next};
}
export async function finance(input,{env,rpc,actor,transport=connect}) {
 const cfg=settings(env);
 const call=async(func,p_op,p={})=>{
   const r=await rpc(func,{p_op,p});
   if(r?.error)fail(err[r.error]||"Kontrolli dokumenti.");
   return r;
 };
 const db=(op,p)=>call("ek_finance",op,p);
 const {id:docId,rev,job_id,op}=input;
 const dispatch=(op,p={})=>call("ek_dispatch",op,{...p,job_id,actor});
 const check=()=>{if(!uid.test(docId)||!Number.isInteger(rev)||rev<0)fail("Vigane versioon.")};
 const confirm=()=>{check();if(input.confirm!==true||!uid.test(input.token))fail("Kinnita konkreetne eelvaade.")};
 if(op==="fin_capabilities")return {send:managerSend(actor,cfg,env)};
 if(!['fin_review','fin_preview','fin_send'].includes(op)||!uid.test(job_id))fail("Vigane päring.");
 let {fact:f,doc:d}=await dispatch("view");
 if(op==="fin_review"){
   if(input.confirm!==undefined||!managerSend(actor,cfg,env))fail("Kontrollimiseks puudub õigus või ühendus.");
   return reviewJob(f,d,cfg,transport);
 }
 if(f?.delivery)return {receipt:{state:f.delivery,method:f.method,sent_at:f.sent,invoice_number:d?.body?.number,
   failure_stage:f.delivery==="sent"?null:f.failure_stage??null,failure_message:f.delivery==="sent"?null:f.failure_message??null}};
 if(!managerSend(actor,cfg,env))fail("Juhataja saatmisõigus või ühendus puudub.");
 if(op==="fin_send")confirm();
 const dest=op==="fin_preview"?input.destination:d?.body?.delivery;
 if(!dest||!f||(op==="fin_send"&&dest.sheet_id!==f.sheet_id))fail("Ava uus eelvaade.");
 f={...f,method:dest.method,email:dest.method==="email"?String(dest.email||"").trim():"",code:String(f.code||dest.code||"").trim()};
 if(f.email.length>100||/[\r\n]/.test(f.email))fail("Kontrolli saaja e-posti.");
 signed(f);
 if(d&&(d.state!=="draft"||!d.body.delivery))fail("Kontrolli töö olemasolevat arvet arvevaates.");
 if(op==="fin_send"&&(!d||docId!==d.id||rev!==d.rev||input.version!==f.version||input.sheet_id!==f.sheet_id))fail("Ava uus eelvaade.");
 const resolved=await resolveJob(f,cfg,transport);
 if(f.number&&f.number!==resolved.number)fail("Kontrolli juba sisestatud arve numbrit e-arveldajas.");
 if(op==="fin_preview"){
   const auto=fromJob(f);
   if(d){auto.id=d.id;auto.rev=d.rev}
   Object.assign(auto.body,{client:resolved.client,template:"111",number:resolved.number});
   if(f.due)auto.body.due=f.due;
   Object.assign(auto.body.lines[0],{product:"1106764",vat:"0"});
   auto.body=clean("sale",auto.body);
   auto.body.delivery={method:f.method,code:f.code,email:f.email,sheet_id:f.sheet_id};
   signed(f,auto);
   const issues=analyze(auto).issues;if(issues.length)fail(issues[0]);
   d=await db("save",auto);
 }
 const channel=signed(f,d),a=analyze(d),b=d.body;
 if(b.client!==resolved.client||b.number!==resolved.number)fail("E-arveldaja andmed muutusid. Ava uus eelvaade.");
 if(op==="fin_preview"){
   const holder=await db("prepare",{id:d.id,rev:d.rev});
   return {approval:{newClient:!b.client,code:f.code,id:d.id,rev:d.rev,token:holder.challenge,version:f.version,sheet_id:f.sheet_id,number:b.number,party:b.party,
     date:b.date,due:b.due,total:a.total,vat:a.tax,destination:channel.send_email?f.email:"E-arve · "+f.code,description:b.lines[0].label,notes:b.note}};
 }
 if(b.client){
   const client=await transport(cfg,"clients/"+b.client);
   if((f.code&&String(client.code)!==f.code)||norm(client.name)!==norm(b.party)||!client.is_client||client.is_deleted)fail("Kontrolli kliendikaarti e-arveldajas.");
 }
 const claimed=await dispatch("claim",{id:docId,rev,token:input.token,version:f.version,sheet_id:f.sheet_id,total:a.total});
 let remote_id=null,result="unknown",stage="invoice_prepare",failure_stage=null,failure_message=null;
 try{
   let clientId=b.client;
   if(!clientId){
     stage="client_create";
     const created=await transport(cfg,"clients","POST",{is_client:true,is_supplier:false,is_member:false,is_juridical_entity:true,is_physical_entity:false,name:b.party,code:f.code,cl_code_country:"EST",cl_invoice_country:"EST",
       send_invoice_to_email:!!f.email,send_invoice_to_accounting_email:false,...(f.email?{email:f.email}:{})});
     if(!id(created.created_object_id))throw Error();
     clientId=String(created.created_object_id);
     stage="client_verify";
     const saved=await transport(cfg,"clients/"+clientId);
     if(!saved.is_client||String(saved.code)!==f.code||norm(saved.name)!==norm(b.party))throw Error();
   }
   stage="invoice_prepare";
   const body=verifiedSaleBody(d,clientId,f.total);
   stage="invoice_create";
   const r=await transport(cfg,"sale_invoices","POST",body);
   if(!Number.isSafeInteger(r.created_object_id)||r.created_object_id<=0)throw Error();
   remote_id=r.created_object_id;
   const path="sale_invoices/"+remote_id;
   const matches=invoice=>identityMatches(invoice,body,remote_id)&&priceMatches(invoice,f.total);
   stage="invoice_verify";
   const initial=await transport(cfg,path);
   if(!matches(initial)||initial.status!=="PROJECT"||initial.deliveries?.length)throw Error();
   stage="invoice_register";
   await transport(cfg,path+"/register","PATCH");
   stage="registration_verify";
   const registered=await transport(cfg,path);
   if(!matches(registered)||registered.status!=="CONFIRMED"||registered.deliveries?.length)throw Error();
   stage="delivery_options";
   const opts=await transport(cfg,path+"/delivery_options");
   if((channel.send_email?opts.can_send_email:opts.can_send_einvoice)!==true)throw Error();
   stage="invoice_deliver";
   const ack=await transport(cfg,path+"/deliver","PATCH",channel);
   if(ack.code!==0)throw Error();
   result="sent";
 }catch(error){
   failure_stage=stage;
   failure_message=error instanceof RikRequestError?error.message:failureMessages[stage];
 }
 const finished=await dispatch("finish",{id:d.id,rev:claimed.rev,remote_id,result,failure_stage,failure_message});
 if(result==="sent"){
   if(finished?.state!=="created"||finished.id!==d.id)fail("Saatmise salvestamist ei saanud kinnitada. Kontrolli e-arveldajat.");
   const saved=await dispatch("view");
   if(saved?.fact?.delivery!=="sent"||!saved.fact.sent||saved.doc?.id!==d.id||
      saved.doc.body?.number!==b.number||saved.fact.method!==f.method)fail("Saatmiskinnitust ei saanud kontrollida. Kontrolli e-arveldajat.");
   return {receipt:{state:"sent",sent_at:saved.fact.sent,method:saved.fact.method,invoice_number:b.number,failure_stage:null,failure_message:null}};
 }
 return {receipt:{state:result,sent_at:null,method:f.method,invoice_number:b.number,failure_stage,failure_message}};
}

