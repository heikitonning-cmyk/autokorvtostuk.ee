'use client'
export function CancelJobForm({action,jobId,jobName}:{action:(form:FormData)=>void|Promise<void>;jobId:string;jobName:string}) {
  return <form action={action} onSubmit={e=>{if(!window.confirm(`Tühistada töö „${jobName}“? Töö kaob tööplaanist ja seda ei saa äpis taastada. Päeva palgatunnid jäävad alles.`))e.preventDefault()}}>
    <input type="hidden" name="id" value={jobId}/><button className="button danger-outline wide">Tühista töö</button>
  </form>
}
