'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { createClient } from '@/lib/supabase/server'
import { validDate, type ActionState } from '@/lib/payroll'

export async function saveWorkDay(_previous:ActionState,form:FormData):Promise<ActionState> {
  await requireUser('manager')
  const date=String(form.get('date')??'')
  const targetDate=String(form.get('targetDate')??date)
  let returnJobId:string|null=null
  
  try {
    const payload=JSON.parse(String(form.get('payload')??''))
    if(!payload.waiting && !validDate(targetDate)) return {error:'Vali kuupäev või märgi Tulevikus / kuupäev määramata.'}
    if(typeof payload.returnJobId==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.returnJobId) && payload.jobs.some((j:{id:string})=>j.id===payload.returnJobId)) returnJobId=payload.returnJobId
    const db=await createClient()
    if(payload.waiting || payload.waitingOrigin) {
      const {error}=await db.rpc('save_waiting_jobs',{p_jobs:payload.jobs,p_expected:payload.expected,p_day:payload.day,p_workers:payload.workers,p_target_date:payload.waiting?null:targetDate,p_reason:payload.waitingReason??''})
      if(error)return {error:error.message}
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
  } catch {return {error:'Salvestamine ei õnnestunud. Sinu sisestus on alles; proovi uuesti.'}}
  revalidatePath('/manager','layout')
  revalidatePath('/operator','layout')
  if(returnJobId) redirect(`/manager/jobs/${returnJobId}?saved=1`)
  redirect(targetDate?`/manager/time/days/${targetDate}?saved=1`:'/manager?saved=1')
}
