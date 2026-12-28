import {defaultCustomerPricing} from '../src/lib/customer-pricing.ts'
import {deliverySnapshot,sheetDefaults} from '../src/lib/delivery-sheet.ts'
export const settings={hourlyRate:45,driverHourlyRate:0,minimumOrder:90,driveHourlyRate:45,kmRate:1,helperHourlyRate:35,operatorWorkHourlyRate:15}
const uid=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`,jid=n=>`20000000-0000-4000-8000-${String(n).padStart(12,'0')}`
export const ids={manager:uid(1),driver:uid(2),worker:uid(3),job:jid}
const dayOffset=n=>{const d=new Date(new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Tallinn'}).format(new Date())+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)}
export async function seed(db){
 const users=[{id:ids.manager,email:'juht@test.local',name:'Mari Juhataja',role:'manager',rate:0},{id:ids.driver,email:'tostuk@test.local',name:'Jaan Tamm',role:'operator',rate:1300},{id:ids.worker,email:'tooline@test.local',name:'Peeter Kask',role:'operator',rate:1200}].map(u=>({...u,password:'test1234'}))
 const files=new Map()
 for(const u of users){
  await db.query('insert into auth.users(id,email) values($1,$2)',[u.id,u.email])
  await db.query('insert into public.users(id,name,email,role,active) values($1,$2,$3,$4,true) on conflict(id) do update set role=$4,name=$2,active=true',[u.id,u.name,u.email,u.role])
 }
 await db.exec("insert into public.settings(key,value) values('base_location','{\"label\":\"Luige\",\"address\":\"Luige, Eesti\"}') on conflict(key) do nothing")
 await db.query("insert into public.settings(key,value) values('pricing',$1) on conflict(key) do update set value=excluded.value",[JSON.stringify(settings)])
 await db.exec(`select set_config('request.jwt.claim.sub','${ids.manager}',false);set role authenticated`)
 const emp={}
 for(const u of users){await db.query('update payroll_employees set hourly_rate_cents=$2 where clock_user_id=$1',[u.id,u.rate]);emp[u.role==='manager'?'manager':u.id===ids.driver?'driver':'worker']=(await db.query('select id from payroll_employees where clock_user_id=$1',[u.id])).rows[0].id}
 const p=x=>({...defaultCustomerPricing(settings),...x})
 const row=(id,label,quantity,unit,rate,kind='base',approved=true)=>({id,label,quantity,unit,rate,kind,approved})
 const fixed=(rows,x={})=>p({billing_mode:'fixed',work_rows:rows,agreed_total:rows.filter(r=>r.kind==='base'||r.approved).reduce((n,r)=>n+Math.round(r.quantity*r.rate),0),minimum:0,...x})
 const job=(n,address,start,end,description,customer_pricing,x={})=>({id:jid(n),address,planned_time:start,planned_end_time:end,description,customer_pricing,driver_employee_id:customer_pricing.lift_enabled?emp.driver:'',site_id:'',contact_phone:'+372 5550 0101',payer_name:'Näidis KÜ',manager_note:'',...x})
 const day=async(date,jobs,crew)=>db.query('select public.save_dated_work_day(gen_random_uuid(),$1,$1,$2,$3,$4,$5)',[date,JSON.stringify({revision:0,jobs:[],entries:[]}),JSON.stringify(crew[0]),JSON.stringify(jobs),JSON.stringify(crew)])
 const span=(id,s,e)=>({id,override:true,start_minute:s*60,end_minute:e*60,break_minutes:0,next_day:false})
 await day(dayOffset(0),[
  job(1,'Pärnu mnt 100, Tallinn','09:00','11:30','Räästa jääpurikate eemaldamine, tänavapoolne külg',p({operator_work:true,drive_minutes:60})),
  job(2,'Sõle 25, Tallinn','13:00','15:00','Katuse lumetõrje ja vihmaveerenni kontroll',p({drive_minutes:60}),{payer_name:'Näidis Haldus OÜ'})],[span(emp.driver,8,16)])
 await day(dayOffset(1),[job(3,'Vabaduse pst 12, Tallinn','10:00','14:00','Fassaadiplekkide kinnitus tõstukilt',fixed([row('a','Fassaadiplekkide kinnitus',1,'kmpl',32000),row('b','Kinnitusmaterjal',12,'tk',350),row('c','Aknapleki vahetus',2,'tk',4500,'extra',false)],{other_cost_cents:3800}),{payer_name:'Vabaduse 12 KÜ'})],[span(emp.driver,9,15)])
 await day(dayOffset(3),[job(4,'Metsa tee 4, Saku','08:30','15:30','Garaaži katuse remont, tõstukita',fixed([row('a','Katusekatte paigaldus',48,'m²',1450)],{lift_enabled:false,team_ids:[emp.worker,emp.driver],other_cost_cents:21000}),{payer_name:'Eraisik Näidis'})],[span(emp.worker,8,16),span(emp.driver,8,16)])
 for(const [n,a,d,pr,x] of [[5,'Kopli 70, Tallinn','Korstnapitsi plekitööd, ootab kuiva ilma',p({estimate_minutes:240,drive_minutes:60,operator_work:true}),{}],[6,'Tartu mnt 55, Tallinn','Rõdu põranda hüdroisolatsioon, tõstukita',fixed([row('a','Hüdroisolatsioon',1,'kmpl',54000)],{lift_enabled:false,estimate_minutes:360,team_ids:[emp.worker,emp.driver]}),{}]])
  await db.query('select public.save_waiting_jobs($1,$2,$3,$4,null,$5)',[JSON.stringify([job(n,a,'','',d,pr,x)]),'{"jobs":[]}','{}','[]',n===5?'Ootab plusskraade':''])
 await day(dayOffset(-3),[job(7,'Endla 45, Tallinn','10:00','12:00','Reklaamsildi vahetus',p({drive_minutes:60}),{payer_name:'Näidis Reklaam OÜ'})],[span(emp.driver,9,13)])
 const j7=(await db.query('select *,updated_at::text updated_at,planned_date::text planned_date from jobs where id=$1',[jid(7)])).rows[0]
 const sheet=deliverySnapshot(j7,settings,{...sheetDefaults(j7),end:'12:30',signer:'Tellija Esindaja',email:'arved@example.ee',deliveryMethod:'email'})
 await db.query('insert into job_delivery_sheets(job_id,snapshot,signature,created_by) values($1,$2,$3,$4)',[jid(7),JSON.stringify(sheet),JSON.stringify([[[60,120],[140,60],[210,130],[320,70],[430,120]]]),ids.manager])
 await db.query('select mark_job_completed($1,now())',[jid(7)])
 await db.query("insert into job_extra_requests(id,job_id,requested_by,label,quantity,unit) values(gen_random_uuid(),$1,$2,'Vihmaveetoru kinnitus',2,'tk')",[jid(1),ids.manager])
 return {users,files,emp,dayOffset}
}
