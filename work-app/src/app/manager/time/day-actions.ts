'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { createClient } from '@/lib/supabase/server'
import { customerPrice } from '@/lib/customer-pricing'
import { validDate, type ActionState } from '@/lib/payroll'

export async function saveWorkDay(_previous:ActionState,form:FormData):Promise<ActionState> {
  await requireUser('manager')
  const date=String(form.get('date')??'')
  const targetDate=String(form.get('targetDate')??date)
  let returnJobId:string|null=null
  let mail=''
  let notifyIds:string[]|null=null
  
  try {
    const payload=JSON.parse(String(form.get('payload')??''))
    if(!Array.isArray(payload.jobs)||payload.jobs.length>100)return {error:'Kontrolli objekte.'}
    try{for(const job of payload.jobs)customerPrice(job.customer_pricing,job.planned_time??'',job.planned_end_time??'')}catch(e){return {error:e instanceof Error?e.message:'Kontrolli objekti hinda.'}}
    if(!payload.waiting && !validDate(targetDate)) return {error:'Vali kuupäev või märgi Tulevikus / kuupäev määramata.'}
    if(typeof payload.returnJobId==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.returnJobId) && payload.jobs.some((j:{id:string})=>j.id===payload.returnJobId)) returnJobId=payload.returnJobId
    const db=await createClient()
    if(form.has('notifyJobIds')){
      const ids=JSON.parse(String(form.get('notifyJobIds')))
      if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!payload.jobs.some((j:{id:string})=>j.id===id))) return {error:'Kontrolli teavitatavaid töid.'}
      notifyIds=[...new Set<string>(ids)]
    }
    if(payload.details) {
      // Hinna või kontakti muutmine ei salvesta uuesti kogu päeva ega puuduta palgakirjeid.
      const job=payload.jobs.find((j:{id:string})=>j.id===payload.returnJobId)
      const version=payload.expected?.jobs?.find((j:{id:string})=>j.id===payload.returnJobId)?.updated_at
      if(!job||!version)return {error:'Töö andmed puuduvad. Ava töö uuesti.'}
      const {error}=await db.rpc('save_job_details',{p_job_id:job.id,p_expected_updated_at:version,p_patch:{customer_pricing:job.customer_pricing,contact_phone:job.contact_phone,payer_name:job.payer_name,manager_note:job.manager_note}})
      if(error)return {error:['P0001','23514','42501'].includes(error.code)?error.message:'Salvestamine ei õnnestunud. Sinu sisestus on alles; proovi uuesti.'}
    } else if(payload.waiting || payload.waitingOrigin) {
      const {error}=await db.rpc('save_waiting_jobs',{p_jobs:payload.jobs,p_expected:payload.expected,p_day:payload.day,p_workers:payload.workers,p_target_date:payload.waiting?null:targetDate,p_reason:payload.waitingReason??''})
      if(error)return {error:error.code==='23P01'?'Juhi tööaeg kattub eelmise või järgmise päeva tööajaga. Kontrolli algust ja lõppu.':['P0001','23514','42501'].includes(error.code)?error.message:'Salvestamine ei õnnestunud. Sinu sisestus on alles; proovi uuesti.'}
    } else {
    const common={p_request_id:payload.requestId,p_date:date,p_expected:payload.expected,p_day:payload.day,p_jobs:payload.jobs,p_workers:payload.workers}
    const {error}=payload.continuation
      ?await db.rpc('save_continuation_day',{...common,p_source_id:payload.continuation.sourceId,p_new_job_id:payload.continuation.newJobId,p_source_updated_at:payload.continuation.sourceUpdatedAt})
      :await db.rpc('save_dated_work_day',{...common,p_target_date:targetDate})
    if(error) {
      if(error.code==='23P01') return {error:'Ühel töölisel kattub päev mõne teise tööajaga, näiteks üle südaöö. Ühtegi muudatust ei salvestatud.'}
      if(error.code==='P0001'||(error.code==='23514'&&!error.message.includes('constraint'))) return {error:error.message}
      return {error:'Kontrolli päeva algust, lõppu, pause, tööliste andmeid ja objektide kellaaegu. Ühtegi muudatust ei salvestatud.'}
    }
    }
    // A mail problem must never roll back a successful save or re-submit the job.
    if(notifyIds!==null){
      try{
        if(!notifyIds.length)mail='skipped=1'
        else {
          const {data,error}=await db.functions.invoke('job-notification',{body:{jobIds:notifyIds}})
          if(error||!data||!['sent','already','skipped','failed','unknown'].every(k=>Number.isSafeInteger(data[k])&&data[k]>=0)||['sent','already','skipped','failed','unknown'].reduce((sum,k)=>sum+data[k],0)!==notifyIds.length)mail='mailUnknown=1'
          else mail=new URLSearchParams({notified:String(data.sent),already:String(data.already),skipped:String(data.skipped),mailFailed:String(data.failed),mailUnknown:String(data.unknown)}).toString()
        }
      }catch{mail='mailUnknown=1'}
    }
  } catch {return {error:'Salvestamine ei õnnestunud. Sinu sisestus on alles; proovi uuesti.'}}
  revalidatePath('/manager','layout')
  revalidatePath('/operator','layout')
  const query='saved=1'+(mail?'&'+mail:'')
  if(returnJobId) redirect(`/manager/jobs/${returnJobId}?${query}`)
  redirect(targetDate?`/manager/time/days/${targetDate}?${query}`:`/manager?${query}`)
}
