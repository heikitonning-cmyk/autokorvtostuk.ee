'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

type Status={ready:boolean;error?:string}
const notices:Record<string,string>={
  cancelled:'Google’i luba jäi andmata. Ühendust ei loodud.',
  expired:'Ühendamise kümme minutit said täis. Vana aken enam ei tööta.',
  invalid:'Ühendamise seanss puudub või on aegunud. Sulge vana Google’i aken.',
  session:'Tööäpi omaniku sisselogimine vajab kontrollimist.',
  configuration:'Tööäpi Google’i ühenduse seadistus vajab parandamist. Uuesti kinnitamisest praegu ei piisa.',
  permissions:'Saadud õigused ei vastanud täpselt konto tuvastamise ja saatmise loale. Äpp ei salvestanud uut ühendust.',
  account:'Google ei kinnitanud oodatud kontot autokorvtostuk@gmail.com. Uut ühendust ei salvestatud.',
  refresh:'Google ei väljastanud püsivat ühendusluba. Uut ühendust ei salvestatud.',
  storage:'Tööäpp ei saanud kinnitada loa salvestamist. Kontrolli ühenduse olekut enne järgmist katset.',
  grant:'Google ei aktsepteerinud ühendamise kinnituskoodi. Kontrolli ühenduse seadistust.',
  policy:'Google ei lubanud sellele kontole juurdepääsu. Kontrolli konto piiranguid.',
  identity_check:'Tööäpp ei saanud Google’ilt konto kinnitust. Uut ühendust ei salvestatud.',
  exchange:'Google’i kinnituskoodi vahetamine ühendusloa vastu ebaõnnestus.',
  network:'Ühendus Google’iga katkes. Uue loa salvestamist ei kinnitatud.',
  error:'Gmaili ühendamine jäi pooleli. Täpne põhjus ei ole teada.',
}

export function InvoiceAssistantSettings({result}:{result?:string}) {
  const [status,setStatus]=useState<Status|null>(null)
  const [checking,setChecking]=useState(true)
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('')
  const connecting=useRef(false)
  useEffect(()=>{
    const controller=new AbortController()
    void fetch('/api/invoice-assistant/google',{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        const data=await response.json()
        if(!response.ok||typeof data.ready!=='boolean')throw new Error('Gmaili ühenduse olekut ei õnnestunud kontrollida.')
        if(!controller.signal.aborted)setStatus({ready:data.ready,error:typeof data.error==='string'?data.error:undefined})
      }).catch(()=>{if(!controller.signal.aborted)setMessage('Gmaili ühenduse olekut ei õnnestunud kontrollida.')})
      .finally(()=>{if(!controller.signal.aborted)setChecking(false)})
    return ()=>controller.abort()
  },[])

  async function connect(){
    if(connecting.current)return
    connecting.current=true;setBusy(true);setMessage('')
    try{
      const response=await fetch('/api/invoice-assistant/google',{method:'POST',cache:'no-store'})
      const data=await response.json()
      if(!response.ok||typeof data.url!=='string')throw new Error('Gmaili ühendamise alustamine ebaõnnestus. Proovi uuesti.')
      const url=new URL(data.url)
      if(url.origin!=='https://accounts.google.com'||url.pathname!=='/o/oauth2/v2/auth')throw new Error('Gmaili ühendamise aadress ei kehti.')
      window.location.assign(url.toString())
    }catch(error){setMessage(error instanceof Error?error.message:'Gmaili ühendamise alustamine ebaõnnestus. Proovi uuesti.');connecting.current=false;setBusy(false)}
  }

  const notice=result&&Object.hasOwn(notices,result)?notices[result]:''
  return <section id="invoice-assistant" className="detail-card stack" style={{scrollMarginTop:'6rem',overflowWrap:'anywhere'}}>
    <h2>Assistendi arveülesanded</h2>
    <p>Tööäpp küsib Google’ilt konto kinnitust ja luba saata sinu nimel e-kirju. Kirjade lugemiseks see luba õigust ei anna.</p>
    <strong role="status">{status?(status.ready?'✓ Gmail ühendatud · autokorvtostuk@gmail.com':'Gmail pole ühendatud · autokorvtostuk@gmail.com'):checking?'Kontrollin Gmaili ühendust…':'Gmaili ühenduse olek pole kinnitatud'}</strong>
    {!notice&&status?.error&&!status.ready&&<p className="muted">{status.error}</p>}
    {notice&&!status?.ready&&<p className="alert danger" role="alert">{notice}</p>}
    {message&&<p className="alert danger" role="alert">{message}</p>}
    {!status?.ready&&<p className="muted">Kui Google kuvab kinnitamata rakenduse hoiatuse, võid valida „Tagasi ohutusse“. Tööplaan ja saatelehed töötavad ka ilma Gmailita.</p>}
    <div><button type="button" className="button secondary" disabled={busy} onClick={()=>void connect()}>{busy?'Suunan Google’isse…':'Ühenda Gmail'}</button></div>
    <p className="muted">Pärast automaatika aktiveerimist saadab äpp sinu kinnitatud arveülesande teavituse omaniku postkasti. Ühendamine üksi ei käivita saatmist.</p>
    <small><Link href="/privacy">Google’i ühenduse andmekasutus ja privaatsus</Link></small>
  </section>
}
