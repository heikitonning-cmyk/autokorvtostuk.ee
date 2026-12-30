import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { InvoiceAssistantTask } from '@/components/InvoiceAssistantTask'

export const dynamic='force-dynamic'
export const revalidate=0
export const metadata:Metadata={
  title:'Assistendi arveülesanne · Euro Kapital',
  referrer:'no-referrer',
  robots:{index:false,follow:false,nocache:true},
}

export default async function AssistantInvoicePage({params}:{params:Promise<{id:string}>}) {
  const {id}=await params
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))notFound()
  return <main className="page narrow stack-lg">
    <header><p className="eyebrow">Euro Kapital OÜ</p><h1>Assistendi arveülesanne</h1></header>
    <InvoiceAssistantTask key={id} taskId={id}/>
  </main>
}
