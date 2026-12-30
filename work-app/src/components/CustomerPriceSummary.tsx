import { customerPrice, type CustomerPricing } from '@/lib/customer-pricing'
import { euros, hours } from '@/lib/payroll'
import { billingMode,editableWorkRows,rowAmount } from '@/lib/object-workflow'
import {hourlyPriceLines} from '@/lib/object-card'

export function HourlyPriceRows({pricing:p,result}:{pricing:CustomerPricing;result:ReturnType<typeof customerPrice>}) {
  return <>{hourlyPriceLines(p,result).map(({label,amount},i)=><div className="customer-charge-row" key={i}>
    <span>{label}</span><strong>{euros(amount)}</strong>
  </div>)}</>
}

export function CustomerPriceSummary({job,invoice}:{job:any;invoice?:{status:string;amount_cents:number|null}|null}) {
  if(invoice && invoice.status!=='draft' && invoice.amount_cents!==null) return <section className="stack"><section className="detail-card stack"><div className="day-team-heading"><h2>Esitatud arve summa</h2><strong>{euros(Number(invoice.amount_cents))}</strong></div><p className="muted">Arvete jälgimises salvestatud summa. Seda saad muuta allpool arve andmetes.</p></section><details className="detail-card"><summary>{job.actual_work_time?.totalCents!==undefined?`Saatelehe summa ${euros(job.actual_work_time.totalCents)}`:'Töö hinna arvestus'}</summary><CustomerPriceSummary job={job}/></details></section>
  const actual=job.actual_work_time
  if(actual) return <section className="detail-card stack">
    <div className="day-team-heading"><h2>Hind saatelehel</h2><strong>{actual.totalCents==null?'Summa puudub':euros(actual.totalCents)}</strong></div>
    <p>Tööaeg {hours(actual.minutes)}</p>
    {actual.rows?.filter((row:{amount:number})=>row.amount!==0).map((row:{label:string;amount:number},index:number)=><div className="customer-charge-row" key={index}><span>{row.label}</span><strong>{euros(row.amount)}</strong></div>)}
  </section>
  if(job.customer_pricing?.non_billable) return <section className="detail-card stack"><h2>Tühisõit</h2><strong>Tellijale 0 € · arvet ei esitata</strong><p className="muted">Töölise tasu arvestatakse tema tööpäeva järgi.</p></section>
  if(!job.customer_pricing) return job.estimated_total==null?null:<section className="detail-card"><h2>Hind tellijale</h2><strong>{euros(Math.round(Number(job.estimated_total)*100))}</strong></section>
  const p=job.customer_pricing
  if(billingMode(p)==='fixed') return <section className="detail-card stack">
    <div className="day-team-heading"><h2>Kokkuleppehind</h2><strong>{euros(p.agreed_total??0)}</strong></div>
    {editableWorkRows(p,job.manager_notes?.content??'').map(row=><div className="customer-charge-row" key={row.id}><span>{row.label}{row.kind==='extra'&&!row.approved?' · kinnitamata':''}</span><strong>{euros(rowAmount(row))}</strong></div>)}
  </section>
  const result=customerPrice(p,job.planned_time??'',job.planned_end_time??'')
  return <section className="detail-card stack">
    <div className="day-team-heading"><h2>Hind tellijale</h2><strong>{result.total==null?'Hind määramata':euros(result.total)}</strong></div>
    {result.actualMinutes!==null&&<p>Tööaeg {hours(result.actualMinutes)}</p>}
    {result.minutes!==null&&result.minutes!==result.actualMinutes&&<small>Arvestatav aeg {hours(result.minutes)}</small>}
    <HourlyPriceRows pricing={p} result={result}/>
  </section>
}
