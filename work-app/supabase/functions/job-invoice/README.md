# Tööäpi arveühendus

Tööäpi `POST /api/jobs/:id/invoice-delivery` kasutab seda eraldiseisvat Supabase Edge Functionit. Arve eelvaade ja saatmine ei kutsu AI-pealiku rakendust, selle Edge Functionit ega keelemudelit.

## Lubatud toimingud

- `fin_capabilities`: kas sisselogitud juhataja saab saatmisvoogu kasutada.
- `fin_preview`: loeb allkirjastatud saatelehe ja e-arveldaja hetkeseisu ning valmistab ette ühe arve kinnituse.
- `fin_send`: kontrollib kehtivat ühekordset kinnitust, loob vajadusel ettevõtte kliendikaardi, loob ja kinnitab arve ning saadab selle kinnitatud kanalisse.

Tööäpi lõplik kinnitus kasutab `fin_enqueue` toimingut: see salvestab konkreetse, muutumatu arveülesande ja kulutab eelvaate kinnituse. `fin_assistant_status` tagastab ülesande ja tegeliku saatmiskirje, `fin_assistant_capabilities` kontrollib aktiveerimist ning teavituskanalit.

## Olemasoleva Assistendi käivitamine

Kasutusel on omaniku isiklik Dot **Assistent**, mitte eraldi keelemudel ega AI-pealiku rakendus. Olemasoleva firmapostkasti autenditud Gmaili ühendus saadab teate aadressilt `autokorvtostuk@gmail.com` omaniku postkasti `heiki.tonning@gmail.com`. Saatja, adressaat ja teema prefiks `Tostuk24 arveulesanne ` on serveris fikseeritud. Postkasti ühenduse võtmeid kasutatakse ainult serveris; ChatGPT Gmaili ühendust ei kopeerita äppi.

Omanik seadistas Assistendi olemasolevas Gmaili automaatikas täpse saatja ja teemaga saabumissündmuse. Teade äratab Assistendi; volitus tuleb ainult äpis kinnitatud ülesandest. E-kirja saaja ega sisu ei saa arve andmeid muuta. Teavituse saatmine ei tähenda arve saatmist.

## Google’i ühendamine tööäpis

Omanik ühendab teavituste Gmaili tööäpi **Seaded → Assistendi arveülesanded → Ühenda Gmail** kaudu. Ühenduse alustamine, Google’i tagasisuunamine ja salvestamine toimuvad tööäpis. Vana AI-pealiku lehte, callback’i ega postkasti volitust ei kasutata.

Olemasoleva Google OAuthi kliendi lubatud tagasisuunamisaadressides peab olema täpselt `https://app.autokorvtostuk.ee/api/invoice-assistant/google/callback`. Google’i kliendi ID ja saladus jäävad Supabase’i serverisse. Tööäpp küsib ainult õigusi `openid`, `email` ja `gmail.send`. Konto aadressi kinnitab Google’i UserInfo teenus. Nii esmane koodivahetus kui ka volituse uuendamine tõrjuvad lisalubadega vastused. PKCE ning kümneminutiline omaniku sessiooniga seotud `HttpOnly`, `Secure`, `SameSite=Lax` küpsis kaitsevad tagasisuunamist. Callback eemaldab küpsise ja Google’i koodi brauseri aadressilt ning kontrollib uuesti omaniku õigust.

Google’i nõusolekuvaate avalikud kirjeldused on tööäpi `/about`, `/privacy` ja `/terms` lehtedel. Püsivaks ühenduseks kontrolli Google Auth Platformi avaldamisolekut: External/Testing Gmaili volitus aegub seitsme päevaga. Enne lõplikku ühendamist lõpeta nõutud rakenduse teave ja kontrolli sobivat tootmisolekut; see ei muuda tööäpi omaniku- ja rollipiiranguid.

`fin_google_config`, `fin_google_status` ja `fin_google_connect` on eraldatud arve täitmisest. Google peab kinnitama täpse aadressi `autokorvtostuk@gmail.com`. Teise konto volitust ei salvestata. Teenuse rolliga piiratud `ek_invoice_google_token` hoiab uut volitust Vaulti eraldi võtmes `ek_invoice_google_refresh`. Vana Google’i ühendust ei kirjutata üle. Google’i ühendamine ei saada arvet ega aktiveeri arveautomaatikat.

Ülesande link avab `/assistant/invoices/:id#<volitus>` lehe. Volitus on juhuslik 256-bitine väärtus, millest andmebaasis hoitakse ainult SHA256 räsi. Leht eemaldab fragmendi aadressiribalt ja hoiab seda ainult mälus. Lehe avamine ei saada arvet: Assistent vaatab kinnitatud andmeid ja käivitab eraldi täitmisnupu. Ülesanne aegub nelja tunniga; kuupäeva või kinnitatud äriandmete muutumine peatab täitmise.

Eraldi `invoice-assistant` Edge Function kasutab ainult konkreetse ülesande piiratud volitust. See ei aktsepteeri kasutaja isikut, saajat, summat ega üldist RPC-toimingut päringust. Andmebaas kontrollib omaniku aktiivset rolli, allkirjastatud saatelehte, arve versiooni ja muutumatut kinnitust ning lubab ülesande käivitada ühe korra. Värske e-arveldaja eelvaade võib muuta ainult järjekorranumbrit ja lahendatud kliendi tehnilist tunnust. Hind, maksud, klient, kuupäevad, read ja saatmiskoht peavad jääma kinnitatuks.

## Saatmiskinnitus äpis

Teavituse kordumist takistab andmebaasis ühekordselt kasutatav eelvaate kinnitus. Ainult äsja loodud ülesanne saab käivitada teavituse. Gmaili ainus toiming on `messages.send`. Edu korral salvestatakse vastuses saadud sõnumitunnus. Puuduva tunnuse, ajalõpu või kahtlase vastuse korral jääb tulemus teadmata. Teavitust ei korrata, postkastist kirju ei otsita. Kontrolli enne järgmist katset tegelikku tulemust.

`job_invoice_delivery` jääb arve saatmise tõeallikaks. Ülesande edukas lõpetamine nõuab salvestatud `sent` tulemust, e-arveldaja tunnust ja saatmisaega ning vastavat arvenumbrit ja summat. „Arve saadetud” linnuke ei teki ülesande, e-kirja ega Assistendi sõnalise kinnituse põhjal. Sama märge kuvatakse töö kaardil, arvevaates ja saatelehe juures.

Rikete puhul eristatakse teavituse viga ja arve täitmise viga. Teadmata tulemust ei saadeta automaatselt uuesti. Aegunud ja alustamata ülesannet saab asendada uue omaniku kinnitatud eelvaatega, kui arve saatmiskirjet pole.

## Õigused ja olemasolevad andmed

Funktsiooni `job-invoice` platvormi JWT-kontroll jääb sisse. Funktsioon kontrollib lisaks Supabase Authist kasutaja tegelikku isikut ning olemasolevast kasutajate tabelist aktiivset juhataja rolli. Saatmisõigus jääb senisele omanikule; teistele kasutajatele uusi õigusi ei anta. Avaliku `invoice-assistant` töölehe täitmist kaitseb eelpool kirjeldatud piiratud ühekordne volitus.

RIK-i ja Fixie ühendus kasutab sama Supabase'i projekti olemasolevaid serveri saladusi. Ühenduse võtmeid ei saadeta brauserisse. Olemasolevad `job_invoices`, `job_delivery_sheets`, `job_invoice_delivery` ja `ai_manager.finance_docs` kirjed ning kinnituse versiooni- ja topeltarvekontrollid jäävad kasutusse.

## Tõrke käsitlemine

Ebaõnnestunud toimingu etapp ja piiratud pikkusega puhastatud veateade salvestatakse saatmiskirjele. Äpp näitab sama selgitust ka pärast lehe värskendamist. Võrgutõrget või tundmatut vastust ei käsitleta õnnestunud saatmisena. Automaatset kordussaatmist ei ole.

Enne teadmata tulemusega katse vabastamist kontrolli e-arveldajast arve olemasolu, numbrit, staatust ja saatmisajalugu. Kui katkestus oli enne arve loomist, kontrolli ka kliendikirjet ning API päringute ajalugu. Taastamisel säilita algse katse audit ja nõua uut eelvaadet ning kinnitust.

## Kontroll ja avaldamine

Käivita tööäpi juurkaustas `npm test`. See hõlmab kasutajaliidese olekuid, SQL-i tõrkeväljade ja lukkude kontrolli ning Edge Functioni autentimise ja arveldusvoo teste.

Rakenda esmalt migratsioonid `20261215210000_invoice_delivery_failure.sql`, `20261215223000_invoice_assistant_tasks.sql` ja `20261215233000_invoice_google_connection.sql`. Avalda sama moodulikomplekt (sealhulgas `google-connection.js`) funktsioonina `job-invoice` (algusfail `index.js`, `verify_jwt = true`) ja funktsioonina `invoice-assistant` (algusfail `worker-index.js`, `verify_jwt = false`; isiklik, piiratud volitus kontrollitakse rakenduses). Avalda seejärel tööäpp.

Assistendi käivitus on migratsiooni järel vaikimisi väljas. Aktiveeri teenuse rolli RPC `ek_invoice_assistant('configure', ...)` abil alles pärast Assistendi tegeliku sündmuse seadistuse ja serveri Gmaili ühenduse kontrolli. Hoia seadistuses kontrollitud automaatika viide. `issue_probe` loob administraatorile kuni kümneminutilise ühekordse volituse ainult Gmaili saatmisloa ja kontotunnuse kontrolliks; worker `readiness` ei saa selle volitusega lugeda ega saata arveid või e-kirju. Ülesande volitus ja kontrolli volitus on eraldi.

Kontrolli päris sisselogitud juhataja vaates arve eelvaadet; kliendile saatmine vajab konkreetse arve kinnitust. Ühenduse proov ei ole tõend pärisarve saatmisest.
