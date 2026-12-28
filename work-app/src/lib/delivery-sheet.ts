import { customerPrice, initialCustomerPricing, type PricingJob } from './customer-pricing.ts'
import { billingMode,billableRows,editableWorkRows,rowAmount } from './object-workflow.ts'
import { invoiceRecipientDefaults } from './invoice-recipient.ts'
import type { PriceSettings } from './domain.ts'

export type SheetInput = { registryCode?:string; deliveryMethod?:'email'|'einvoice'|'later'; withoutSignature?:boolean; date:string; start:string; end:string; nextDay:boolean; transport:'city'|'km'|'free'; km:number; operatorWork:boolean; customer:string; billingAddress:string; contact:string; email:string; signer:string }
export type Signature = number[][][]
export type SheetJob = PricingJob & { id:string; updated_at?:string; planned_date?:string; planned_time?:string; planned_end_time?:string; payer_name?:string; object_name?:string; address?:string; contact_phone?:string; description?:string; website_booking_details?:unknown; customer?:{registry_code?:string; name?:string; billing_address?:string; phone?:string; email?:string}; vehicle?:{registration_number?:string} }
export function sheetDefaults(job:SheetJob):SheetInput {
  const recipient=invoiceRecipientDefaults(job)
  return {date:job.planned_date??'',start:job.planned_time?.slice(0,5)??'',end:job.planned_end_time?.slice(0,5)??'',nextDay:false,
    transport:job.customer_pricing&&billingMode(job.customer_pricing)==='fixed'?'free':(job.customer_pricing?.km??job.estimated_km??0)>0?'km':'city',km:Number(job.customer_pricing?.km??job.estimated_km??0),operatorWork:job.customer_pricing?.operator_work??job.operator_does_work??false,
    ...recipient,deliveryMethod:'later',signer:''}
}
export function validateSheetInput(value:unknown):SheetInput {
  if(!value||typeof value!=='object') throw new Error('Kontrolli saatelehe andmeid.')
  const v=value as SheetInput
  for(const k of ['customer','billingAddress','contact','email','signer'] as const) if(typeof v[k]!=='string'||v[k].length>300) throw new Error('Kontrolli tellija andmeid.')
  if(v.withoutSignature!==undefined&&typeof v.withoutSignature!=='boolean') throw new Error('Kontrolli kinnitamise viisi.')
  if(!v.customer.trim()||(!v.withoutSignature&&!v.signer.trim())) throw new Error('Sisesta tellija ja allkirjastaja nimi.')
  if(typeof v.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v.date)||!Number.isFinite(Date.parse(v.date))||new Date(v.date).toISOString().slice(0,10)!==v.date) throw new Error('Kontrolli kuupäeva.')
  if(![v.start,v.end].every(s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s))||typeof v.nextDay!=='boolean'||typeof v.operatorWork!=='boolean') throw new Error('Sisesta tegelik töö algus ja lõpp.')
  if(!['city','km','free'].includes(v.transport)||!Number.isFinite(v.km)||v.km<0||v.km>10000||Math.abs(v.km*100-Math.round(v.km*100))>1e-6||(v.transport==='km'&&v.km<=0)) throw new Error('Sisesta edasi-tagasi kilomeetrid.')
  const registryCode=typeof v.registryCode==='string'?v.registryCode.trim():''
  const deliveryMethod=v.deliveryMethod===undefined?'later':v.deliveryMethod
  if(!['email','einvoice','later'].includes(deliveryMethod)) throw new Error('Vali arve saatmise viis.')
  if((registryCode||deliveryMethod==='einvoice')&&!/^\d{8}$/.test(registryCode)) throw new Error('Sisesta maksja 8-kohaline registrikood.')
  if(deliveryMethod==='email'&&!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(v.email.trim())) throw new Error('Sisesta arve saaja e-post.')
  return {registryCode,deliveryMethod,withoutSignature:v.withoutSignature===true,date:v.date,start:v.start,end:v.end,nextDay:v.nextDay,transport:v.transport,km:v.transport==='km'?v.km:0,operatorWork:v.operatorWork,customer:v.customer.trim(),billingAddress:v.billingAddress.trim(),contact:v.contact.trim(),email:v.email.trim(),signer:v.withoutSignature?'':v.signer.trim()}
}
export function deliverySnapshot(job:SheetJob,settings:PriceSettings,raw:unknown) {
  const noCharge=job.customer_pricing?.non_billable===true
  const input=validateSheetInput(noCharge?{...(raw as SheetInput),start:'00:00',end:'00:00',nextDay:false,transport:'city',km:0,operatorWork:false}:raw)
  const minute=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3))
  const minutes=minute(input.end)-minute(input.start)+(input.nextDay?1440:0)
  if(!noCharge&&(minutes<=0||minutes>1440)) throw new Error('Töö lõpp peab olema pärast algust (kuni 24 tundi).')
  const p=initialCustomerPricing(job,settings)
  // Explicit fixed agreements include their base rows and approved extras. Legacy lift
  // estimates continue to use actual time. No-lift legacy agreements remain payable.
  const fixed=!noCharge&&billingMode(p)==='fixed'
  if(fixed){input.transport='free';input.km=0;input.operatorWork=false}
  else p.agreed_total=null
  p.billed_minutes=minutes;p.operator_minutes=minutes;p.helper_minutes=minutes
  p.operator_work=fixed?false:input.operatorWork
  // One round trip: fixed city charge OR distance, never both. An agreed drive time is kept; 60 min is only the default.
  p.drive_minutes=!fixed&&input.transport==='city'?(p.drive_minutes||60):0
  p.km=!fixed&&input.transport==='km'?input.km:0
  // Ettevõtte sisekulu ja juhi sõiduaja hinnang ei kuulu tellija dokumenti.
  delete p.other_cost_cents;delete p.driver_travel_before_minutes;delete p.driver_travel_after_minutes
  const result=customerPrice(p,input.start,input.end)
  const rows:{label:string;unit:string;quantity:number;rate:number;amount:number}[]=[]
  const add=(label:string,unit:string,quantity:number,rate:number,amount:number)=>{if(amount&&!noCharge) rows.push({label,unit,quantity,rate,amount})}
  if(fixed) {
    for(const row of billableRows(editableWorkRows(p)))add(row.label,row.unit,row.quantity,row.rate,rowAmount(row))
  } else {
  add('Objektile ja tagasisõit',input.transport==='city'?'kmpl':'km',input.transport==='city'?1:input.km,input.transport==='city'?result.drive:p.km_rate,result.drive+result.distance)
  add('Tõstukitööd','h',minutes/60,p.lift_rate,result.lift)
  add('Juht','h',minutes/60,p.driver_rate,result.driver)
  add('Operaator teostab tööd','h',minutes/60,p.operator_rate,result.operator)
  add('Abilised','inim-tund',minutes/60*p.helper_count,p.helper_rate,result.helper)
  add('Hinnakorrektsioon','kmpl',1,p.adjustment,p.adjustment)
  add('Miinimumtasu täitmine','kmpl',1,result.minimumTopUp,result.minimumTopUp)
  for(const row of billableRows((p.work_rows??[]).filter(r=>r.kind==='extra')))add(row.label,row.unit,row.quantity,row.rate,rowAmount(row))
  }
  return {version:1,workflow_version:1 as const,jobId:job.id,input,object:job.object_name||job.address||'',address:job.address||'',description:job.description||'',vehicle:p.lift_enabled?(job.vehicle?.registration_number||'543 CTJ'):'Tõstukita',supplier:{name:'Euro Kapital OÜ',registry:'17401393',address:'Vikerlase 5-5, Tallinn',phone:'55567630'},minutes,pricing:p,rows,total:result.total!,sourceUpdatedAt:job.updated_at??null}
}
export type DailySnapshot=ReturnType<typeof deliverySnapshot>
export type DeliverySnapshot=DailySnapshot & {days?:DailySnapshot[]}
export type SheetDayInput=Pick<SheetInput,'date'|'start'|'end'|'nextDay'|'transport'|'km'|'operatorWork'> & {jobId:string}
/** Mille poolest erineb saatelehe transport plaanitud hinnast. */
export function transportNotice(job:SheetJob,input:Pick<SheetInput,'transport'|'km'>):string {
  const p=job.customer_pricing
  if(!p||p.non_billable||billingMode(p)==='fixed') return ''
  const planned=p.km>0?'km':p.drive_minutes>0?'city':'free'
  if(planned==='free'&&input.transport!=='free') return 'Selle objekti plaanis transporti ei olnud. Kodulehe hinnakirja järgi lisandub Tallinnas 1 tund sõitu ja väljaspool Tallinna 1 €/km. Vali „Tasuta”, kui lepiti kokku teisiti.'
  if(planned!=='free'&&input.transport==='free') return 'Plaanitud hinnas oli transporditasu, saatelehel praegu ei ole.'
  if(planned==='km'&&input.transport==='km'&&input.km!==p.km) return `Plaanis oli ${p.km.toLocaleString('et-EE')} km.`
  return ''
}
/** Price each day with its existing pricing, then sum; never price the overnight gap. */
export function seriesDeliverySnapshot(jobs:SheetJob[],settings:PriceSettings,raw:unknown,rawDays:unknown,rootId:string):DeliverySnapshot {
  if(jobs.length===1&&!Array.isArray(rawDays)) return deliverySnapshot(jobs[0],settings,raw)
  if(!Array.isArray(rawDays)||rawDays.length!==jobs.length||new Set(rawDays.map(d=>d?.jobId)).size!==jobs.length) throw new Error('Saatelehel peavad olema kõik selle töö päevad ühe korra.')
  const common=raw as SheetInput
  const days=jobs.map(job=>{
    const day=rawDays.find(d=>d?.jobId===job.id)
    if(!day||day.date!==job.planned_date) throw new Error('Töö päevad on muutunud. Ava saateleht uuesti.')
    return deliverySnapshot(job,settings,{...common,date:day.date,start:day.start,end:day.end,nextDay:day.nextDay,transport:day.transport,km:day.km,operatorWork:day.operatorWork})
  })
  if(!days.length) throw new Error('Töö päevi ei leitud.')
  return {...days[0],version:2,jobId:rootId,days,minutes:days.reduce((n,d)=>n+d.minutes,0),total:days.reduce((n,d)=>n+d.total,0),
    rows:days.flatMap(d=>d.rows.map(row=>({...row,label:`${d.input.date.split('-').reverse().join('.')} · ${row.label}`})))}
}
export type SavedSheet={sheet_number:string;sheet_year:number;sheet_sequence:number;id:string; job_id:string;snapshot:DeliverySnapshot;signature:Signature;signed_at:string;created_by:string}
export function validateSignature(value:unknown):Signature {
  if(!Array.isArray(value)||value.length<1||value.length>100) throw new Error('Palun lisa tellija allkiri.')
  let count=0,distance=0
  for(const stroke of value) {
    if(!Array.isArray(stroke)||!stroke.length) throw new Error('Allkiri ei ole korrektne.')
    for(let i=0;i<stroke.length;i++) {
      const p=stroke[i];count++
      if(!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||p[0]<0||p[0]>600||p[1]<0||p[1]>200||count>10000) throw new Error('Allkiri ei ole korrektne.')
      if(i) distance+=Math.hypot(p[0]-stroke[i-1][0],p[1]-stroke[i-1][1])
    }
  }
  if(count<3||distance<10) throw new Error('Palun joonista tellija allkiri.')
  return value as Signature
}

