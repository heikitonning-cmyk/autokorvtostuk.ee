'use server'

import { randomBytes } from 'node:crypto'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { requireUser } from '@/lib/session'
import { createClient } from '@/lib/supabase/server'
import { hashInviteToken } from '@/lib/invites'
import { parseRate } from '@/lib/payroll'

export type InviteState = { link?: string; error?: string }

export async function createWorkerInvite(_previous: InviteState, _formData: FormData): Promise<InviteState> {
  const user = await requireUser('manager')
  const token = randomBytes(32).toString('base64url')
  const tokenHash = hashInviteToken(token)
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  const supabase = await createClient()
  const { error } = await supabase.from('user_invites').insert({
    token_hash: tokenHash,
    role: 'operator',
    created_by: user.id,
    expires_at: expiresAt,
  })
  if (error) return { error: error.message }

  const requestHeaders = await headers()
  const host = requestHeaders.get('x-forwarded-host') ?? requestHeaders.get('host')
  const protocol = requestHeaders.get('x-forwarded-proto') ?? 'https'
  if (!host) return { error: 'Kutselink loodi, kuid rakenduse aadressi ei õnnestunud tuvastada.' }

  revalidatePath('/manager/users')
  return { link: `${protocol}://${host}/register/${token}` }
}

export async function revokeWorkerInvite(formData: FormData) {
  await requireUser('manager')
  const id = String(formData.get('id') ?? '')
  const supabase = await createClient()
  const { error } = await supabase
    .from('user_invites')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', id)
    .is('used_at', null)
    .is('revoked_at', null)
  if (error) redirect(`/manager/users?error=${encodeURIComponent(error.message)}`)
  revalidatePath('/manager/users')
  redirect('/manager/users?revoked=1')
}


// Auth access is independent of the employee/payroll record.
export async function saveUserAccess(_previous: InviteState & {success?:string}, form: FormData): Promise<InviteState & {success?:string}> {
  const caller=await requireUser('manager')
  const id=String(form.get('userId')??''), role=String(form.get('role')??''), version=String(form.get('version')??'')
  const active=form.get('active')==='on'
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||!['manager','operator'].includes(role)||!version)return {error:'Kontrolli konto andmeid.'}
  // The current manager cannot accidentally remove their own management access.
  if(id===caller.id&&(role!=='manager'||!active))return {error:'Enda juhatajaõiguste eemaldamiseks peab muudatuse tegema teine juhataja.'}
  const db=await createClient()
  const {data,error}=await db.from('users').update({role,active}).eq('id',id).eq('updated_at',version).select('id').maybeSingle()
  if(error)return {error:error.message}
  if(!data)return {error:'Konto andmeid on vahepeal muudetud. Värskenda lehte.'}
  revalidatePath('/manager','layout')
  return {success:'Konto õigused salvestatud. Palgaandmed jäid muutmata.'}
}

export async function linkUserPayroll(_previous: InviteState & {success?:string}, form: FormData): Promise<InviteState & {success?:string}> {
  await requireUser('manager')
  const uuid=(v:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  const id=String(form.get('userId')??''), employeeId=String(form.get('employeeId')??'')
  if(!uuid(id))return {error:'Kasutajat ei leitud.'}
  const db=await createClient()
  const {data:user,error:userError}=await db.from('users').select('id').eq('id',id).maybeSingle()
  if(userError||!user)return {error:'Kasutajat ei leitud.'}
  if(form.get('mode')==='existing'){
    if(!uuid(employeeId))return {error:'Vali olemasolev tööline.'}
    // Never detach/reassign an existing employee or overwrite pay. A unique
    // clock_user_id also rejects two concurrent links for the same account.
    const {data,error}=await db.from('payroll_employees').update({clock_user_id:id}).eq('id',employeeId).is('clock_user_id',null).select('id').maybeSingle()
    if(error||!data)return {error:'Sidumine ei õnnestunud. Kontrolli, kas konto või tööline on juba seotud.'}
  }else if(form.get('mode')==='new'){
    const name=String(form.get('name')??'').trim()
    if(!name||name.length>120)return {error:'Sisesta töölise nimi.'}
    let rate:number
    try{rate=parseRate(String(form.get('rate')??''))}catch(e){return {error:(e as Error).message}}
    const {error}=await db.from('payroll_employees').insert({name,hourly_rate_cents:rate,active:form.get('employeeActive')==='on',clock_user_id:id})
    if(error)return {error:error.code==='23505'?'Kasutaja on juba töötajaga seotud. Värskenda lehte.':error.message}
  }else return {error:'Vali, kuidas kasutaja töötajaga siduda.'}
  revalidatePath('/manager','layout')
  return {success:'Kasutaja on töötajaga seotud. Konto õigused jäid muutmata.'}
}
