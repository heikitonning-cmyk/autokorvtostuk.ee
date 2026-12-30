export const INVOICE_GOOGLE_OWNER='7a526b14-5852-422c-8dcf-14afbc726fb1'
export const INVOICE_GOOGLE_ORIGIN='https://app.autokorvtostuk.ee'
export const INVOICE_GOOGLE_CALLBACK=INVOICE_GOOGLE_ORIGIN+'/api/invoice-assistant/google/callback'
export const INVOICE_GOOGLE_MAILBOX='autokorvtostuk@gmail.com'
export const INVOICE_GOOGLE_COOKIE='__Host-ek_invoice_google_oauth_v2'
export const invoiceGoogleCookieOptions={httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:600} as const
const scopes=['openid','email','https://www.googleapis.com/auth/gmail.send']
const noncePattern=/^[A-Za-z0-9_-]{43}$/

export type InvoiceGoogleActor={id:string;role:string;active:boolean}
type SetupFailure='configuration'|'permissions'|'account'|'refresh'|'storage'|'grant'|'policy'|'identity_check'|'exchange'|'session'|'network'|'error'
export type InvoiceGoogleResult='connected'|'cancelled'|'expired'|'invalid'|SetupFailure

// Never redirect with a provider response, an authorization code or user data.
export function invoiceGoogleFailure(value:unknown):SetupFailure {
  if(!value||typeof value!=='object')return 'error'
  const {code,stage,reason,failure}=value as Record<string,unknown>
  switch(code){
    case 'google_configuration': return 'configuration'
    case 'google_input': return 'grant'
    case 'google_identity': return 'account'
    case 'google_scope': return 'permissions'
    case 'google_refresh': return 'refresh'
    case 'google_storage': return 'storage'
    case 'google_exchange':
      if(reason==='admin_policy_enforced'||reason==='access_denied')return 'policy'
      if(reason==='invalid_grant')return 'grant'
      if(reason==='invalid_client'||reason==='unauthorized_client'||reason==='redirect_uri_mismatch'||reason==='invalid_scope')return 'configuration'
      if(failure==='timeout'||failure==='network')return 'network'
      if(stage==='profile')return 'identity_check'
      return 'exchange'
    default:return 'error'
  }
}

export class InvoiceGoogleSetupError extends Error {
  readonly result:SetupFailure
  constructor(value:unknown,status?:number){
    super('Google connection failed')
    this.result=status===401||status===403?'session':invoiceGoogleFailure(value)
  }
}
type State={actor:string;state:string;verifier:string;issued_at:number}
type Config={client_id:string;redirect_uri:string;mailbox:string;scopes:string[]}

export function isInvoiceGoogleOwner(actor:InvoiceGoogleActor|null|undefined):boolean {
  return actor?.id===INVOICE_GOOGLE_OWNER&&actor.role==='manager'&&actor.active===true
}

export function isInvoiceGoogleStartAllowed(request:Request,actor:InvoiceGoogleActor|null|undefined):boolean {
  return isInvoiceGoogleOwner(actor)&&request.method==='POST'
    &&new URL(request.url).origin===INVOICE_GOOGLE_ORIGIN
    &&request.headers.get('origin')===INVOICE_GOOGLE_ORIGIN
}

function base64Url(bytes:Uint8Array):string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
}

export async function invoiceGooglePkceChallenge(verifier:string):Promise<string> {
  return base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))))
}

function decodeState(value:string|null|undefined):State|null {
  if(typeof value!=='string'||value.length>1024||!/^[A-Za-z0-9_-]+$/.test(value))return null
  try{
    const bytes=Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0))
    const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).sort().join(',')!=='actor,issued_at,state,verifier')return null
    if(typeof parsed.actor!=='string'||typeof parsed.state!=='string'||typeof parsed.verifier!=='string'
      ||!noncePattern.test(parsed.state)||!noncePattern.test(parsed.verifier)||!Number.isSafeInteger(parsed.issued_at))return null
    return parsed as State
  }catch{return null}
}

export async function createInvoiceGoogleAuthorization(config:Config,actor:InvoiceGoogleActor,now=Date.now()):Promise<{url:string;cookieValue:string}> {
  if(!isInvoiceGoogleOwner(actor)||!Number.isSafeInteger(now))throw new Error('Gmaili saab ühendada ainult omanik.')
  if(!config||typeof config.client_id!=='string'||!/^[A-Za-z0-9._-]{1,512}$/.test(config.client_id)
    ||config.redirect_uri!==INVOICE_GOOGLE_CALLBACK||config.mailbox!==INVOICE_GOOGLE_MAILBOX
    ||!Array.isArray(config.scopes)||config.scopes.length!==scopes.length||new Set(config.scopes).size!==scopes.length
    ||!config.scopes.every(scope=>scopes.includes(scope)))throw new Error('Gmaili ühenduse seadistus vajab kontrollimist.')
  const state:State={
    actor:actor.id,state:base64Url(crypto.getRandomValues(new Uint8Array(32))),
    verifier:base64Url(crypto.getRandomValues(new Uint8Array(32))),issued_at:now,
  }
  const url=new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search=new URLSearchParams({
    client_id:config.client_id,redirect_uri:INVOICE_GOOGLE_CALLBACK,response_type:'code',
    scope:scopes.join(' '),access_type:'offline',include_granted_scopes:'false',prompt:'consent',login_hint:INVOICE_GOOGLE_MAILBOX,
    state:state.state,code_challenge_method:'S256',code_challenge:await invoiceGooglePkceChallenge(state.verifier),
  }).toString()
  return {url:url.toString(),cookieValue:base64Url(new TextEncoder().encode(JSON.stringify(state)))}
}

export async function finishInvoiceGoogleAuthorization({url,actor,cookieValue,now=Date.now(),clearCookie,connect}:{
  url:URL;actor:InvoiceGoogleActor|null|undefined;cookieValue:string|null|undefined;now?:number;
  clearCookie:()=>void;connect:(value:{code:string;verifier:string})=>Promise<unknown>;
}):Promise<InvoiceGoogleResult> {
  clearCookie()
  if(!isInvoiceGoogleOwner(actor)||url.origin!==INVOICE_GOOGLE_ORIGIN||url.pathname!==new URL(INVOICE_GOOGLE_CALLBACK).pathname)return 'invalid'
  const state=decodeState(cookieValue)
  if(!state||state.actor!==actor?.id||!Number.isSafeInteger(now))return 'invalid'
  const age=now-state.issued_at
  if(age<0)return 'invalid'
  if(age>=invoiceGoogleCookieOptions.maxAge*1000)return 'expired'
  if(url.searchParams.getAll('state').length!==1||url.searchParams.get('state')!==state.state)return 'invalid'
  const errors=url.searchParams.getAll('error'),codes=url.searchParams.getAll('code')
  if(errors.length){
    if(errors.length!==1||codes.length)return 'error'
    return errors[0]==='access_denied'?'cancelled':invoiceGoogleFailure({code:'google_exchange',reason:errors[0]})
  }
  if(codes.length!==1||!/^[\x21-\x7e]{1,2048}$/.test(codes[0]))return 'invalid'
  try{
    // The cookie is consumed before exchange. Google also enforces one use per code;
    // neither this callback nor the backend retries an authorization-code exchange.
    const result=await connect({code:codes[0],verifier:state.verifier})
    return result&&typeof result==='object'&&'connected' in result&&result.connected===true
      &&'mailbox' in result&&result.mailbox===INVOICE_GOOGLE_MAILBOX?'connected':'error'
  }catch(error){return error instanceof InvoiceGoogleSetupError?error.result:'error'}
}

export function invoiceGoogleResultLocation(result:InvoiceGoogleResult):string {
  const url=new URL('/manager/settings',INVOICE_GOOGLE_ORIGIN)
  url.searchParams.set('gmail',result)
  url.hash='invoice-assistant'
  return url.toString()
}
