'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

type Status={ready:boolean;error?:string}
const notices:Record<string,string>={
  cancelled:'Google’i ühendamine katkestati. Ühendamiseks alusta uuesti.',
  expired:'Ühendamise katse aegus. Alusta uuesti.',
  invalid:'Ühendamise katse ei kehti. Alusta uuesti.',
  error:'Gmaili ühendamine ei õnnestunud. Proovi uuesti.',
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
    <p>Google kinnitab sinu konto e-posti aadressi ja lubab äpil sinu nimel kirju saata. Äpp ei saa selle ühenduse kaudu kirju lugeda.</p>
    <strong role="status">{status?(status.ready?'✓ Gmail ühendatud · autokorvtostuk@gmail.com':'Gmail pole ühendatud · autokorvtostuk@gmail.com'):checking?'Kontrollin Gmaili ühendust…':'Gmaili ühenduse olek pole kinnitatud'}</strong>
    {status?.error&&!status.ready&&<p className="muted">{status.error}</p>}
    {notice&&<p className="alert danger" role="alert">{notice}</p>}
    {message&&<p className="alert danger" role="alert">{message}</p>}
    <div><button type="button" className="button secondary" disabled={busy} onClick={()=>void connect()}>{busy?'Suunan Google’isse…':'Ühenda Gmail'}</button></div>
    <p className="muted">Pärast automaatika aktiveerimist saadab äpp sinu kinnitatud arveülesande teavituse omaniku postkasti. Ühendamine üksi ei käivita saatmist.</p>
    <small><Link href="/privacy">Google’i ühenduse andmekasutus ja privaatsus</Link></small>
  </section>
}
