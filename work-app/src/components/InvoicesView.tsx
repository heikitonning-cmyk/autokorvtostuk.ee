'use client'
import Link from 'next/link'
import { useState } from 'react'
import { euros } from '@/lib/payroll'
import { settlement,rikMatch,invoiceTotals,invoiceMatches,invoiceCustomer,invoiceDate,dueLabel,type InvoiceWithJob } from '@/lib/invoices'
import { InvoiceBadge } from '@/components/InvoiceBadge'
export function InvoicesView({invoices,today}:{invoices:InvoiceWithJob[];today:string}) {
  const [view,setView]=useState<ReturnType<typeof settlement>|'active'>('active'),[search,setSearch]=useState('')
  const total=invoiceTotals(invoices,today)
  const rows=invoices.filter(i=>(view==='active'?settlement(i)!=='paid':settlement(i)===view)&&invoiceMatches(i,search))
    .sort((a,b)=>view==='paid'?(b.paid_on??'').localeCompare(a.paid_on??''):(a.due_on??'9999').localeCompare(b.due_on??'9999'))
  const sections:ReturnType<typeof settlement>[]=view==='active'?['draft','unpaid','partial','pending']:[view]
  const pending=invoices.filter(i=>settlement(i)==='pending')
  const names={draft:'Arve tegemata',unpaid:'Tasumata',partial:'Osaliselt tasutud',pending:'Ootab kinnitust',paid:'Makstud'}
  return <div className="stack-lg">
    <div className="invoice-totals">
      <div className="detail-card"><span>Esitamata arvete summa</span><strong>{euros(total.draft)}</strong>{total.unknown>0&&<small>Lisaks {total.unknown} määramata summaga tööd</small>}</div>
      <div className="detail-card"><span>Tasumata arvete summa</span><strong>{euros(total.unpaid)}</strong></div>
      <div className="detail-card invoice-overdue-total"><span>Tähtaja ületanud summa</span><strong>{euros(total.overdue)}</strong></div>
    </div>
    <div className="detail-card stack"><strong>Äpis makstud · ootab e-arveldaja kinnitust ({pending.length})</strong><span>{euros(pending.reduce((sum,i)=>sum+(i.amount_cents??0),0))}</span><small>Osalisi makseid ja kinnitust ootavaid summasid ei loeta tasumata arvete kogusummasse. Pärast pangaväljavõtte töötlemist värskenda arveid AI-pealikus.</small><a href="https://euro-kapital-ai-pealik.heiki-tonning.chatgpt.site/#raamatupidaja/laekumised" target="_blank" rel="noopener noreferrer">Ava laekumiste kontroll</a></div>
    <nav style={{display:'grid',gridTemplateColumns:'repeat(2,minmax(0,1fr))',gap:4}} className="segmented invoice-tabs" aria-label="Arvete jaotused">{(['active','draft','unpaid','partial','pending','paid'] as const).map(tab=>
      <button type="button" key={tab} className={view===tab?'active':''} aria-pressed={view===tab} onClick={()=>setView(tab)}>{tab==='active'?'Aktiivsed':names[tab]}</button>)}</nav>
    <label>Otsi tellijat, objekti, kuupäeva või arvenumbrit<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Näiteks tellija nimi või 19.11.2026"/></label>
    {sections.map(section=><section className="stack" key={section}><h2>{names[section]}{section==='paid'?' · arhiiv':''}</h2>
      {rows.filter(i=>settlement(i)===section).map(i=><Link className="detail-card invoice-list-card" key={i.job_id} href={`/manager/invoices/${i.job_id}`}>
        <div className="day-team-heading"><strong>{invoiceCustomer(i)}</strong><InvoiceBadge invoice={i} today={today}/></div>
        <p>{i.job?.address||i.job?.object_name||'Aadress määramata'}</p>
        <div className="day-team-heading"><span>Töö {invoiceDate(i.job?.planned_date??null)}{i.invoice_number?` · Arve ${i.invoice_number}`:''}</span><strong>{i.amount_cents===null?'Summa määramata':euros(Number(i.amount_cents))}</strong></div>
        {i.status!=='draft'&&<div className="invoice-dates"><span>Esitatud {invoiceDate(i.issued_on)}</span><span>Tähtaeg {invoiceDate(i.due_on)}</span>
          {rikMatch(i)&&<span>RIK {rikMatch(i)?.number} · seis {new Date(i.rik!.synced).toLocaleDateString("et-EE",{timeZone:"Europe/Tallinn"})}</span>}
          {i.status==='paid'?<span>Äpis märgitud {invoiceDate(i.paid_on)}</span>:settlement(i)==='paid'?null:<strong className={i.due_on&&i.due_on<today?'invoice-late':''}>{dueLabel(i.due_on,today)}</strong>}</div>}
      </Link>)}
      {!rows.some(i=>settlement(i)===section)&&<p className="empty">{search?'Otsingule vastavaid arveid ei ole.':section==='paid'?'Makstud arveid veel ei ole.':section==='draft'?'Arve tegemist ootavaid töid ei ole.':'Selles jaotuses arveid ei ole.'}</p>}
    </section>)}
    <p className="muted">Varasema lõpetatud töö arvete jälgimise saad aktiveerida töö detailvaates. Saatmise linnuke ilmub pärast e-arveldaja kinnitust.</p>
  </div>
}
