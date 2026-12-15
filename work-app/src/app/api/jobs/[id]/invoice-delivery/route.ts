import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { currentUser } from '@/lib/session'

export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 const fail=(error:string,status=400)=>NextResponse.json({error},{status,headers:{'Cache-Control':'no-store'}})
 if(request.headers.get('origin')!==new URL(request.url).origin)return fail('Keelatud päring.',403)
 const user=await currentUser()
 if(!user?.active||user.role!=='manager')return fail('Saatmise kinnitab juhataja.',403)
 const {id}=await params
 if(!/^[a-f0-9-]{36}$/i.test(id))return fail('Vigane töö.')
 try{
   const raw=await request.text()
   if(raw.length>4096)return fail('Kontrolli sisendit.')
   const {confirm,approval,statusOnly,destination}=JSON.parse(raw)
   if(statusOnly!==true&&(typeof confirm!=='boolean'||(confirm&&!approval?.token)))return fail('Ava eelvaade uuesti.')
   const db=await createClient()
   const {data,error}=await db.functions.invoke('euro-kapital-ai-pealik',{body:{
     op:statusOnly===true?'fin_capabilities':confirm?'fin_send':'fin_preview',job_id:id,...(confirm?{confirm:true,id:approval.id,rev:approval.rev,token:approval.token,version:approval.version,sheet_id:approval.sheet_id}:statusOnly===true?{}:{destination})
   }})
   if(error||!data){
     const result=await error?.context?.json?.().catch(()=>null)
     return fail(result?.error||'Saatmise kinnitus puudub. Kontrolli arvet e-arveldajas.',409)
   }
   if(data.receipt){
     revalidatePath('/manager/invoices');revalidatePath('/manager/invoices/'+id);revalidatePath('/manager/jobs/'+id)
   }
   return NextResponse.json(data,{headers:{'Cache-Control':'no-store'}})
 }catch{return fail('Ühendus katkes. Kontrolli saatmist e-arveldajas.',503)}
}
