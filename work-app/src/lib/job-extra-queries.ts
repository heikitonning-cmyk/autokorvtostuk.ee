import {createClient} from '@/lib/supabase/server'
import type {ExtraRequest} from './object-workflow'
export async function getJobExtraRequests(jobId:string):Promise<ExtraRequest[]> {
 const db=await createClient()
 const {data,error}=await db.from('job_extra_requests').select('id,job_id,label,quantity,unit,created_at').eq('job_id',jobId).order('created_at')
 if(error)throw Error('Lisatööde laadimine ei õnnestunud.')
 return data??[]
}
