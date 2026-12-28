import {NextResponse} from 'next/server'
import {currentUser} from '@/lib/session'
import {createClient} from '@/lib/supabase/server'
import {photoContactEmail} from '@/lib/object-card'

export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 const user=await currentUser()
 if(!user?.active||user.role!=='manager')return NextResponse.json({error:'Ainult juhile.'},{status:403})
 const {id}=await params
 const db=await createClient()
 const {data,error}=await db.from('jobs').select('id,address,customer_pricing,website_booking_details,customer:customers(email,name)').eq('id',id).single()
 if(error||!data)return NextResponse.json({error:'Tööd ei leitud.'},{status:404})
 const customer=Array.isArray(data.customer)?data.customer[0]:data.customer
 return NextResponse.json({...photoContactEmail({...data,customer}),address:data.address},{headers:{'Cache-Control':'private, no-store'}})
}
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 const user=await currentUser()
 if(!user?.active||user.role!=='manager')return NextResponse.json({error:'Ainult juhile.'},{status:403})
 const {id}=await params
 let input
 try{
  if(Number(request.headers.get('content-length'))>8192)throw new Error()
  const text=await request.text();if(text.length>8192)throw new Error()
  input=JSON.parse(text)
 }catch{return NextResponse.json({error:'Vigane päring.'},{status:400})}
 if(!input||Object.keys(input).length!==3||input.confirm!==true||typeof input.recipient!=='string'||input.recipient.length>254||!/^[A-Za-z0-9._%+!-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(input.recipient)||!Array.isArray(input.photoIds)||!input.photoIds.length||input.photoIds.length>10||input.photoIds.some((v:unknown)=>typeof v!=='string'||!(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v)))||new Set(input.photoIds.map((id:string)=>id.toLowerCase())).size!==input.photoIds.length)return NextResponse.json({error:'Kontrolli fotode valikut ja saajat.'},{status:400})
 const db=await createClient()
 try{
  const {data,error}=await db.functions.invoke('job-photo-mail',{body:{jobId:id,photoIds:input.photoIds,recipient:input.recipient,confirm:true}})
  if(!error)return NextResponse.json(data)
  // Only a known validation/auth rejection is a definite non-send. Any uncertain upstream result is locked by the database claim.
  if(error.context?.status===400||error.context?.status===403){const problem=await error.context.json();return NextResponse.json({error:problem.error},{status:error.context.status})}
 }catch{/* Safety: never invite blind retries if upstream send result is uncertain. */}
 return NextResponse.json({state:'unknown'})
}
