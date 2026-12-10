import type { PayrollRate } from './payroll-rates.ts'
export type DispatchEmployee = { id: string; name: string; active: boolean; hourly_rate_cents: number; rate_history?:PayrollRate[] }
export type DispatchSite = { id: string; customer_id: string; name: string; address: string; source?: string | null }

export function visibleDispatchSites(sites: DispatchSite[], showNeste: boolean, search: string) {
  const query = search.trim().toLocaleLowerCase('et')
  return sites.filter(site => (showNeste || !(site.source?.toLowerCase().includes('neste') || site.name.toLowerCase().includes('neste'))) &&
    `${site.name} ${site.address}`.toLocaleLowerCase('et').includes(query))
}

export function minuteTime(value: number | null | undefined) {
  return value == null ? '' : `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
}

export function timeMinute(value: string): number | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
}

export function driverTimePreview(start: string, end: string, nextDay: boolean, pause: string, rate: number) {
  const from = timeMinute(start), to = timeMinute(end)
  if (from == null || to == null || !/^\d+$/.test(pause)) return null
  const duration = to + (nextDay ? 1440 : 0) - from
  const minutes = duration - Number(pause)
  if (duration <= 0 || duration > 1440 || minutes <= 0) return null
  return { minutes, cents: Math.round(minutes * rate / 60) }
}

/** The job appointment is independent of the driver's paid shift. */
export function plannedEndError(date: string, start: string, end: string): string | null {
  if (!end) return null
  if (!date || !start) return 'Töö lõpu lisamiseks sisesta ka kuupäev ja algusaeg.'
  const from = timeMinute(start), to = timeMinute(end)
  if (from == null || to == null) return 'Sisesta korrektne töö algus ja lõpp.'
  if (to <= from) return 'Töö lõpp peab olema sama päeva algusajast hilisem.'
  return null
}

/** Derive a paid shift once from customer times; never add buffers to an existing shift. */
export function driverShiftFromCustomer(date: string, start: string, end: string) {
  const from=timeMinute(start),to=timeMinute(end)
  if(from===null||to===null||to<=from) return null
  const first=from-45,last=to+45
  if(last-first>1440) return null
  const previousDay=first<0
  let workDate: string|null=null
  if(previousDay) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
    const d=new Date(date+'T12:00:00Z')
    if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date) return null
    d.setUTCDate(d.getUTCDate()-1)
    workDate=d.toISOString().slice(0,10)
  }
  return {departure:minuteTime((first+1440)%1440),finish:minuteTime(last%1440),nextDay:previousDay||last>=1440,workDate}
}
