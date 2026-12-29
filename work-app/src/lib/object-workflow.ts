import { agreementDisplay } from './agreement-display.ts'
import { defaultCustomerPricing, newJobPricing, type CustomerPricing } from './customer-pricing.ts'
import type { PriceSettings } from './domain.ts'

export type BillingMode='fixed'|'hourly'
export type WorkRow={id:string;label:string;quantity:number;unit:string;rate:number;kind:'base'|'extra';approved:boolean;declined?:boolean}
export type JobTemplate='lift_rent'|'lift_work'|'no_lift'
/** Täisarvuline arvutus (kogus tuhandikes): sama tulemus nagu andmebaasi numeric-arvutusel. */
export const rowAmount=(r:WorkRow)=>Math.round(Math.round(r.quantity*1000)*r.rate/1000)
export const billingMode=(p:CustomerPricing):BillingMode=>p.billing_mode??(!p.lift_enabled&&p.agreed_total!=null?'fixed':'hourly')
export const billableRows=(rows:WorkRow[])=>rows.filter(r=>r.kind==='base'||r.approved)
export const rowsTotal=(rows:WorkRow[])=>billableRows(rows).reduce((sum,r)=>sum+rowAmount(r),0)
export const extraTotal=(p:CustomerPricing)=>rowsTotal((p.work_rows??[]).filter(r=>r.kind==='extra'))
export const baseTotal=(p:CustomerPricing)=>p.work_rows===undefined?p.agreed_total??0:rowsTotal(p.work_rows.filter(r=>r.kind==='base'))
export function validateRows(rows:WorkRow[],mode:BillingMode) {
  if(!Array.isArray(rows)||rows.length>80||new Set(rows.map(r=>r?.id)).size!==rows.length)throw Error('Kontrolli tööridu: kuni 80 kordumatut rida.')
  for(const r of rows) {
    if(!r||typeof r.id!=='string'||!r.id||r.id.length>120||typeof r.label!=='string'||!r.label.trim()||r.label.length>200||typeof r.unit!=='string'||!r.unit.trim()||r.unit.length>30||!['base','extra'].includes(r.kind)||typeof r.approved!=='boolean'||(r.declined!==undefined&&typeof r.declined!=='boolean')||(r.declined&&(r.approved||r.kind!=='extra'))||(r.kind==='base'&&(!r.approved||mode==='hourly'))||!Number.isFinite(r.quantity)||r.quantity<=0||r.quantity>100000||Math.abs(r.quantity*1000-Math.round(r.quantity*1000))>1e-5||!Number.isSafeInteger(r.rate)||r.rate<0||r.rate>99999999||rowAmount(r)>999999999)throw Error('Kontrolli töö nimetust, kogust, ühikut, hinda ja kinnitust.')
  }
  if(rowsTotal(rows)>999999999)throw Error('Tööridade summa ületab lubatud piiri.')
}
export function validateWorkflow(p:CustomerPricing){
  if(p.billing_mode!==undefined&&!['fixed','hourly'].includes(p.billing_mode))throw Error('Kontrolli hinnastamise viisi.')
  if(p.work_rows!==undefined){
    const mode=billingMode(p);validateRows(p.work_rows,mode)
    if(mode==='fixed'&&p.agreed_total!==rowsTotal(p.work_rows))throw Error('Kokkuleppehind peab võrduma kinnitatud tööridade summaga.')
    if(mode==='hourly'&&p.agreed_total!==null)throw Error('Tunnipõhise arvestuse puhul ei saa fikseerida summat.')
  }
  if(p.billing_mode==='fixed'&&p.agreed_total===null)throw Error('Sisesta kokkuleppehind või töörida.')
  if(p.team_ids!==undefined&&(!Array.isArray(p.team_ids)||p.team_ids.length>50||new Set(p.team_ids).size!==p.team_ids.length||p.team_ids.some(id=>typeof id!=='string'||!/^([0-9a-f]{8}-){1}[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))))throw Error('Kontrolli töö meeskonda.')
  if(p.appointment_confirmed!==undefined&&typeof p.appointment_confirmed!=='boolean')throw Error('Kontrolli tööaja kinnitust.')
  for(const n of [p.driver_travel_before_minutes,p.driver_travel_after_minutes])if(n!==undefined&&(!Number.isInteger(n)||n<0||n>1440))throw Error('Kontrolli juhi eeldatavat sõiduaega.')
  if(p.estimate_minutes!==undefined&&p.estimate_minutes!==null&&(!Number.isInteger(p.estimate_minutes)||p.estimate_minutes<1||p.estimate_minutes>1440))throw Error('Eeldatav kestus peab olema 1–1440 minutit.')
  if(p.other_cost_cents!==undefined&&(!Number.isSafeInteger(p.other_cost_cents)||p.other_cost_cents<0||p.other_cost_cents>999999999))throw Error('Kontrolli objekti kulusid.')
  for(const [key,max] of [['invoice_reference',150],['invoice_buyer',150],['invoice_cc',254]] as const)if(p[key]!==undefined&&(typeof p[key]!=='string'||p[key]!.length>max))throw Error('Kontrolli arve andmeid.')
  if(p.invoice_cc&&!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(p.invoice_cc.trim()))throw Error('Kontrolli arve koopia e-posti.')
  if(p.contact_email!==undefined&&(typeof p.contact_email!=='string'||p.contact_email.length>254||p.contact_email!==''&&!/^[A-Za-z0-9._%+!-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(p.contact_email)))throw Error('Kontrolli objekti kontakti e-posti.')
}
export function withWorkRows(p:CustomerPricing,mode:BillingMode,rows:WorkRow[]):CustomerPricing {
  validateRows(rows,mode)
  return {...p,billing_mode:mode,work_rows:rows,agreed_total:mode==='fixed'?rowsTotal(rows):null}
}
export function editableWorkRows(p:CustomerPricing,note=''):WorkRow[]{
  if(p.work_rows!==undefined)return p.work_rows
  if(billingMode(p)!=='fixed'||p.agreed_total===null)return []
  const matched=agreementDisplay(note,p.agreed_total).rows
  const items=matched.length?matched:[{label:'Kokkulepitud töö',amount:p.agreed_total}]
  return items.map((item,i)=>({id:`import-${i+1}`,label:item.label,quantity:1,unit:'kmpl',rate:item.amount,kind:'base',approved:true}))
}
export function continuationPricing(p:CustomerPricing):CustomerPricing {
  const next={...p,team_time_plans:undefined,billed_minutes:null,operator_minutes:null,helper_minutes:null,estimate_minutes:null,driver_travel_before_minutes:undefined,driver_travel_after_minutes:undefined,appointment_confirmed:false,other_cost_cents:undefined}
  // One fixed agreement for the series. A continuation starts without a repeated price;
  // the manager can then add a separate agreed charge deliberately.
  if(billingMode(p)==='fixed')return withWorkRows(next,'fixed',[])
  if(p.work_rows!==undefined)return withWorkRows(next,'hourly',[])
  return next
}
export function priceTemplate(settings:PriceSettings,template:JobTemplate):CustomerPricing {
  const base=defaultCustomerPricing(settings)
  if(template==='no_lift')return withWorkRows({...base,lift_enabled:false,minimum:0,drive_minutes:0,km:0},'fixed',[])
  return withWorkRows({...newJobPricing(settings),operator_work:template==='lift_work'},'hourly',[])
}
export function jobCrew(p:CustomerPricing|undefined|null,driver:string|null|undefined){return [...new Set([...(p?.team_ids??[]),...(driver?[driver]:[])])]}
export function objectStage(job:{status:string;planned_date?:string|null;customer_pricing?:CustomerPricing|null},invoice?:{status:string}|null){
 if(job.status==='tuhistatud')return 'Tühistatud'
 if(invoice?.status==='paid')return 'Makstud'
 if(invoice&&invoice.status!=='draft')return 'Arve saadetud'
 if(['completed','tehtud','vajab_jareltegevust'].includes(job.status))return 'Töö valmis'
 if(['teel','toob'].includes(job.status))return 'Töös'
 if(!job.planned_date)return 'Ootel · aeg määramata'
 return job.customer_pricing?.appointment_confirmed?'Aeg kinnitatud':'Esialgne aeg'
}
export function jobCostSummary(income:number|null,wage:number|null,other:number|undefined){
 const cost=wage==null||other===undefined?null:wage+other
 return {cost,remainder:cost==null||income==null?null:income-cost}
}
export function duplicatePricing(p:CustomerPricing):CustomerPricing{
 const clean={...p,driver_travel_before_minutes:undefined,driver_travel_after_minutes:undefined,appointment_confirmed:false,team_ids:[],team_time_plans:undefined,invoice_reference:undefined,invoice_buyer:undefined,invoice_cc:undefined,contact_email:undefined,other_cost_cents:undefined,billed_minutes:null,operator_minutes:null,helper_minutes:null,non_billable:false}
 return p.work_rows===undefined?clean:withWorkRows(clean,billingMode(p),p.work_rows.filter(r=>r.kind==='base').map(r=>({...r})))
}
export type ExtraRequest={id:string;job_id:string;label:string;quantity:number;unit:string;created_at?:string}
export function proposalRow(request:ExtraRequest):WorkRow{return {id:`proposal-${request.id}`,label:request.label,quantity:Number(request.quantity),unit:request.unit,rate:0,kind:'extra',approved:false}}
export function proposalDecision(request:ExtraRequest,rows:WorkRow[]){const row=rows.find(r=>r.id===`proposal-${request.id}`);return row?.approved?'approved':row?.declined?'declined':'pending'}
export const unresolvedProposals=(requests:ExtraRequest[],rows:WorkRow[])=>requests.filter(r=>proposalDecision(r,rows)==='pending')
