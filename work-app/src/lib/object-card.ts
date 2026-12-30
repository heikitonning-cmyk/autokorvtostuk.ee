import {customerPrice,type CustomerPricing} from './customer-pricing.ts'
import {billingMode,billableRows,editableWorkRows,rowAmount} from './object-workflow.ts'
import {euros} from './payroll.ts'
import type {ActualWorkTime} from './actual-work-time.ts'

export type ObjectEditSection='all'|'work'|'pricing'|'contact'|'times'
/** Keep dated payroll corrections available; undated jobs may be edited only while open. */
export function canEditJobTimes(job:{planned_date?:string|null;status?:string;continuation_root_id?:string|null},canEdit:boolean) {
  return job.status!=='tuhistatud'&&!job.continuation_root_id&&(!!job.planned_date||canEdit)
}
export function editSection(query:unknown):ObjectEditSection|null {
  if(query==='1')return 'all'
  return query==='work'||query==='pricing'||query==='contact'||query==='times'?query:null
}
export function editSectionVisibility(section:ObjectEditSection|null|undefined) {
  if(section==='times')return {work:false,pricing:false,contact:false}
  return {work:!section||section==='all'||section==='work',pricing:!section||section==='all'||section==='pricing',contact:!section||section==='all'||section==='contact'}
}
type PriceLine={label:string;amount:number}
type PriceJob={description?:string|null;customer_pricing?:CustomerPricing|null;estimated_total?:number|string|null;planned_time?:string|null;planned_end_time?:string|null;manager_notes?:{content?:string}|null;actual_work_time?:ActualWorkTime|null}
type PriceView={title:string;total:number|null;rows:PriceLine[];pending:PriceLine[];secondaryTotal:number|null;estimateMinutes?:number;unitHourlyRate?:number}
/** Planning estimate only. A written, explicit duration is a read-only legacy fallback.
 *  Never populate billed_minutes or signed time from this value. */
export function estimateDuration(p:CustomerPricing,description?:string|null):number|null {
  if(p.estimate_minutes!==undefined)return p.estimate_minutes
  const matches=[...(description??'').matchAll(/(?:^|[.\n]\s*)Eeldatav tööaeg\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:tundi|h)\s*(?=\.|\n|$)/gi)]
  if(matches.length!==1)return null
  const minutes=Math.round(Number(matches[0][1].replace(',','.'))*60)
  return Number.isInteger(minutes)&&minutes>=1&&minutes<=1440?minutes:null
}
export function unitHourlyRate(p:CustomerPricing){
  return (p.lift_enabled?p.lift_rate:0)+p.driver_rate+(p.operator_work?p.operator_rate:0)+p.helper_rate*p.helper_count
}
export function planningPrice(p:CustomerPricing,start:string,end:string,description?:string|null) {
  const price=customerPrice(p,start,end),estimateMinutes=estimateDuration(p,description)
  // Dates or an explicitly billed duration take precedence; the estimate does not persist in billable minutes.
  if(!p.non_billable&&billingMode(p)==='hourly'&&price.minutes===null&&estimateMinutes!==null){
    return {price:customerPrice({...p,billed_minutes:estimateMinutes},start,end),estimated:true,estimateMinutes}
  }
  return {price,estimated:false,estimateMinutes}
}
export function hourlyPriceLines(p:CustomerPricing,result:ReturnType<typeof customerPrice>):PriceLine[] {
  return [
    {label:`${p.driver_rate===0?'Tõstuk koos juhiga':'Tõstuk'} · ${euros(p.lift_rate)}/h`,amount:result.lift},
    {label:'Juht',amount:result.driver},{label:'Juht teeb töö',amount:result.operator},{label:`Abilised (${p.helper_count})`,amount:result.helper},
    {label:'Sõit',amount:result.drive},{label:`Transport (${p.km} km × ${euros(p.km_rate)}/km)`,amount:result.distance},
    {label:'Hinnakorrektsioon',amount:p.adjustment},{label:'Miinimumtasu täitmine',amount:result.calculated===null?0:result.minimumTopUp},
    ...billableRows((p.work_rows??[]).filter(r=>r.kind==='extra')).map(r=>({label:r.label,amount:rowAmount(r)})),
  ].filter(r=>r.amount!==0)
}
export function objectPriceView(job:PriceJob,invoice?:{status:string;amount_cents:number|null}|null):PriceView {
  const actual=job.actual_work_time,p=job.customer_pricing
  const view:PriceView={title:'Hind tellijale',total:null,rows:[],pending:[],secondaryTotal:null}
  if(actual){
    view.title='Hind saatelehel';view.total=actual.totalCents??null;view.rows=actual.rows?.filter(r=>r.amount!==0)??[]
  }else if(p?.non_billable){view.title='Tühisõit';view.total=0}
  else if(p){
    const rows=editableWorkRows(p,job.manager_notes?.content??'')
    view.pending=rows.filter(r=>r.kind==='extra'&&!r.approved&&!r.declined).map(r=>({label:r.label,amount:rowAmount(r)}))
    if(billingMode(p)==='fixed'){
      view.title='Kokkuleppehind';view.total=p.agreed_total
      view.rows=billableRows(rows).map(r=>({label:r.label,amount:rowAmount(r)}))
    }else{
      const plan=planningPrice(p,job.planned_time??'',job.planned_end_time??'',job.description)
      view.total=plan.price.total;view.rows=hourlyPriceLines(p,plan.price)
      if(plan.estimated){view.title='Eeldatav hind';view.estimateMinutes=plan.estimateMinutes??undefined}
      else if(view.total===null)view.unitHourlyRate=unitHourlyRate(p)
    }
  }else if(job.estimated_total!=null){
    const n=Number(job.estimated_total);view.total=Number.isFinite(n)?Math.round(n*100):null
  }
  if(invoice&&invoice.status!=='draft'&&invoice.amount_cents!=null){
    const total=Number(invoice.amount_cents)
    view.secondaryTotal=actual&&view.total!==total?view.total:null
    // An issued invoice can differ from its source sheet. Keep the source
    // breakdown visible only when that source is known and identify the difference.
    if(!actual)view.rows=[]
    view.total=total;view.title='Esitatud arve'
  }
  return view
}
export function knownCostBalance(income:number|null,wage:number|null,other:number|undefined) {
  if(income==null||wage==null)return {amount:null,partial:true}
  return {amount:income-wage-(other??0),partial:other===undefined}
}
/** Work contact for sharing photos, not a verified billing party or signed invoice recipient. */
export function photoContactEmail(job:{customer_pricing?:{contact_email?:unknown}|null;website_booking_details?:unknown;customer?:{email?:unknown}|null}){
 const valid=(v:unknown)=>typeof v==='string'&&v.trim().length<=254&&/^[A-Za-z0-9._%+!-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(v.trim())?v.trim():''
 const booking=job.website_booking_details&&typeof job.website_booking_details==='object'&&!Array.isArray(job.website_booking_details)?job.website_booking_details as {email?:unknown}:{}
 const listed=[{recipient:valid(job.customer_pricing?.contact_email),source:'objekti e-post'},{recipient:valid(booking.email),source:'tellimuse e-post'},{recipient:valid(job.customer?.email),source:'kliendikaardi e-post'}]
 return listed.find(item=>item.recipient)||{recipient:'',source:''}
}
