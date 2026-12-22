import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata:Metadata={
  title:'Privaatsus · Tõstuk24 tööäpp',
  description:'Tõstuk24 tööäpi andmete ja Google’i ühenduse kasutamise kirjeldus.',
  robots:{index:false,follow:true},
}

export default function PrivacyPage() {
  return <main className="page narrow stack-lg">
    <header><p className="eyebrow">Tõstuk24 tööäpp</p><h1>Privaatsus</h1></header>
    <section className="detail-card stack">
      <p>Rakendust haldab Euro Kapital OÜ, registrikood 17401393. Andmeküsimuste ning andmete ja ühendustokeni kustutamise soovidega kirjuta <a href="mailto:autokorvtostuk@gmail.com">autokorvtostuk@gmail.com</a>.</p>
      <h2>Google’i ühendus</h2>
      <p>Tööäpp küsib Google’ilt konto tunnust ja kinnitatud e-posti aadressi (<code>openid</code> ja <code>email</code>). Ühendada saab ainult konto autokorvtostuk@gmail.com. Loaga <code>gmail.send</code> saab äpp sellelt aadressilt kirju saata. See ühendus ei anna õigust postkasti kirju lugeda, otsida, muuta ega kustutada.</p>
      <p>Tööäpp saadab omaniku kinnitatud arveülesande teavituse ainult omaniku määratud postkasti. Äpp salvestab Gmaili tagastatud sõnumitunnuse. Kui saatmise tulemus jääb ebaselgeks, ei saada äpp teadet automaatselt uuesti. Arve loetakse saadetuks alles e-arveldaja kinnituse järel.</p>
      <h2>Andmete liikumine</h2>
      <p>Teavitus sisaldab kinnitatud töö ja arve andmeid ning piiratud kehtivusega ülesandelinki. Teavitus edastatakse omaniku Gmaili postkasti ja tema OpenAI Assistendile ülesande täitmiseks. RIK e-arveldaja saab arve koostamiseks ja saatmiseks vajalikud andmed.</p>
      <p>Vajalikud teenusepakkujad on Google postkasti jaoks, Vercel ja Supabase rakenduse ning andmete töötlemiseks, OpenAI Assistendi jaoks ja RIK arveldamiseks.</p>
      <h2>Säilitamine ja juurdepääs</h2>
      <p>Google’i ühenduse värskendustokenit hoitakse serveri Supabase Vaultis. Salvestatakse teavituse identifikaator, olek, ajatemplid ja kinnitatud arveülesande andmed. Ülesande juurdepääsulink kehtib kuni neli tundi. Töö- ja arveandmeid säilitatakse ettevõtte äriarvestuseks.</p>
      <p>Google’i juurdepääsu saab tagasi võtta Google’i kontoseadetes. See lõpetab ühenduse töö. Juurdepääsu tagasivõtmine ei kustuta automaatselt varem salvestatud töö- ja arveandmeid. Tokeni või andmete eemaldamise soov esita ülaltoodud kontaktile.</p>
      <h2>Piiratud kasutus</h2>
      <p>Google’ilt saadud andmeid kasutatakse ainult konto tuvastamiseks, arveülesande teavituse saatmiseks ja saatmise tulemuse salvestamiseks. Neid andmeid ei müüda ega kasutata reklaamideks. Andmete kasutamisel lähtume <a href="https://developers.google.com/terms/api-services-user-data-policy" rel="noopener noreferrer">Google API Services User Data Policy</a> nõuetest, sealhulgas Limited Use põhimõttest.</p>
    </section>
    <nav aria-label="Rakenduse teave" className="job-meta"><Link href="/about">Rakendusest</Link><Link href="/terms">Kasutuskorraldus</Link><Link href="/login">Tööäppi</Link></nav>
  </main>
}
