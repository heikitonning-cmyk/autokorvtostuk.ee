export function JobNotificationFeedback({query}:{query:Record<string,string|string[]|undefined>}) {
  const count=(key:string)=>typeof query[key]==='string'&&/^\d{1,3}$/.test(query[key] as string)?Number(query[key]):0
  const sent=count('notified'),already=count('already'),skipped=count('skipped'),failed=count('mailFailed'),unknown=count('mailUnknown')
  if(!sent&&!already&&!skipped&&!failed&&!unknown)return null
  return <div role="status" className={failed||unknown||skipped?'alert':'alert success'}>
    {sent>0&&<p>Gmail kinnitas {sent} tööteavituse saatmise.</p>}
    {already>0&&<p>{already} muutmata töö teavitus oli juba saadetud.</p>}
    {skipped>0&&<p>{skipped} töö teavitus jäi saatmata: töö ei ole aktiivne või juhil puudub ühendatud kasutajakonto / e-post.</p>}
    {failed>0&&<p>{failed} töö teavitust ei saadetud. Töö on salvestatud; kontrolli Gmaili ühendust ja proovi uuesti.</p>}
    {unknown>0&&<p>{unknown} teavituse tulemus on ebaselge. Töö on salvestatud. Kontrolli saadetud kirju; topeltsaatmise vältimiseks ei proovita automaatselt uuesti.</p>}
  </div>
}
