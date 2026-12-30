'use client'
import {useEffect,useRef,useState} from 'react'
import {photoTimeLabel} from '@/lib/photo-time'
import {PhotoArchiveActions} from './PhotoArchiveActions'
import styles from './PhotoGallery.module.css'

export type GalleryPhoto={id:string;signed_url?:string|null;created_at?:string|null;captured_at?:string|null;archived_at?:string|null;archive_error?:string|null}
export function PhotoGallery({photos,manager=false,jobId}:{photos:GalleryPhoto[];manager?:boolean;jobId?:string}) {
 const [active,setActive]=useState<string|null>(null)
 const [selecting,setSelecting]=useState(false),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false)
 const [recipient,setRecipient]=useState(''),[recipientSource,setSource]=useState(''),[address,setAddress]=useState('')
 const [confirming,setConfirming]=useState(false),[message,setMessage]=useState(''),[blocked,setBlocked]=useState(false)
 const share=manager&&!!jobId
 const toggle=(id:string)=>{setConfirming(false);setMessage('');setSelected(current=>current.includes(id)?current.filter(x=>x!==id):current.length<10?[...current,id]:current)}
 const begin=async()=>{
  if(!jobId)return;setBusy(true);setMessage('')
  try{
   const r=await fetch('/api/jobs/'+encodeURIComponent(jobId)+'/photo-mail',{cache:'no-store'}),data=await r.json()
   if(!r.ok)throw new Error(data.error)
   setRecipient(data.recipient||'');setSource(data.source||'');setAddress(data.address||'');setSelected([]);setSelecting(true);setBlocked(false)
  }catch{setMessage('Tellija e-posti andmeid ei saanud laadida. Proovi uuesti.')}finally{setBusy(false)}
 }
 const validEmail=/^[A-Za-z0-9._%+!-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(recipient.trim())&&recipient.trim().length<=254
 const send=async()=>{
  if(!confirming||!jobId||!selected.length||!validEmail||busy||blocked)return
  setBusy(true);setMessage('')
  try{
   const r=await fetch('/api/jobs/'+encodeURIComponent(jobId)+'/photo-mail',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({photoIds:selected,recipient:recipient.trim(),confirm:true})}),data=await r.json()
   if(data.state==='sent'||data.state==='already'){setMessage(data.state==='sent'?'Fotod saadetud tellijale '+recipient.trim()+'.':'Need fotod on sellele saajale juba saadetud.');setSelecting(false);setSelected([])}
   else if(data.state==='unknown'){setBlocked(true);setMessage('Saatmise tulemus pole kinnitatud. Kontrolli saadetud kirju enne uut katset. Sama valikut ei saadeta automaatselt uuesti.')}
   else if(data.state==='invalid'){setMessage('Üks või mitu fotot ei kuulu enam sellele tööle. Värskenda lehte.')}
   else if(data.state==='failed'||!r.ok){setMessage(data.error||'Saatmist ei alustatud. Proovi uuesti.')}
   else {setBlocked(true);setMessage('Saatmise tulemus pole kinnitatud. Kontrolli saadetud kirju.')}
  }catch{setBlocked(true);setMessage('Saatmise tulemus pole kinnitatud. Kontrolli saadetud kirju enne uut katset.')}
  finally{setBusy(false);setConfirming(false)}
 }
 const dialog=useRef<HTMLDialogElement>(null)
 const available=photos.filter(p=>p.signed_url).sort((a,b)=>(a.created_at??'').localeCompare(b.created_at??'')||a.id.localeCompare(b.id))
 const index=available.findIndex(p=>p.id===active),photo=available[index]
 const [attempt,setAttempt]=useState(0)
 const source=(id:string)=>`/api/photos/${encodeURIComponent(id)}?open=${attempt}`
 const [failed,setFailed]=useState<string|null>(null)
 const touch=useRef<{x:number;y:number}|null>(null)
 const move=(delta:number)=>{if(available.length>1)setActive(available[(index+delta+available.length)%available.length].id)}
 useEffect(()=>{
   const el=dialog.current
   if(active&&el&&!el.open)el.showModal()
   if(!active&&el?.open)el.close()
 },[active])
 useEffect(()=>{
   if(!active)return
   const previous=document.body.style.overflow
   document.body.style.overflow='hidden'
   return ()=>{document.body.style.overflow=previous}
 },[active])
 return <>
 {share&&photos.length>0&&<div className={styles.sharePanel}>
 {!selecting?<button type="button" className="button primary wide" disabled={busy} onClick={begin}>{busy?'Laadin…':'Vali fotod tellijale saatmiseks'}</button>:<>
 <div className={styles.shareHeader}><strong>Valitud {selected.length} / 10</strong><button type="button" className="button secondary" disabled={busy} onClick={()=>{setSelecting(false);setConfirming(false);setSelected([])}}>Sulge valik</button></div>
 <small>Vali kuni 10 fotot, maksimaalne kogumaht 10 MB. Valitud fotod saadetakse manustena.</small>
 <label>Tellija e-post<input type="email" autoComplete="email" value={recipient} disabled={busy||confirming} onChange={e=>{setRecipient(e.target.value);setSource('');setConfirming(false)}} placeholder="tellija@ettevote.ee"/></label>
 {recipientSource&&<small>Saaja: {recipientSource}. Kontrolli enne saatmist.</small>}
 {confirming?<div className={styles.confirmBox}><strong>Saada {selected.length} fotot aadressile {recipient.trim()}?</strong>{address&&<small>Objekt: {address}</small>}<div className={styles.shareHeader}><button type="button" className="button secondary" disabled={busy} onClick={()=>setConfirming(false)}>Loobu</button><button type="button" className="button primary" disabled={busy||blocked} onClick={send}>{busy?'Saadan…':'Kinnita ja saada'}</button></div></div>:<button type="button" className="button primary wide" disabled={busy||blocked||!selected.length||!validEmail} onClick={()=>setConfirming(true)}>Jätka saatmisega</button>}
 </>}
 {message&&<p role="status">{message}</p>}
 </div>}
 <div className="form-grid two">{photos.map((p,i)=><div key={p.id} className="stack">
 {selecting&&<label className={styles.photoChoice}><input type="checkbox" aria-label={"Vali foto "+(i+1)} checked={selected.includes(p.id)} disabled={busy||confirming||!p.signed_url||(!selected.includes(p.id)&&selected.length>=10)} onChange={()=>toggle(p.id)}/> Vali foto</label>}
 {p.signed_url?<button type="button" className={styles.thumbnail+(selecting&&selected.includes(p.id)?" "+styles.selectedThumbnail:"")} disabled={selecting&&(busy||confirming||(!selected.includes(p.id)&&selected.length>=10))} onClick={()=>{if(selecting)toggle(p.id);else {setFailed(null);setAttempt(Date.now());setActive(p.id)}}} aria-label={selecting?"Vali foto "+(i+1):"Ava foto galeriis"} aria-pressed={selecting?selected.includes(p.id):undefined}><img src={p.signed_url} alt="Töö foto" loading="lazy"/></button>:<p>Foto avamine ebaõnnestus. Värskenda lehte.</p>}
 <small>{photoTimeLabel(p)}</small>{p.archived_at&&<small>Dropboxi arhiivis</small>}
 {manager&&!selecting&&<>{p.archive_error&&<small role="status">{p.archive_error}</small>}<PhotoArchiveActions photoId={p.id}/></>}
 </div>)}</div>
 <dialog ref={dialog} className={styles.dialog} aria-label="Töö fotogalerii" onCancel={()=>setActive(null)} onClose={()=>setActive(null)} onKeyDown={e=>{if(e.key==='ArrowLeft'){e.preventDefault();move(-1)}if(e.key==='ArrowRight'){e.preventDefault();move(1)}}}>
 {photo&&<div className={styles.viewer}>
 <div className={styles.toolbar}><strong aria-live="polite">Foto {index+1} / {available.length}</strong><button type="button" className="button secondary" autoFocus onClick={()=>setActive(null)} aria-label="Sulge galerii">Sulge ✕</button></div>
 <div className={styles.stage} onTouchStart={e=>{touch.current={x:e.touches[0].clientX,y:e.touches[0].clientY}}} onTouchEnd={e=>{const start=touch.current;touch.current=null;if(!start||!e.changedTouches[0])return;const dx=e.changedTouches[0].clientX-start.x,dy=e.changedTouches[0].clientY-start.y;if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5)move(dx<0?1:-1)}}>
 {failed===photo.id?<div><p role="alert">Foto laadimine ebaõnnestus.</p><button type="button" className="button secondary" onClick={()=>{setFailed(null);setAttempt(Date.now())}}>Proovi uuesti</button><a className="button secondary" href={source(photo.id)} target="_blank" rel="noreferrer">Ava foto eraldi</a></div>:<img key={`${photo.id}-${attempt}`} src={source(photo.id)} alt={`Töö foto ${index+1}`} onError={()=>setFailed(photo.id)}/>}
 </div>
 <div className={styles.controls}><button type="button" className="button secondary" aria-label="Eelmine foto" disabled={available.length<2} onClick={()=>move(-1)}>← Eelmine</button><button type="button" className="button secondary" aria-label="Järgmine foto" disabled={available.length<2} onClick={()=>move(1)}>Järgmine →</button></div>
 <p className={styles.caption}>{photoTimeLabel(photo)}</p>
 </div>}
 </dialog>
 </>
}
