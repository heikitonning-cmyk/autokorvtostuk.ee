'use server'
import {currentUser} from '@/lib/session'
import {createClient} from '@/lib/supabase/server'
import {revalidatePath} from 'next/cache'
import type {ActionState} from '@/lib/payroll'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export async function requestExtraWork(_previous:ActionState,form:FormData):Promise<ActionState>{
 const user=await currentUser()
 if(!user?.active||!['manager','operator'].includes(user.role))return {error:'Puudub töölise õigus.'}
 const id=String(form.get('requestId')??''),job_id=String(form.get('jobId')??''),label=String(form.get('label')??'').trim(),unit=String(form.get('unit')??'').trim(),quantity=Number(String(form.get('quantity')??'').replace(',','.'))
 if(!uuid.test(id)||!uuid.test(job_id)||!label||label.length>200||!unit||unit.length>30||!Number.isFinite(quantity)||quantity<=0||quantity>100000||Math.abs(quantity*1000-Math.round(quantity*1000))>1e-5)return {error:'Kontrolli lisatöö nimetust, kogust ja ühikut.'}
 const db=await createClient()
 const {error}=await db.from('job_extra_requests').insert({id,job_id,requested_by:user.id,label,quantity,unit})
 if(error){if(error.code==='23505')return {success:'Lisatöö on juba salvestatud.'};return {error:error.code==='42501'?'Lisatööd saab sisestada objekti meeskonda kuuluv tööline enne saatelehe kinnitamist.':'Lisatöö salvestamine ebaõnnestus.'}}
 revalidatePath(`/operator/jobs/${job_id}`);revalidatePath(`/manager/jobs/${job_id}`)
 return {success:'Lisatöö saadetud juhatajale kinnitamiseks.'}
}
