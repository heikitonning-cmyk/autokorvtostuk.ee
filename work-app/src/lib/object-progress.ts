import {isCompletedJob} from './status.ts'
export type ProgressStep={label:string;state:'done'|'current'|'todo'}
export type NextAction={label:string;href:string}
type Job={id:string;status:string;planned_date?:string|null;planned_time?:string|null;driver_employee_id?:string|null;actual_work_time?:unknown;customer_pricing?:{lift_enabled?:boolean;non_billable?:boolean}|null}
/** Üks töövoog: plaan → töö → saateleht → arve → makstud. Ainult kuvamiseks; olekuid ei muuda. */
export function jobProgress(job:Job,invoice:{status:string}|null|undefined,pendingExtras=0):{steps:ProgressStep[];next:NextAction|null}|null {
  if(job.status==='tuhistatud')return null
  const href=`/manager/jobs/${job.id}`,free=job.customer_pricing?.non_billable===true
  const planned=!!job.planned_date&&!!job.planned_time&&(job.customer_pricing?.lift_enabled===false||!!job.driver_employee_id)
  const sheet=!!job.actual_work_time,finished=isCompletedJob(job)
  const issued=!!invoice&&invoice.status!=='draft',paid=invoice?.status==='paid'
  // Tehtud samm on tehtud ka siis, kui varasem jäi vahele (nt arve ilma plaanitud kellaajata).
  const done=free?[planned||finished,finished]:[planned||sheet||finished||issued,sheet||finished||issued,sheet,issued,paid]
  const labels=free?['Plaan','Töö']:['Plaan','Töö','Saateleht','Arve','Makstud']
  const current=done.findIndex(d=>!d)
  const steps=labels.map((label,i):ProgressStep=>({label,state:done[i]?'done':i===current?'current':'todo'}))
  let next:NextAction|null=null
  if(paid)next=null
  else if(issued)next={label:'Märgi arve makstuks',href:`${href}#job-invoice`}
  else if(!job.planned_date&&!sheet&&!finished)next={label:'Määra kuupäev ja meeskond',href:`${href}?edit=work`}
  else if(!planned&&!sheet&&!finished)next={label:'Täienda aega ja juhti',href:`${href}?edit=work`}
  else if(free)next=null
  else if(pendingExtras>0&&!sheet)next={label:`Kinnita lisatööd (${pendingExtras})`,href:`${href}?edit=pricing`}
  else if(!sheet)next={label:'Täida saateleht',href:`${href}?show=documents#delivery-sheet`}
  else if(!invoice)next={label:'Märgi töö lõpetatuks',href:`${href}#start-invoice`}
  else next={label:'Kontrolli ja saada arve',href:`${href}#job-invoice`}
  return {steps,next}
}
