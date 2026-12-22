import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata:Metadata={
  title:'Kasutuskorraldus · Tõstuk24 tööäpp',
  description:'Euro Kapital OÜ ettevõttesisese tööäpi kasutamise korraldus.',
  robots:{index:false,follow:true},
}

export default function TermsPage() {
  return <main className="page narrow stack-lg">
    <header><p className="eyebrow">Euro Kapital OÜ · registrikood 17401393</p><h1>Tööäpi kasutuskorraldus</h1></header>
    <section className="detail-card stack">
      <p>Tõstuk24 tööäpp on Euro Kapital OÜ sisetöövahend. Juurdepääsu annab ettevõte ning kasutaja tegutseb talle määratud rolli piires. Avalikud infolehed ei anna juurdepääsu töö- ega arveandmetele.</p>
      <p>Google’i postkasti ühendab ettevõtte volitatud omanik, kellel on õigus seda kontot kasutada. Ühendust kasutatakse arveülesannete teavituste edastamiseks.</p>
      <p>Arve koostamiseks ja saatmiseks kinnitab omanik äpis konkreetse töö arveandmed. Enne kinnitamist tuleb kontrollida saajat, summat ja saatelehe andmeid. Assistendi ülesande edastamine ning arve tegelik saatmine kuvatakse eraldi olekutena.</p>
      <p>Rakendus ei paku avalikku iseteeninduslikku registreerimist ega makseteenust. See leht kirjeldab ettevõttesisest kasutuskorraldust.</p>
      <p>Probleemist, ekslikust kandest või juurdepääsuvajadusest teata <a href="mailto:autokorvtostuk@gmail.com">autokorvtostuk@gmail.com</a>.</p>
    </section>
    <nav aria-label="Rakenduse teave" className="job-meta"><Link href="/about">Rakendusest</Link><Link href="/privacy">Privaatsus</Link><Link href="/login">Tööäppi</Link></nav>
  </main>
}
