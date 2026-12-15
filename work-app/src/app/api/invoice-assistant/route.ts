import {NextResponse} from 'next/server'

export async function POST(request:Request){
 const headers={'Cache-Control':'private, no-store, max-age=0','Referrer-Policy':'no-referrer'}
 const fail=(error:string,status=400)=>NextResponse.json({error},{status,headers})
 if(request.headers.get('origin')!==new URL(request.url).origin)return fail('Ligipääs keelatud.',403)
 try{
  if(Number(request.headers.get('content-length'))>2048)return fail('Sisend on liiga pikk.',413)
  const reader=request.body?.getReader()
  if(!reader)return fail('Volitus puudub.',401)
  let raw='',bytes=0
  const decoder=new TextDecoder('utf-8',{fatal:true})
  try{
   for(;;){
    const {done,value}=await reader.read()
    if(done)break
    bytes+=value.byteLength
    if(bytes>2048){await reader.cancel();return fail('Sisend on liiga pikk.',413)}
    raw+=decoder.decode(value,{stream:true})
   }
   raw+=decoder.decode()
  }finally{reader.releaseLock()}
  const value=JSON.parse(raw)
  const input={op:value.op,task_id:value.task_id,token:value.token,...(value.confirm===true?{confirm:true}:{})}
  if(!['view','execute'].includes(input.op)||typeof input.task_id!=='string'||typeof input.token!=='string'||! /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.task_id)||! /^[A-Za-z0-9_-]{43}$/.test(input.token))return fail('Arveülesande volitus puudub või on vigane.',401)
  const response=await fetch(process.env.NEXT_PUBLIC_SUPABASE_URL+'/functions/v1/invoice-assistant',{
   method:'POST',headers:{'Content-Type':'application/json',apikey:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!},
   body:JSON.stringify(input),cache:'no-store',redirect:'error',signal:AbortSignal.timeout(115000)
  })
  return NextResponse.json(await response.json(),{status:response.status,headers})
 }catch{return fail('Ülesande tulemus jäi kontrollimata. Ava sama link uuesti.',503)}
}
