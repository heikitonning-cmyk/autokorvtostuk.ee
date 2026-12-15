import { PhotoArchiveSettings } from '@/components/PhotoArchiveSettings'
import { InvoiceAssistantSettings } from '@/components/InvoiceAssistantSettings'
import { getPricingSettings, getWorkTypes } from '@/lib/queries'
import { requireUser } from '@/lib/session'
import { isInvoiceGoogleOwner } from '@/lib/invoice-google-oauth'
import { addWorkType, toggleWorkType } from './actions'

import { PricingSettingsForm } from '@/components/PricingSettingsForm'

export default async function SettingsPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const user=await requireUser('manager')
  const [pricing, workTypes, query] = await Promise.all([getPricingSettings(), getWorkTypes(),searchParams])
  return <div className="page narrow stack-lg">
    <div><p className="eyebrow">Seaded</p><h1>Seaded</h1><p className="muted">Üldhinnad täidavad uue objekti hinnad. Iga objekti juures saad teha erikokkuleppe; varem salvestatud hinnad säilivad.</p></div>
    {isInvoiceGoogleOwner(user)&&<InvoiceAssistantSettings result={typeof query.gmail==='string'?query.gmail:undefined}/>}
    <PhotoArchiveSettings/>
    <PricingSettingsForm pricing={pricing}/>
    <section className="detail-card"><h2>Tööliigid</h2><div className="settings-list">{workTypes.map((w: any) => <div key={w.id}><span><strong>{w.name}</strong>{w.seasonal && <small>hooajaline</small>}</span><form action={toggleWorkType}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="active" value={String(w.active)} /><button className="text-button">{w.active ? 'Peida' : 'Aktiveeri'}</button></form></div>)}</div><form action={addWorkType} className="inline-form"><input name="name" placeholder="Uus tööliik" required /><label className="check-row compact"><input type="checkbox" name="seasonal" /><span>Hooajaline</span></label><button className="button secondary">Lisa</button></form></section>
  </div>
}

