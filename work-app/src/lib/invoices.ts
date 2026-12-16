import { validDate } from './payroll.ts'
export type InvoiceState='draft'|'unpaid'|'paid'
export type InvoiceDeliveryReceipt={state:string;sent_at:string|null;method:string;invoice_number:string;failure_stage?:string|null;failure_message?:string|null}
export type InvoiceAssistantTask={
  id:string;job_id:string;state:'queued'|'running'|'failed'|'unknown'|'completed';
  requested_at:string;updated_at:string;expires_at:string;
  notification_state:'pending'|'sent'|'unknown'|'failed';notification_error?:string|null;failure_message?:string|null
}
export type InvoiceAssistantPreview={
  site:string|null;party:string;code:string|null;amount_cents:number;date:string;due:string;
  description:string;destination:string;method:string;sheet_number:string
}
export type TrackedInvoice={
  recipient_sheet?:string|null;recipient_email?:string|null;recipient_code?:string|null;
  rik?:{number:string;amount:number;local_number:string|null;local_party:string|null;issued:string|null;payment:string;synced:string}|null;
  receipt?:InvoiceDeliveryReceipt|null;
  payer_name?:string|null;job_id:string;status:InvoiceState;amount_cents:number|null;amount_override:boolean;invoice_number:string|null
  issued_on:string|null;due_on:string|null;paid_on:string|null;version:number;updated_at:string;updated_by:string|null
}
export function isInvoiceSent(receipt:InvoiceDeliveryReceipt|null|undefined,invoiceNumber?:string|null):receipt is InvoiceDeliveryReceipt&{state:'sent';sent_at:string} {
  return receipt?.state==='sent'&&typeof receipt.sent_at==='string'&&Number.isFinite(Date.parse(receipt.sent_at))
    &&typeof receipt.invoice_number==='string'&&receipt.invoice_number.trim().length>0
    &&(receipt.method==='email'||receipt.method==='einvoice')
    &&(invoiceNumber===undefined||receipt.invoice_number===invoiceNumber)
}
export function invoiceDeliveryStatus(receipt:InvoiceDeliveryReceipt):{tone:'success'|'pending'|'danger';heading:string;detail:string} {
  if(isInvoiceSent(receipt)) {
    return {tone:'success',heading:`✓ Arve saadetud · ${receipt.invoice_number}`,detail:`${receipt.method==='email'?'e-post':'e-arve'} · ${new Date(receipt.sent_at).toLocaleString('et-EE',{timeZone:'Europe/Tallinn'})}`}
  }
  if(receipt.state==='ready')return {tone:'pending',heading:'Mustand e-arveldajas · '+receipt.invoice_number,detail:'Summa on kontrollitud. Arve ootab saatmise kinnitust.'}
  if(receipt.state==='repairing')return {tone:'pending',heading:'Mustandi parandamine on pooleli',detail:'Saatmine on peatatud.'}
  if(receipt.state==='sending') return {tone:'pending',heading:'Arve saatmine on pooleli.',detail:'Saatmine on käivitatud. Tulemus ei ole veel kinnitatud.'}
  const stage=receipt.failure_stage??''
  const headings:Record<string,string>={
    client_create:'Arve loomine jäi pooleli kliendi lisamisel.',
    client_verify:'Arve loomine jäi pooleli kliendi lisamisel.',
    invoice_prepare:'Arve andmete ettevalmistamine ei õnnestunud.',
    invoice_create:'Arve loomise tulemust ei õnnestunud kinnitada.',
    invoice_verify:'Arve andmete kontrollimine ei õnnestunud.',
    invoice_register:'Arve kinnitamine e-arveldajas jäi pooleli.',
    registration_verify:'Arve kinnitamist ei õnnestunud kontrollida.',
    delivery_options:'Arve saatmisvõimalust ei õnnestunud kinnitada.',
    invoice_deliver:'Arve saatmise tulemust ei õnnestunud kinnitada.',
  }
  const knownStage=Object.hasOwn(headings,stage)
  const reason=typeof receipt.failure_message==='string'?receipt.failure_message.trim().slice(0,500):''
  const beforeInvoice=['client_create','client_verify','invoice_prepare'].includes(stage)
  return {
    tone:'danger',
    heading:knownStage?headings[stage]:'Arve saatmise tulemus vajab kontrollimist.',
    detail:[reason||(knownStage?'E-arveldaja ei kinnitanud toimingut.':'Varasema katse täpne veateade ei salvestunud.'),beforeInvoice?'Arve loomist e-arveldajas ei alustatud.':''].filter(Boolean).join(' '),
  }
}
export type InvoiceWithJob=TrackedInvoice&{job:{id:string;address:string|null;object_name:string|null;planned_date:string|null;estimated_total:number|null;customer:{name:string}|null;website_booking_details?:{name?:string;customerName?:string;customer_name?:string;contact_name?:string}|null}|null}
export function addCalendarDays(date:string,days:number):string {
  if(!validDate(date)||!Number.isInteger(days)||days<0||days>3650) throw new Error('Kontrolli maksetähtaega.')
  const result=new Date(Date.parse(date+'T12:00:00Z')+days*86400000).toISOString().slice(0,10)
  if(!validDate(result)) throw new Error('Kuupäev peab jääma aastatesse 2000–2099.')
  return result
}
export function dayDifference(from:string,to:string):number {
  return Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)
}
type ViewInvoice=Pick<TrackedInvoice,'status'|'due_on'> & Partial<TrackedInvoice>
export function rikMatch(i:ViewInvoice) {
  const r=i.rik
  return r&&i.status!=='draft'&&r.amount===i.amount_cents&&r.issued===i.issued_on&&r.local_number===i.invoice_number&&r.local_party===(i.payer_name??null)?r:null
}
export function settlement(i:ViewInvoice):InvoiceState|'pending'|'partial' {
  const r=rikMatch(i)
  if(r?.payment==='PAID')return 'paid'
  if(r?.payment==='PARTIALLY_PAID')return 'partial'
  return i.status==='paid'?'pending':i.status
}
export function invoiceBadge(invoice:ViewInvoice,today:string) {
  const state=settlement(invoice)
  if(state==='paid') return {label:'Makstud · e-arveldaja',tone:'paid'}
  if(state==='partial') return {label:'Osaliselt tasutud · e-arveldaja',tone:'unpaid'}
  if(state==='pending') return {label:'Äpis makstud · ootab kinnitust',tone:'unpaid'}
  if(invoice.status==='draft') return {label:'Arve tegemata',tone:'draft'}
  return invoice.due_on&&invoice.due_on<today?{label:'Maksetähtaeg ületatud',tone:'overdue'}:{label:'Tasumata',tone:'unpaid'}
}
export function dueLabel(due:string|null,today:string):string {
  if(!due) return ''
  const days=dayDifference(today,due)
  return days<0?`Tähtaeg ületatud ${-days} päeva`:days===0?'Tähtaeg täna':`Tähtajani ${days} päeva`
}
export const invoiceDate=(date:string|null)=>date?date.split('-').reverse().join('.'):'—'
export const invoiceCustomer=(invoice:InvoiceWithJob)=>invoice.payer_name?.trim()||invoice.job?.customer?.name||invoice.job?.website_booking_details?.customer_name||invoice.job?.website_booking_details?.contact_name||invoice.job?.website_booking_details?.customerName||invoice.job?.website_booking_details?.name||'Tellija määramata'
export function invoiceTotals(invoices:TrackedInvoice[],today:string) {
  return invoices.reduce((s,i)=>{
    if(i.status==='draft'){s.draft+=Number(i.amount_cents??0);if(i.amount_cents===null)s.unknown++}
    if(settlement(i)==='unpaid'){s.unpaid+=Number(i.amount_cents??0);if(i.due_on&&i.due_on<today)s.overdue+=Number(i.amount_cents??0)}
    return s
  },{draft:0,unpaid:0,overdue:0,unknown:0})
}
export function invoiceMatches(i:InvoiceWithJob,query:string) {
  const dates=[i.job?.planned_date,i.issued_on,i.due_on,i.paid_on].filter(Boolean) as string[]
  return [invoiceCustomer(i),i.job?.customer?.name,i.job?.address,i.job?.object_name,i.invoice_number,rikMatch(i)?.number,...dates,...dates.map(invoiceDate)]
    .join(' ').toLocaleLowerCase('et-EE').includes(query.trim().toLocaleLowerCase('et-EE'))
}
export function parseInvoiceAmount(value:string):number {
  const normalized=value.trim().replace(',','.')
  if(!/^\d{1,9}(\.\d{1,2})?$/.test(normalized)) throw new Error('Sisesta summa kuni kahe komakohaga.')
  const [whole,fraction='']=normalized.split('.')
  const amount=Number(whole)*100+Number(fraction.padEnd(2,'0'))
  if(amount>99999999999) throw new Error('Arve summa on liiga suur.')
  return amount
}

