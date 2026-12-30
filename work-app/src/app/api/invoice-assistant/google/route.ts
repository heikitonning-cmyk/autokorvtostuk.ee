import { NextResponse } from 'next/server'
import { currentUser } from '@/lib/session'
import { invoiceGoogle } from '@/lib/invoice-google-server'
import { createInvoiceGoogleAuthorization, INVOICE_GOOGLE_COOKIE, INVOICE_GOOGLE_MAILBOX, invoiceGoogleCookieOptions, isInvoiceGoogleOwner, isInvoiceGoogleStartAllowed } from '@/lib/invoice-google-oauth'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0','Referrer-Policy':'no-referrer'}
const fail=(error:string,status:number)=>NextResponse.json({error},{status,headers})

export async function GET() {
  try{
    const actor=await currentUser()
    if(!isInvoiceGoogleOwner(actor))return fail('Gmaili saab ühendada ainult omanik.',403)
    const data=await invoiceGoogle({op:'fin_google_status'})
    if(typeof data.ready!=='boolean')return fail('Gmaili ühenduse kontroll ebaõnnestus. Proovi uuesti.',503)
    const problem=typeof data.error==='string'?data.error.split(' Kontroll:')[0].slice(0,300):''
    return NextResponse.json({ready:data.ready,mailbox:INVOICE_GOOGLE_MAILBOX,...(!data.ready&&problem?{error:problem}:{})},{headers})
  }catch{return fail('Gmaili ühenduse kontroll ebaõnnestus. Proovi uuesti.',503)}
}

export async function POST(request:Request) {
  try{
    const actor=await currentUser()
    if(!isInvoiceGoogleStartAllowed(request,actor)||!actor)return fail('Gmaili ühendamine pole lubatud.',403)
    const config=await invoiceGoogle({op:'fin_google_config'})
    const authorization=await createInvoiceGoogleAuthorization(config,actor)
    const response=NextResponse.json({url:authorization.url},{headers})
    response.cookies.set(INVOICE_GOOGLE_COOKIE,authorization.cookieValue,invoiceGoogleCookieOptions)
    return response
  }catch{return fail('Gmaili ühendamise alustamine ebaõnnestus. Proovi uuesti.',503)}
}
