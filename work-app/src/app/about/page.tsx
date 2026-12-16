import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata:Metadata={
  title:'Tõstuk24 tööäpp · Euro Kapital OÜ',
  description:'Euro Kapital OÜ ettevõttesisene tööde, saatelehtede ja arvete haldamise rakendus.',
  robots:{index:false,follow:true},
}

export default function AboutPage() {
  return <main className="page narrow stack-lg">
    <header><p className="eyebrow">Euro Kapital OÜ · registrikood 17401393</p><h1>Tõstuk24 tööäpp</h1></header>
    <section className="detail-card stack">
      <p>Tõstuk24 tööäpp on Euro Kapital OÜ ettevõttesisene töövahend autokorvtõstuki tööde planeerimiseks, tööandmete ja saatelehtede talletamiseks ning arvete koostamise ja saatmise jälgimiseks. Rakendust kasutavad ettevõtte volitatud töötajad oma rolli ja õiguste järgi.</p>
      <h2>Assistendi arveülesanded</h2>
      <p>Ettevõtte omanik saab ühendada Gmaili postkasti, et edastada äpis kinnitatud arveülesanne oma Assistendile. Kinnitus hõlmab konkreetset tööd, arve saajat ja summat. Märge „Arve saadetud” tekib pärast e-arveldaja saatmiskinnitust.</p>
      <p>Juurdepääsu korraldab Euro Kapital OÜ. Küsimused: <a href="mailto:autokorvtostuk@gmail.com">autokorvtostuk@gmail.com</a>.</p>
      <div><Link className="button primary" href="/login">Ava tööäpp</Link></div>
    </section>
    <nav aria-label="Rakenduse teave" className="job-meta"><Link href="/privacy">Privaatsus</Link><Link href="/terms">Kasutuskorraldus</Link></nav>
  </main>
}
