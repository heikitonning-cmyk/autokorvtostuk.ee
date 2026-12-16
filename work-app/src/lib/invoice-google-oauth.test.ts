import test from 'node:test'
import assert from 'node:assert/strict'
import * as oauth from './invoice-google-oauth.ts'

const now=Date.parse('2026-12-15T20:00:00Z')
const owner={id:'7a526b14-5852-422c-8dcf-14afbc726fb1',role:'manager',active:true}
const origin='https://app.autokorvtostuk.ee'
const callback=origin+'/api/invoice-assistant/google/callback'
const config={client_id:'test-client.apps.googleusercontent.com',redirect_uri:callback,mailbox:'autokorvtostuk@gmail.com',scopes:['openid','email','https://www.googleapis.com/auth/gmail.send']}

const readCookie=(value:string)=>JSON.parse(Buffer.from(value,'base64url').toString('utf8'))
const writeCookie=(value:unknown)=>Buffer.from(JSON.stringify(value)).toString('base64url')
async function attempt(){
  const start=await oauth.createInvoiceGoogleAuthorization(config,owner,now)
  const url=new URL(callback)
  url.searchParams.set('state',new URL(start.url).searchParams.get('state')!)
  url.searchParams.set('code','test-authorization-code')
  return {start,url}
}

test('only the active owner-manager can access Gmail connection operations',()=>{
  assert.equal(oauth.isInvoiceGoogleOwner(owner),true)
  for(const user of [null,{...owner,id:'someone-else'},{...owner,active:false},{...owner,role:'operator'}]){
    assert.equal(oauth.isInvoiceGoogleOwner(user),false)
  }
})

test('starting the connection requires an authenticated same-origin production POST',()=>{
  const request=(method:string,requestOrigin?:string,url=origin+'/api/invoice-assistant/google')=>new Request(url,{method,headers:requestOrigin?{origin:requestOrigin}:{}})
  assert.equal(oauth.isInvoiceGoogleStartAllowed(request('POST',origin),owner),true)
  assert.equal(oauth.isInvoiceGoogleStartAllowed(request('POST',origin),null),false)
  for(const req of [request('GET',origin),request('POST'),request('POST','null'),request('POST','https://attacker.example'),request('POST','https://other.autokorvtostuk.ee'),request('POST','https://preview.example','https://preview.example/api/invoice-assistant/google')]){
    assert.equal(oauth.isInvoiceGoogleStartAllowed(req,owner),false)
  }
})

test('the PKCE S256 challenge matches the RFC 7636 test vector',async()=>{
  assert.equal(await oauth.invoiceGooglePkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
})

test('authorization fixes the Google endpoint, account, callback and minimal scopes',async()=>{
  const {start}=await attempt()
  const url=new URL(start.url),cookie=readCookie(start.cookieValue)
  assert.equal(url.origin,'https://accounts.google.com')
  assert.equal(url.pathname,'/o/oauth2/v2/auth')
  assert.equal(url.searchParams.get('redirect_uri'),callback)
  assert.equal(url.searchParams.get('login_hint'),config.mailbox)
  assert.equal(url.searchParams.get('scope'),config.scopes.join(' '))
  assert.equal(url.searchParams.get('include_granted_scopes'),'false')
  assert.equal(url.searchParams.get('access_type'),'offline')
  assert.equal(url.searchParams.get('response_type'),'code')
  assert.equal(url.searchParams.get('code_challenge_method'),'S256')
  assert.equal(url.searchParams.get('code_challenge'),await oauth.invoiceGooglePkceChallenge(cookie.verifier))
  assert.equal(url.searchParams.get('state'),cookie.state)
  assert.equal(cookie.actor,owner.id)
  assert.equal(cookie.issued_at,now)
  assert.match(cookie.state,/^[A-Za-z0-9_-]{43}$/)
  assert.match(cookie.verifier,/^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(cookie.state,cookie.verifier)
  assert.equal(start.url.includes(cookie.verifier),false)
  assert.equal(url.searchParams.has('client_secret'),false)
  const second=readCookie((await oauth.createInvoiceGoogleAuthorization(config,owner,now)).cookieValue)
  assert.notEqual(cookie.state,second.state)
  assert.notEqual(cookie.verifier,second.verifier)
})

test('configuration cannot redirect consent or expand the connected account and scopes',async()=>{
  for(const bad of [{...config,scopes:['openid','email','https://www.googleapis.com/auth/gmail.readonly']},{...config,redirect_uri:'https://attacker.example/callback'},{...config,mailbox:'someone@example.com'},{...config,scopes:[...config.scopes,'https://mail.google.com/']},{...config,scopes:[config.scopes[0],config.scopes[0]]},{...config,client_id:''}]){
    await assert.rejects(oauth.createInvoiceGoogleAuthorization(bad,owner,now))
  }
  await assert.rejects(oauth.createInvoiceGoogleAuthorization(config,{...owner,active:false},now))
})

test('the state cookie is host-only, HttpOnly, secure, Lax and limited to ten minutes',()=>{
  assert.match(oauth.INVOICE_GOOGLE_COOKIE,/^__Host-/)
  assert.deepEqual(oauth.invoiceGoogleCookieOptions,{httpOnly:true,secure:true,sameSite:'lax',path:'/',maxAge:600})
  assert.equal('domain' in oauth.invoiceGoogleCookieOptions,false)
})

test('a valid callback consumes the cookie before one server-side code exchange',async()=>{
  const {start,url}=await attempt(),events:string[]=[],received:unknown[]=[]
  const result=await oauth.finishInvoiceGoogleAuthorization({url,actor:owner,cookieValue:start.cookieValue,now,clearCookie:()=>{events.push('clear')},connect:async value=>{events.push('connect');received.push(value);return {connected:true,mailbox:config.mailbox}}})
  assert.equal(result,'connected')
  assert.deepEqual(events,['clear','connect'])
  assert.deepEqual(received,[{code:'test-authorization-code',verifier:readCookie(start.cookieValue).verifier}])
})

test('wrong actor, state, expiry, malformed cookie and ambiguous query stop before exchange',async()=>{
  const {start,url}=await attempt(),cookie=readCookie(start.cookieValue)
  const mismatched=new URL(url);mismatched.searchParams.set('state','x'.repeat(43))
  const duplicateCode=new URL(url);duplicateCode.searchParams.append('code','second-code')
  const duplicateState=new URL(url);duplicateState.searchParams.append('state',cookie.state)
  const badCode=new URL(url);badCode.searchParams.set('code','test\nauthorization')
  const cases=[
    {actor:null},{actor:{...owner,active:false}},{actor:{...owner,role:'operator'}},{actor:{...owner,id:'other'}},
    {url:mismatched},{url:duplicateCode},{url:duplicateState},{url:badCode},
    {cookieValue:undefined},{cookieValue:'broken'},{cookieValue:'x'.repeat(2000)},
    {cookieValue:writeCookie({...cookie,actor:'other'})},{cookieValue:writeCookie({...cookie,verifier:'short'})},
    {cookieValue:writeCookie({...cookie,issued_at:now+1})},
    {now:now+600_000},{now:now+600_001},
  ]
  for(const change of cases){
    const events:string[]=[]
    const result=await oauth.finishInvoiceGoogleAuthorization({url,actor:owner,cookieValue:start.cookieValue,now,...change,clearCookie:()=>{events.push('clear')},connect:async()=>{events.push('connect');return {connected:true,mailbox:config.mailbox}}})
    assert.notEqual(result,'connected')
    assert.deepEqual(events,['clear'])
  }
})

test('a callback replay after state-cookie removal cannot exchange the code again',async()=>{
  const {start,url}=await attempt()
  let saved:string|undefined=start.cookieValue,calls=0
  const run=()=>oauth.finishInvoiceGoogleAuthorization({url,actor:owner,cookieValue:saved,now,clearCookie:()=>{saved=undefined},connect:async()=>{calls++;return {connected:true,mailbox:config.mailbox}}})
  assert.equal(await run(),'connected')
  assert.equal(await run(),'invalid')
  assert.equal(calls,1)
})

test('provider rejection clears state and returns only a local result code',async()=>{
  const {start,url}=await attempt(),events:string[]=[]
  url.searchParams.delete('code');url.searchParams.set('error','access_denied');url.searchParams.set('error_description','provider private details')
  assert.equal(await oauth.finishInvoiceGoogleAuthorization({url,actor:owner,cookieValue:start.cookieValue,now,clearCookie:()=>{events.push('clear')},connect:async()=>{events.push('connect');return {connected:true,mailbox:config.mailbox}}}),'cancelled')
  assert.deepEqual(events,['clear'])
})

test('exchange errors and wrong mailbox cannot become a connected success or leak details',async()=>{
  const {start,url}=await attempt()
  for(const connect of [async()=>{throw new Error('test-private-code test-refresh-token')},async()=>({connected:true,mailbox:'someone@example.com'}),async()=>({connected:false,mailbox:config.mailbox})]){
    let cleared=false
    assert.equal(await oauth.finishInvoiceGoogleAuthorization({url,actor:owner,cookieValue:start.cookieValue,now,clearCookie:()=>{cleared=true},connect}),'error')
    assert.equal(cleared,true)
  }
  for(const result of ['connected','cancelled','invalid','expired','error'] as const){
    const redirect=new URL(oauth.invoiceGoogleResultLocation(result))
    assert.equal(redirect.origin,origin)
    assert.equal(redirect.pathname,'/manager/settings')
    assert.deepEqual([...redirect.searchParams.keys()],['gmail'])
    assert.equal(redirect.hash,'#invoice-assistant')
  }
})

test('only local setup outcomes survive the server redirect, never provider data',async()=>{
  for(const [details,expected] of [
    [{code:'google_scope'},'permissions'],[{code:'google_identity'},'account'],
    [{code:'google_storage'},'storage'],[{code:'google_refresh'},'refresh'],
    [{code:'google_exchange',reason:'invalid_client'},'configuration'],
    [{code:'google_exchange',reason:'invalid_grant'},'grant'],
    [{code:'google_exchange',reason:'admin_policy_enforced'},'policy'],
    [{code:'google_exchange',stage:'profile'},'identity_check'],
    [{code:'google_exchange',stage:'token'},'exchange'],
    [{code:'google_exchange',failure:'timeout'},'network'],
    [{code:'connected',reason:'private-provider-detail'},'error'],
  ] as const){
    const {start,url}=await attempt()
    const result=await oauth.finishInvoiceGoogleAuthorization({url,actor:owner,cookieValue:start.cookieValue,now,
      clearCookie:()=>{},connect:async()=>{throw new oauth.InvoiceGoogleSetupError({...details,message:'private-provider-detail'})}})
    assert.equal(result,expected)
    assert.equal(new URL(oauth.invoiceGoogleResultLocation(result)).search,'?gmail='+expected)
  }
  assert.equal(new oauth.InvoiceGoogleSetupError(null,401).result,'session')
})

test('provider rejection with a code or private error text never reaches the exchange',async()=>{
  const {start,url}=await attempt()
  url.searchParams.set('error','admin_policy_enforced')
  url.searchParams.set('error_description','private')
  const run=()=>oauth.finishInvoiceGoogleAuthorization({url,actor:owner,cookieValue:start.cookieValue,now,
    clearCookie:()=>{},connect:async()=>assert.fail('provider rejection must not exchange credentials')})
  assert.equal(await run(),'error')
  url.searchParams.delete('code')
  assert.equal(await run(),'policy')
})
