import 'server-only'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { InvoiceGoogleSetupError } from './invoice-google-oauth'
import { createClient } from '@/lib/supabase/server'

type Input={op:'fin_google_config'|'fin_google_status'}|{op:'fin_google_connect';code:string;verifier:string}

export async function invoiceGoogle(input:Input) {
  const db=await createClient()
  const {data,error}=await db.functions.invoke('job-invoice',{body:input})
  if(error instanceof FunctionsHttpError && input.op==='fin_google_connect'){
    const response=error.context as Response
    const details:unknown=await response.json().catch(()=>null)
    throw new InvoiceGoogleSetupError(details,response.status)
  }
  if(error||!data||typeof data!=='object')throw new Error('Gmaili ühendust ei saanud kontrollida. Proovi uuesti.')
  return data
}
