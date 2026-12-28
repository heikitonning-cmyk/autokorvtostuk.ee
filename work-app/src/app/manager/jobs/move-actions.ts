'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { createClient } from '@/lib/supabase/server'
import { validDate, type ActionState } from '@/lib/payroll'

export async function moveSingleJob(_state:ActionState,form:FormData):Promise<ActionState> {
  await requireUser('manager')
  const id=String(form.get('id')??''),date=String(form.get('date')??''),version=String(form.get('version')??'')
  if(!validDate(date)) return {error:'Vali korrektne kuupäev.'}
  const db=await createClient()
  const {data:before}=await db.from('jobs').select('planned_date').eq('id',id).maybeSingle()
  const {error}=await db.rpc('move_single_job',{p_job_id:id,p_expected_updated_at:version,p_target_date:date})
  if(error) return {error:['P0001','23514'].includes(error.code)?error.message:'Tõstmine ebaõnnestus. Värskenda lehte ja proovi uuesti.'}
  revalidatePath('/manager','layout')
  revalidatePath('/operator','layout')
  // Palgatunnid jäävad vanale päevale. Kui seal enam ühtegi tööd ei ole, juhime sellele tähelepanu.
  let left=''
  if(before?.planned_date&&before.planned_date!==date){
    const [jobs,wages]=await Promise.all([
      db.from('jobs').select('id',{count:'exact',head:true}).eq('planned_date',before.planned_date).neq('status','tuhistatud'),
      db.from('payroll_entries').select('id',{count:'exact',head:true}).eq('work_date',before.planned_date)])
    if(jobs.count===0&&(wages.count??0)>0)left=`&left=${before.planned_date}`
  }
  redirect(`/manager/time/days/${date}?moved=1${left}`)
}
