import 'server-only'
import { createClient } from '@/lib/supabase/server'

type Input={op:'fin_google_config'|'fin_google_status'}|{op:'fin_google_connect';code:string;verifier:string}

export async function invoiceGoogle(input:Input) {
  const db=await createClient()
  const {data,error}=await db.functions.invoke('job-invoice',{body:input})
  if(error||!data||typeof data!=='object')throw new Error('Gmaili ühendust ei saanud kontrollida. Proovi uuesti.')
  return data
}
