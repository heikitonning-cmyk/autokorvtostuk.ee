import { invoiceDeliveryStatus, type InvoiceAssistantTask, type InvoiceDeliveryReceipt } from './invoices.ts'

type Progress={tone:'success'|'pending'|'danger';heading:string;detail:string}

export function invoiceAssistantStatus(task:InvoiceAssistantTask,receipt?:InvoiceDeliveryReceipt|null):Progress {
  if(receipt)return invoiceDeliveryStatus(receipt)
  const reason=typeof task.failure_message==='string'?task.failure_message.trim().slice(0,500):''
  const notificationReason=typeof task.notification_error==='string'?task.notification_error.trim().slice(0,500):''
  if(task.state==='running')return {tone:'pending',heading:'Assistent täidab arveülesannet',detail:'Arve loomine ja saatmine on pooleli. Saatmise linnuke lisandub pärast e-arveldaja kinnitust.'}
  if(task.state==='completed')return {tone:'danger',heading:'Arve saatmise kinnitus puudub',detail:'Assistendi ülesanne on lõppenud, kuid e-arveldaja saatmiskinnitust ei ole. Kontrolli arve tulemust.'}
  if(task.state==='unknown')return {tone:'danger',heading:'Arveülesande tulemus vajab kontrollimist',detail:reason||'Tulemust ei õnnestunud kinnitada. Enne uut katset tuleb e-arveldaja tulemus üle kontrollida.'}
  if(task.state==='failed')return {tone:'danger',heading:'Arveülesanne jäi pooleli',detail:reason||'Assistent ei saanud ülesannet lõpetada. Arve saatmine ei ole kinnitatud.'}
  if(task.state!=='queued')return {tone:'danger',heading:'Arveülesande olek vajab kontrollimist',detail:'Arve saatmine ei ole kinnitatud.'}
  if(task.notification_state==='sent')return {tone:'pending',heading:'Ülesanne Assistendile edastatud',detail:'Assistent saab kinnitatud arve koostada ja saata. Saatmise linnuke lisandub pärast e-arveldaja kinnitust.'}
  if(task.notification_state==='failed')return {tone:'danger',heading:'Ülesande edastamine Assistendile ebaõnnestus',detail:notificationReason||'Ülesanne on salvestatud, kuid korralduse edastamine ei õnnestunud. Arve saatmine ei ole kinnitatud.'}
  if(task.notification_state==='unknown')return {tone:'danger',heading:'Ülesande edastamise tulemus vajab kontrollimist',detail:notificationReason||'Ülesanne on salvestatud, kuid korralduse jõudmist Assistendini ei õnnestunud kinnitada.'}
  return {tone:'pending',heading:'Arveülesanne on salvestatud',detail:'Korralduse edastamine Assistendile on pooleli. Arve saatmine ei ole veel kinnitatud.'}
}

export function shouldPollInvoiceAssistant(task:InvoiceAssistantTask|null|undefined,receipt?:InvoiceDeliveryReceipt|null):boolean {
  return (task?.state==='queued'||task?.state==='running')&&(!receipt||receipt.state==='sending')
}

export function canPrepareInvoiceAssistant(task:InvoiceAssistantTask|null|undefined,receipt?:InvoiceDeliveryReceipt|null):boolean {
  return !receipt&&(!task||task.state==='failed')
}

export function readInvoiceAssistantToken(fragment:string):string|null {
  return /^#[A-Za-z0-9_-]{43}$/.test(fragment)?fragment.slice(1):null
}

export function takeInvoiceAssistantToken(
  location:{hash:string;pathname:string;search:string},
  history:{state:unknown;replaceState:(state:unknown,title:string,url:string)=>void},
):string|null {
  const fragment=location.hash
  if(fragment)history.replaceState(history.state,'',location.pathname+location.search)
  return readInvoiceAssistantToken(fragment)
}
