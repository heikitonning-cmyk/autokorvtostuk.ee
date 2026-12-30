'use client'
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { clock, entryLocation, euros, hours, type PayrollSite } from '@/lib/payroll'
import { dateLabel, type DayEntry, type DayJob } from '@/lib/work-days'
import type { PayrollPayment } from '@/lib/payroll-payments'
import { payrollPeriod, payrollStatement } from '@/lib/payroll-period'

export function WorkerStatement({initial,entries,payments,jobs,sites,today,children,undated=[]}:{
  initial:ReturnType<typeof payrollPeriod>
  entries:DayEntry[]
  payments:PayrollPayment[]
  jobs:Pick<DayJob,'id'|'address'|'work_day_id'|'planned_time'|'planned_end_time'>[]
  undated?:{id:string;address:string;cents:number;minutes:number;partial:boolean}[]
  sites:Pick<PayrollSite,'id'|'name'>[]
  today:string
  children:ReactNode
}) {
  const [period,setPeriod]=useState(initial)
  function change(from:string,to:string) {
    setPeriod(payrollPeriod(from,to))
    const url=new URL(window.location.href)
    if(from) url.searchParams.set('from',from)
    else url.searchParams.delete('from')
    if(to) url.searchParams.set('to',to)
    else url.searchParams.delete('to')
    window.history.replaceState(null,'',url)
  }
  const {opening,earned:selected,paid,closing,visible,planned,cutoff}=payrollStatement(entries,payments,period,today)
  return <>
    <section className="detail-card stack" aria-label="Tundide ajavahemik">
      <h2>Tundide ajavahemik</h2>
      <div className="stack">
        <div className="form-grid two payroll-dates">
          <label>Alguskuupäev<input type="date" name="from" min="2000-01-01" max="2099-12-31" value={period.from} onChange={e=>change(e.target.value,period.to)}/></label>
          <label>Lõppkuupäev<input type="date" name="to" min="2000-01-01" max="2099-12-31" value={period.to} onChange={e=>change(period.from,e.target.value)}/></label>
        </div>
        {(period.from||period.to)&&<button type="button" className="text-button" onClick={()=>change('','')}>Kõik ajad</button>}
      </div>
      {period.error?<p className="alert danger" role="alert">{period.error}</p>:<>
        <p className="muted">{period.from||period.to?`${period.from?dateLabel(period.from):'Algusest'} – ${period.to?dateLabel(period.to):'viimase tööni'}`:'Kõik sisestatud tööpäevad'}. Arvestus tööpäeva kuupäeva järgi.</p>
        <div className="payroll-balance-grid" aria-live="polite"><div><span>Tööpäevi</span><strong>{selected.days}</strong></div><div><span>Tunde perioodil</span><strong>{hours(selected.minutes)}</strong></div><div><span>{planned.minutes?'Koos plaaniga':'Teenitud perioodil'}</span><strong>{euros(selected.cents)}</strong></div></div>
        <div className="payroll-balance-grid">
          <div><span>Algjääk</span><strong>{euros(opening)}</strong></div>
          <div><span>Makstud perioodil</span><strong>{euros(paid)}</strong></div>
          <div className={closing<0?'payroll-advance':'payroll-due'}><span>{closing<0?'Ettemaks':cutoff>today?'Prognoos':'Saada'} {dateLabel(cutoff)}</span><strong>{euros(Math.abs(closing))}</strong></div>
        </div>
        <div className="muted">Lõppjääk = algjääk + perioodi tasu − perioodi maksed.</div>
        {planned.minutes>0&&<div className="muted">Sellest plaanitud · {hours(planned.minutes)} · {euros(planned.cents)}.</div>}
        {undated.length>0&&!period.to&&<div className="payroll-undated stack">
          <strong>Kuupäevata tööd (hinnang, palgaarvestusse veel ei lähe)</strong>
          {undated.map(u=><Link key={u.id} href={`/manager/jobs/${u.id}`} className="customer-charge-row"><span>{u.address} · {hours(u.minutes)}{u.partial?' · sõiduaeg täpsustamata':''}</span><strong>{euros(u.cents)}</strong></Link>)}
          <div className="customer-charge-row"><span>Prognoos koos kuupäevata töödega</span><strong>{euros(closing+undated.reduce((n,u)=>n+u.cents,0))}</strong></div>
        </div>}
        {!!selected.running&&<p className="muted">Lõpetamata ajakirjeid: {selected.running}. Nende tunnid ja tasu lisanduvad pärast lõpetamist.</p>}
      </>}
    </section>
    {children}
    <section className="stack"><h2>Tööpäevad ja objektid</h2>{visible.map(e=>{const objects=e.work_day_id?jobs.filter(j=>j.work_day_id===e.work_day_id):[],href=e.work_day_id?`/manager/time/days/${e.work_date}`:`/manager/time/entries/${e.id}`;return <article key={e.id} className="detail-card stack"><Link href={href} className="day-team-heading"><strong>{e.work_date>today&&"Plaan · "}{dateLabel(e.work_date)} · {clock(e.start_minute)}–{e.end_minute===null?'käimas':clock(e.end_minute)}{e.next_day?' (+1 päev)':''}</strong><strong>{e.wage_cents===null?'Lõpeta tööaeg →':euros(e.wage_cents)}</strong></Link><small className="muted">{e.paid_minutes!==null?`${hours(e.paid_minutes)} × ${euros(e.hourly_rate_cents)}/h · `:''}paus {e.break_minutes} min</small>{objects.length?objects.map(j=><Link className="day-object-link" href={`${href}#job-${j.id}`} key={j.id}><span>{j.address||'Aadress määramata'}</span><small>{j.planned_time?.slice(0,5)}–{j.planned_end_time?.slice(0,5)} →</small></Link>):<Link className="day-object-link" href={href}>{entryLocation(e,id=>sites.find(s=>s.id===id)?.name??'Objekt')} →</Link>}{e.note&&<small className="muted">{e.note}</small>}</article>})}{!period.error&&!selected.entries.length&&<p className="empty">Valitud ajavahemikus pole töötunde.</p>}</section>
  </>
}
