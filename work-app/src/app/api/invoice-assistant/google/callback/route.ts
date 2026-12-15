import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { currentUser } from '@/lib/session'
import { invoiceGoogle } from '@/lib/invoice-google-server'
import { finishInvoiceGoogleAuthorization, INVOICE_GOOGLE_COOKIE, invoiceGoogleCookieOptions, invoiceGoogleResultLocation } from '@/lib/invoice-google-oauth'

export const dynamic='force-dynamic'

export async function GET(request:Request) {
  const response=NextResponse.redirect(invoiceGoogleResultLocation('error'),303)
  response.headers.set('Cache-Control','private, no-store, max-age=0')
  response.headers.set('Referrer-Policy','no-referrer')
  let cleared=false
  const clearCookie=()=>{
    if(cleared)return
    response.cookies.set(INVOICE_GOOGLE_COOKIE,'',{...invoiceGoogleCookieOptions,maxAge:0,expires:new Date(0)})
    cleared=true
  }
  try{
    const [actor,cookieStore]=await Promise.all([currentUser(),cookies()])
    const result=await finishInvoiceGoogleAuthorization({
      url:new URL(request.url),actor,cookieValue:cookieStore.get(INVOICE_GOOGLE_COOKIE)?.value,clearCookie,
      connect:credentials=>invoiceGoogle({op:'fin_google_connect',...credentials}),
    })
    response.headers.set('Location',invoiceGoogleResultLocation(result))
  }catch{
    // Keep authorization codes, tokens and provider errors out of redirects and UI.
  }finally{clearCookie()}
  return response
}
