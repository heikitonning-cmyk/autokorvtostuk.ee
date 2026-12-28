import Link from 'next/link'
import type {jobProgress} from '@/lib/object-progress'
type Progress=NonNullable<ReturnType<typeof jobProgress>>
export function JobSteps({steps}:{steps:Progress['steps']}) {
  return <ol className="job-steps" aria-label="Töö seis">{steps.map(s=><li key={s.label} className={s.state} aria-current={s.state==='current'?'step':undefined}><span>{s.label}</span>{s.state==='done'&&<span className="sr-only"> tehtud</span>}</li>)}</ol>
}
export function NextStep({next}:{next:Progress['next']}) {
  return next?<div className="action-dock"><Link className="button primary wide" href={next.href}>{next.label}</Link></div>:null
}
