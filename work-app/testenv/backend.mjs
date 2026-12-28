// Kohalik testkeskkond: päris migratsioonid + õigused mälus (PGlite), näidisandmed, ei ühtegi välist ühendust.
// E-kirju ega arveid ei saadeta kunagi. Kuulab ainult aadressil 127.0.0.1.
import {createServer} from 'node:http'
import {createHmac,randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {createDatabase} from './database.mjs'
import {seed} from './seed.mjs'

const SECRET='ainult-kohalik-test'
const b64=v=>Buffer.from(typeof v==='string'?v:JSON.stringify(v)).toString('base64url')
const sign=u=>{const now=Math.floor(Date.now()/1000),h=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:u.id,email:u.email,role:'authenticated',aud:'authenticated',iat:now,exp:now+86400,session_id:randomUUID()});return h+'.'+createHmac('sha256',SECRET).update(h).digest('base64url')}
const verify=t=>{try{const [h,p,s]=t.split('.');if(createHmac('sha256',SECRET).update(h+'.'+p).digest('base64url')!==s)return null;return JSON.parse(Buffer.from(p,'base64url'))}catch{return null}}
const lit=v=>v===null||v===undefined?'null':"'"+String(v).replace(/'/g,"''")+"'"
const id=v=>{if(!/^[a-z_][a-z0-9_]*$/i.test(v))throw Object.assign(new Error('bad identifier '+v),{code:'PGRST100'});return '"'+v+'"'}

function split(text){const out=[];let depth=0,cur='';for(const c of text){if(c==='(')depth++;if(c===')')depth--;if(c===','&&!depth){out.push(cur);cur=''}else cur+=c}if(cur.trim())out.push(cur);return out.map(s=>s.trim())}

export async function start({port=54321,data}={}){
 const {db}=await createDatabase()
 const state=await (data??seed)(db)
 await db.exec("reset role;set timezone='UTC'")
 const fks=(await db.query(`select con.conname,c.relname child,a.attname col,p.relname parent,pa.attname pcol,
   exists(select 1 from pg_index i where i.indrelid=con.conrelid and i.indisunique and i.indnatts=1 and i.indkey[0]=con.conkey[1]) uniq
   from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_class p on p.oid=con.confrelid
   join pg_attribute a on a.attrelid=con.conrelid and a.attnum=con.conkey[1] join pg_attribute pa on pa.attrelid=con.confrelid and pa.attnum=con.confkey[1]
   where con.contype='f' and c.relnamespace='public'::regnamespace`)).rows
 let seq=0
 function shape(table,alias,select){
  const parts=[]
  for(const item of split(select||'*')){
   const m=item.match(/^(?:([a-z_0-9]+):)?([a-z_0-9]+)(?:!([a-z_0-9]+))?\((.*)\)$/is)
   if(m){
    const [,name,target,hint,inner]=m,key=name??target
    const fk=fks.find(f=>(!hint||f.conname===hint)&&(f.child===table&&f.parent===target||f.child===target&&f.parent===table))
    if(!fk)throw Object.assign(new Error(`Could not find a relationship between '${table}' and '${target}'`),{code:'PGRST200'})
    const a='t'+(++seq)
    if(fk.child===table&&fk.parent===target)parts.push(`jsonb_build_object(${lit(key)},(select ${shape(target,a,inner)} from public.${id(target)} ${a} where ${a}.${id(fk.pcol)}=${alias}.${id(fk.col)}))`)
    else if(inner==='count')parts.push(`jsonb_build_object(${lit(key)},(select jsonb_build_array(jsonb_build_object('count',count(*))) from public.${id(target)} ${a} where ${a}.${id(fk.col)}=${alias}.${id(fk.pcol)}))`)
    else if(fk.uniq)parts.push(`jsonb_build_object(${lit(key)},(select ${shape(target,a,inner)} from public.${id(target)} ${a} where ${a}.${id(fk.col)}=${alias}.${id(fk.pcol)}))`)
    else parts.push(`jsonb_build_object(${lit(key)},(select coalesce(jsonb_agg(${shape(target,a,inner)}),'[]') from public.${id(target)} ${a} where ${a}.${id(fk.col)}=${alias}.${id(fk.pcol)}))`)
   }else if(item==='*')parts.push(`to_jsonb(${alias})`)
   else{const [,name,col]=item.match(/^(?:([a-z_0-9]+):)?([a-z_0-9]+)$/i);parts.push(`jsonb_build_object(${lit(name??col)},${alias}.${id(col)})`)}
  }
  return parts.join('||')
 }
 const ops={eq:'=',neq:'<>',gt:'>',gte:'>=',lt:'<',lte:'<='}
 function cond(alias,col,expr){
  let not='';if(expr.startsWith('not.')){not='not ';expr=expr.slice(4)}
  const i=expr.indexOf('.'),op=expr.slice(0,i),val=expr.slice(i+1),c=`${alias}.${id(col)}`
  if(op==='is')return `${not}(${c} is ${({null:'null',true:'true',false:'false'})[val]})`
  if(op==='in'){const list=split(val.slice(1,-1)).map(v=>lit(v.replace(/^"|"$/g,'')));return list.length?`${not}(${c} in (${list}))`:'false'}
  if(!ops[op])throw Object.assign(new Error('operator '+op),{code:'PGRST100'})
  return `${not}(${c} ${ops[op]} ${lit(val)})`
 }
 function where(alias,q){
  const out=[]
  for(const [k,v] of q){
   if(['select','order','limit','offset','columns','on_conflict'].includes(k))continue
   if(k==='or'){out.push('('+split(v.slice(1,-1)).map(p=>{const i=p.indexOf('.');return cond(alias,p.slice(0,i),p.slice(i+1))}).join(' or ')+')');continue}
   out.push(cond(alias,k,v))
  }
  return out.length?' where '+out.join(' and '):''
 }
 const log=[]
 async function as(user,fn){
  return db.transaction(async tx=>{
   await tx.exec(`set local role ${user?'authenticated':'anon'}`)
   await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user?.sub??''])
   return fn(tx)
  })
 }
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://x'),chunks=[];for await(const c of req)chunks.push(c)
  const raw=Buffer.concat(chunks),json=()=>raw.length?JSON.parse(raw.toString()):{}
  const send=(status,body,headers={})=>{res.writeHead(status,{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*',...headers});res.end(body===undefined||status===204?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body))}
  if(req.method==='OPTIONS')return send(200,{})
  const user=verify((req.headers.authorization??'').replace(/^Bearer /,''))
  const path=url.pathname
  try{
   if(path==='/auth/v1/token'){
    const body=json(),u=body.refresh_token?state.users.find(x=>x.id===body.refresh_token):state.users.find(x=>x.email===body.email&&x.password===body.password)
    if(!u)return send(400,{error:'invalid_grant',error_description:'Invalid login credentials'})
    return send(200,{access_token:sign(u),token_type:'bearer',expires_in:86400,expires_at:Math.floor(Date.now()/1000)+86400,refresh_token:u.id,user:{id:u.id,email:u.email,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{},identities:[],created_at:new Date().toISOString()}})
   }
   if(path==='/auth/v1/user')return user?send(200,{id:user.sub,email:user.email,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}}):send(401,{message:'no session'})
   if(path==='/auth/v1/logout')return send(204)
   if(path.startsWith('/functions/v1/')){
    const name=path.split('/').pop();log.push({name,body:json()})
    if(name==='job-notification')return send(200,{sent:0,already:0,skipped:json().jobIds.length,failed:0,unknown:0})
    if(name==='job-photo-mail'){
     const b=json();const r=await db.query('select public.claim_job_photo_mail($1,$2,$3,$4) v',[user.sub,b.jobId,b.photoIds,b.recipient]);const c=r.rows[0].v
     if(c.state!=='claimed')return send(200,{state:c.state})
     await db.query("select public.finish_job_photo_mail($1,'sent','TEST')",[c.id]);return send(200,{state:'sent'})
    }
    return send(400,{error:'Testkeskkonnas arveid ei saadeta.'})
   }
   if(path.startsWith('/storage/v1/object/')){
    const rest=decodeURIComponent(path.slice('/storage/v1/object/'.length))
    if(rest.startsWith('sign/')&&req.method==='POST')return send(200,{signedURL:'/object/sign/'+rest.slice(5)+'?token=test'})
    if(rest.startsWith('sign/')){const f=state.files.get(rest.slice('sign/job-photos/'.length));return f?send(200,f.data,{'Content-Type':f.type}):send(404,{message:'not found'})}
    if(req.method==='POST'){
     const name=rest.slice('job-photos/'.length)
     await as(user,tx=>tx.query("insert into storage.objects(bucket_id,name,owner) values('job-photos',$1,$2)",[name,user?.sub]))
     let data=raw,type=req.headers['content-type']??'image/jpeg'
     if(type.startsWith('multipart/')){const form=await new Response(raw,{headers:{'content-type':type}}).formData();for(const v of form.values())if(v instanceof Blob){data=Buffer.from(await v.arrayBuffer());type=v.type||'image/jpeg'}}
     state.files.set(name,{data,type});return send(200,{Key:'job-photos/'+name,Id:randomUUID(),path:name})
    }
    if(req.method==='DELETE')return send(200,[])
   }
   if(path.startsWith('/rest/v1/rpc/')){
    const fn=path.split('/').pop(),args=req.method==='POST'?json():Object.fromEntries(url.searchParams)
    const meta=(await db.query(`select p.proretset,t.typname rettype,t.typtype,p.proargnames names,(select array_agg(format_type(x,null) order by o) from unnest(p.proargtypes) with ordinality u(x,o)) types from pg_proc p join pg_type t on t.oid=p.prorettype where p.pronamespace='public'::regnamespace and p.proname=$1`,[fn])).rows.find(m=>Object.keys(args).every(k=>(m.names??[]).includes(k)))
    if(!meta)return send(404,{code:'PGRST202',message:'Could not find the function public.'+fn})
    const call=Object.entries(args).map(([k,v])=>{const type=meta.types[meta.names.indexOf(k)];return `${id(k)}=>${v===null?'null':type==='jsonb'||type==='json'?lit(JSON.stringify(v)):Array.isArray(v)?lit('{'+v.join(',')+'}'):lit(v)}::${type}`}).join(',')
    const r=await as(user,tx=>tx.query(meta.proretset?`select coalesce(jsonb_agg(to_jsonb(x)),'[]') v from public.${id(fn)}(${call}) x`:meta.rettype==='void'?`select null v from (select public.${id(fn)}(${call})) x`:`select to_jsonb(public.${id(fn)}(${call})) v`))
    return meta.rettype==='void'?send(204):send(200,r.rows[0].v)
   }
   if(path.startsWith('/rest/v1/')){
    const table=path.split('/').pop(),q=[...url.searchParams],prefer=String(req.headers.prefer??''),single=String(req.headers.accept).includes('vnd.pgrst.object')
    const select=url.searchParams.get('select')??'*';seq=0
    const rows=await as(user,async tx=>{
     if(req.method==='GET'||req.method==='HEAD'){
      let sql=`from public.${id(table)} t${where('t',q)}`
      if(prefer.includes('count=')||req.method==='HEAD'){const n=(await tx.query(`select count(*)::int n ${sql}`)).rows[0].n;if(req.method==='HEAD')return {head:n}}
      const order=url.searchParams.get('order')
      if(order)sql+=' order by '+split(order).map(o=>{const [c,...m]=o.split('.');return `t.${id(c)} ${m.includes('desc')?'desc':'asc'}${m.includes('nullslast')?' nulls last':m.includes('nullsfirst')?' nulls first':''}`}).join(',')
      if(url.searchParams.get('limit'))sql+=' limit '+Number(url.searchParams.get('limit'))
      if(url.searchParams.get('offset'))sql+=' offset '+Number(url.searchParams.get('offset'))
      return (await tx.query(`select ${shape(table,'t',select)} v ${sql}`)).rows.map(r=>r.v)
     }
     const val=v=>v===null?'null':typeof v==='object'?lit(JSON.stringify(v)):lit(v)
     // Ilma RETURNING-uta, kui vastust ei küsita: samad veeruõigused nagu PostgREST-il.
     const ret=prefer.includes('return=representation')?` returning ${shape(table,'t',select)} v`:''
     let sql
     if(req.method==='POST'){
      const list=[json()].flat(),cols=[...new Set(list.flatMap(Object.keys))]
      sql=`insert into public.${id(table)} as t (${cols.map(id)}) values ${list.map(r=>'('+cols.map(c=>r[c]===undefined?'default':val(r[c])).join(',')+')')}`
      if(prefer.includes('merge-duplicates')){const pk=(await db.query(`select 1`),table==='settings'?'key':'id');sql+=` on conflict (${id(pk)}) do update set ${cols.map(c=>`${id(c)}=excluded.${id(c)}`)}`}
     }else if(req.method==='PATCH')sql=`update public.${id(table)} t set ${Object.entries(json()).map(([c,v])=>`${id(c)}=${val(v)}`)}${where('t',q)}`
     else sql=`delete from public.${id(table)} t${where('t',q)}`
     return (await tx.query(sql+ret)).rows.map(r=>r.v)
    })
    if(rows.head!==undefined)return send(200,undefined,{'Content-Range':`*/${rows.head}`})
    if(single)return rows.length===1?send(200,rows[0]):send(406,{code:'PGRST116',message:'Cannot coerce the result to a single JSON object',details:`The result contains ${rows.length} rows`})
    if(req.method!=='GET'&&!prefer.includes('return=representation'))return send(req.method==='POST'?201:204,req.method==='POST'?[]:undefined)
    return send(200,rows)
   }
   send(404,{message:'not found'})
  }catch(e){if(process.env.DEBUG||!e.code)console.error(req.method,path,e.code,e.message);send(e.code==='42501'?403:e.code==='23505'?409:400,{code:e.code??'XX000',message:e.message,details:e.detail??null,hint:null})}
 })
 await new Promise(r=>server.listen(port,'127.0.0.1',r))
 return {server,db,state,log,close:async()=>{server.close();await db.close()}}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const t=await start({port:Number(process.env.TEST_BACKEND_PORT??54321)})
 console.log('Testkeskkond: http://127.0.0.1:'+(process.env.TEST_BACKEND_PORT??54321))
 for(const u of t.state.users)console.log(`  ${u.role}: ${u.email} / ${u.password}`)
}
