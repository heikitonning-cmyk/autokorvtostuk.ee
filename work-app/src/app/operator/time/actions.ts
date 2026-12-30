'use server'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { currentUser } from '@/lib/session'
import { isCoordinates } from '@/lib/routing/coordinates'
import { buildOsrmRouteMatrix } from '@/lib/routing/osrm'
import { wazeUrl } from '@/lib/job-stops'
import type {ClockState} from '@/lib/operator-clock'
export async function getClockState():Promise<ClockState>{
  const db=await createClient()
  const {data,error}=await db.rpc('operator_clock_v1',{p_action:'status'})
  return error?{enabled:false,unavailable:true}:data as ClockState
}
export async function clockAction(action:'start'|'resume'|'return'|'end',jobId?:string,activity='manual'):Promise<{error?:string;navigation?:string;state?:ClockState}> {
  const user=await currentUser()
  if(!user?.active||!['operator','manager'].includes(user.role))return {error:'Puudub töölise õigus.'}
  if(!['start','resume','return','end'].includes(action))return {error:'Tundmatu toiming.'}
  const db=await createClient()
  const {data,error}=await db.rpc('operator_clock_v1',{p_action:action,p_job_id:jobId??null,p_activity:activity})
  if(error)return {error:'Ei salvestatud. '+error.message}
  if(!data?.enabled)return {error:'Töölise konto ei ole palgaarvestusega seotud.'}
  let state=data as ClockState
  let navigation:string|undefined
  if(action==='return'&&data.base){
    navigation=wazeUrl(data.base)
    if(isCoordinates(data.from)&&isCoordinates(data.to)&&!state.day?.estimated_end_at){
      try{
        const {duration}=await buildOsrmRouteMatrix([
          {id:'from',address:'',...data.from},{id:'to',address:'',...data.to}
        ],undefined,(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(3500)}))
        const mins=Math.max(1,Math.ceil(duration.from.to/60))
        if(mins<=360){
          const result=await db.rpc('operator_clock_v1',{p_action:'estimate',p_eta_minutes:mins})
          if(!result.error)state=result.data as ClockState
        }
      }catch{/* No estimate is better than a guessed end. */}
    }
  }
  revalidatePath('/operator','layout')
  revalidatePath('/manager','layout')
  return {state,navigation}
}
