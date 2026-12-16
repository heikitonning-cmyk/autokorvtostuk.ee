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
  const {error}=await db.rpc('move_single_job',{p_job_id:id,p_expected_updated_at:version,p_target_date:date})
  if(error) return {error:['P0001','23514'].includes(error.code)?error.message:'Tõstmine ebaõnnestus. Värskenda lehte ja proovi uuesti.'}
  revalidatePath('/manager','layout')
  revalidatePath('/operator','layout')
  redirect(`/manager/time/days/${date}?moved=1`)
}
