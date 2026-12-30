// Shared by the editor and server. Monetary calculations use integer cents.
export const kinds={sale:"Müügiarve",purchase:"Ostuarve",journal:"Kanne",payment:"Makse",annual:"Aastaaruanne"};
export const sections=[
 ["Vara",{cash:"Raha",claims:"Nõuded ja ettemaksed",stock:"Varud",fixed:"Põhivara",otherAssets:"Muu vara"}],
 ["Kohustised ja omakapital",{short:"Lühiajalised kohustised",long:"Pikaajalised kohustised",capital:"Osakapital",reserves:"Reservid ja muu omakapital",retained:"Eelmiste perioodide tulemus"}],
 ["Kasumiaruanne",{sales:"Müügitulu",otherIncome:"Muud äritulud",materials:"Kaubad, materjalid ja teenused",payroll:"Tööjõukulud",depreciation:"Kulum",otherCosts:"Muud ärikulud",finance:"Finantstulud ja -kulud (neto)",tax:"Tulumaks"}]
];
export const checklist=["Pangakonto saldo on võrreldud väljavõttega","Nõuded ja kohustised on üle kontrollitud","Põhivara ja kulum on kontrollitud","Maksud ja töötasud on kooskõlastatud","Saldod on võrreldud pearaamatuga","Lisad ja kasumi jaotamise ettepanek on üle vaadatud"];
export const iso=(dt=new Date())=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Tallinn"}).format(dt);
export function plus(day,count){return new Date(Date.parse(day+"T12:00:00Z")+count*86400000).toISOString().slice(0,10)}
export const okDate=v=>/^(19|20)\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&plus(v,0)===v;
export const money=n=>Number.isSafeInteger(n)?(n/100).toLocaleString("et-EE",{style:"currency",currency:"EUR"}):"—";
export const num=n=>(n/100).toFixed(2).replace(".",",");
export function cents(v,scale=2){
 const s=String(v??"").trim().replace(",",".");
 if(!new RegExp("^-?\\d{1,9}(?:\\.\\d{1,"+scale+"})?$").test(s))return null;
 const [whole,part=""]=s.replace("-","").split(".");
 return Number(whole+part.padEnd(scale,"0"))*(s.startsWith("-")?-1:1);
}
export function line(){return {label:"",qty:"1",price:"",unit:"tk",vat:"",product:""}}
export function posting(){return {account:"",debit:"",credit:""}}
export function draft(kind,date=iso()){
 const common={id:crypto.randomUUID(),rev:0,kind,state:"draft",job_id:null};
 let body={date,number:"",note:""};
 if(kind==="sale"||kind==="purchase")Object.assign(body,{party:"",code:"",address:"",due:plus(date,7),basis:"net",lines:[line()],client:"",template:""});
 if(kind==="journal")Object.assign(body,{title:"",lines:[posting(),posting()]});
 if(kind==="payment")Object.assign(body,{party:"",amount:"",direction:"in",title:""});
 if(kind==="annual")Object.assign(body,{date:date.slice(0,4)+"-01-01",end:date.slice(0,4)+"-12-31",now:{},prev:{},checks:[],activity:"",allocation:"",source:""});
 return {...common,body};
}
export function invoiceInfoForJob(j){
 const info=[j.lift_enabled===false?'Töö tõstukita':'',j.invoice_reference?'Tellimus: '+j.invoice_reference:'',j.invoice_buyer?'Ostja: '+j.invoice_buyer:''].filter(Boolean).join('\n');
 return info||undefined;
}
export function fromJob(j){
 const d=draft("sale");d.job_id=j.job_id;
 Object.assign(d.body,{party:j.customer||j.party||"",code:j.code||"",address:j.address||"",basis:"gross",note:[j.sheet?"Saateleht "+j.sheet:"",j.workday].filter(Boolean).join(" · ")});
 const info=invoiceInfoForJob(j);if(info)d.body.invoice_info=info;
 Object.assign(d.body.lines[0],{label:j.sheet?"Tõstukiteenus vastavalt saatelehele nr "+j.sheet:["Tõstukiteenus",j.site].filter(Boolean).join(", "),price:Number.isSafeInteger(j.total??j.amount_cents)?num(j.total??j.amount_cents):"",unit:"kmpl"});
 return d;
}
export function annual(values={}){
 const sum=keys=>keys.split(" ").reduce((a,k)=>a+(cents(values[k])||0),0);
 const profit=sum("sales otherIncome finance")-sum("materials payroll depreciation otherCosts tax");
 const assets=sum("cash claims stock fixed otherAssets"),debts=sum("short long"),equity=sum("capital reserves retained")+profit;
 return {assets,debts,equity,profit,diff:assets-debts-equity,sales:sum("sales")};
}
export function priceLine(l,basis){
 const unit=cents(l.price),q=cents(l.qty,3),vat=cents(l.vat);
 if(unit===null||unit<0||!q||q<0||!Number.isSafeInteger(unit*q)||unit*q>1e14)return null;
 const base=Math.round(unit*q/1000);
 if(vat===null||vat<0||vat>10000)return {amount:base};
 const net=basis==="gross"?Math.round(base*10000/(10000+vat)):base;
 const tax=basis==="gross"?base-net:Math.round(net*vat/10000);
 return {amount:base,net,tax,total:net+tax};
}
export function analyze({kind,body:b}){
 const issues=[];
 if(!okDate(b.date))issues.push("Kontrolli kuupäeva.");
 if(kind==="annual"){
   const now=annual(b.now),prev=annual(b.prev);
   if(!okDate(b.end)||b.end<=b.date)issues.push("Kontrolli perioodi algust ja lõppu.");
   if(b.end>iso())issues.push("Periood kestab veel.");
   if(!b.source?.trim())issues.push("Lisa saldode allikas.");
   if(!Object.values(b.now).some(v=>cents(v)!==null))issues.push("Sisesta aruandeperioodi saldod.");
   if([...Object.values(b.now),...Object.values(b.prev)].some(v=>v!==""&&cents(v)===null))issues.push("Kontrolli arvuvälju.");
   if(now.diff)issues.push("Bilansi vahe on "+money(now.diff)+".");
   if(prev.diff)issues.push("Võrdlusperioodi bilansi vahe on "+money(prev.diff)+".");
   const left=checklist.filter((_,i)=>!b.checks[i]).length;
   if(left)issues.push("Kontrollida on veel "+left+" punkti.");
   return {issues,now,prev,total:null};
 }
 if(kind==="journal"){
   let debit=0,credit=0;
   if(!b.title.trim())issues.push("Lisa kande selgitus.");
   if(b.lines.length<2)issues.push("Lisa vähemalt kaks rida.");
   b.lines.forEach((l,i)=>{
     const x=l.debit===""?0:cents(l.debit),y=l.credit===""?0:cents(l.credit);
     if(!/^[1-9]\d{0,8}$/.test(l.account)||x===null||y===null||x<0||y<0||(x>0)===(y>0))issues.push("Rida "+(i+1)+" vajab kontot ja üht positiivset summat.");
     debit+=x||0;credit+=y||0;
   });
   if(debit!==credit)issues.push("Deebeti ja kreediti vahe on "+money(debit-credit)+".");
   return {issues,debit,credit,total:debit===credit?debit:null};
 }
 if(!b.party?.trim())issues.push("Lisa tehingupartner.");
 if(kind==="payment"){
   const total=cents(b.amount);
   if(!(total>0))issues.push("Sisesta positiivne summa.");
   if(!b.number.trim()&&!b.title.trim())issues.push("Lisa arve number või selgitus.");
   return {issues,total};
 }
 if(!b.number.trim())issues.push("Lisa arve number.");
 if(!okDate(b.due)||b.due<b.date)issues.push("Kontrolli maksetähtaega.");
 if(!b.lines.length)issues.push("Lisa arverida.");
 let net=0,tax=0,complete=true;
 const lines=b.lines.map((l,i)=>{
   const p=priceLine(l,b.basis);
   if(!l.label.trim()||!l.unit.trim())issues.push("Täida rea "+(i+1)+" kirjeldus ja ühik.");
   if(!p||p.amount<=0)issues.push("Kontrolli rea "+(i+1)+" kogust ja hinda.");
   if(p&&p.tax===undefined)issues.push("Vali rea "+(i+1)+" käibemaks.");
   if(p?.total===undefined)complete=false;
   else {net+=p.net;tax+=p.tax}
   return p;
 });
 return {issues,lines,net:complete?net:null,tax:complete?tax:null,total:complete?net+tax:null};
}


