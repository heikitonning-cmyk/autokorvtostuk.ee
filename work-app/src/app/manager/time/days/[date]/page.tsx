import { JobNotificationFeedback } from '@/components/JobNotificationFeedback'
import { createClient } from '@/lib/supabase/server'
import type {ClockDay} from '@/lib/operator-clock'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireUser } from '@/lib/session'
import { validDate } from '@/lib/payroll'
import { dateLabel } from '@/lib/work-days'
import { getWorkDay } from '@/lib/work-day-queries'
import { getDispatchReferences, getPricingSettings } from '@/lib/queries'
import { WorkDayForm } from '@/components/WorkDayForm'
export default async function DayPage({params,searchParams}:{params:Promise<{date:string}>;searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  await requireUser('manager')
  const {date}=await params
  if(!validDate(date)) notFound()
  const db=await createClient()
  const [data,refs,query,pricing,clock]=await Promise.all([getWorkDay(date),getDispatchReferences(),searchParams,getPricingSettings(),db.from('operator_clock_days').select('*').eq('work_date',date)])
  return <div className="page day-page stack-lg"><Link href="/manager/time?view=days" className="back-link">← Päevade juurde</Link><div className="page-title-row"><div><p className="eyebrow">Tööpäev</p><h1>{dateLabel(date)}</h1></div><Link className="button secondary" href={`/manager/jobs/new?date=${date}`}>+ Lisa töö</Link></div>
    {query.saved&&<p className="alert success" role="status">Päev, objektid ja tööliste palgaarvestus on salvestatud.</p>}
    <JobNotificationFeedback query={query}/>
    {query.moved&&<p className="alert success">Töö on sellele päevale tõstetud. Varasemad palgatunnid säilisid. Kontrolli mõlema päeva meeskonda ja tööaegu ning salvesta vajalikud muudatused.</p>}
    {typeof query.left==='string'&&validDate(query.left)&&<p className="alert danger" role="alert">Päeval {dateLabel(query.left)} ei ole enam ühtegi tööd, kuid palgatunnid jäid alles. <Link href={`/manager/time/days/${query.left}`}><u>Kontrolli vana päeva tunde</u></Link></p>}
    {clock.error&&<p className="muted">Tööliste registreeritud ajad ei ole praegu saadaval.</p>}
    <WorkDayForm key={`${data.day?.revision??0}-${data.entries.map(e=>e.updated_at).join()}`} clockRows={(clock.data??[]) as ClockDay[]} data={data} pricing={pricing} {...refs} requestId={crypto.randomUUID()}/>
  </div>
}
