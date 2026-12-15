# Tööäpi arveühendus

Tööäpi `POST /api/jobs/:id/invoice-delivery` kasutab seda eraldiseisvat Supabase Edge Functionit. Arve eelvaade ja saatmine ei kutsu AI-pealiku rakendust, selle Edge Functionit ega keelemudelit.

## Lubatud toimingud

- `fin_capabilities`: kas sisselogitud juhataja saab saatmisvoogu kasutada.
- `fin_preview`: loeb allkirjastatud saatelehe ja e-arveldaja hetkeseisu ning valmistab ette ühe arve kinnituse.
- `fin_send`: kontrollib kehtivat ühekordset kinnitust, loob vajadusel ettevõtte kliendikaardi, loob ja kinnitab arve ning saadab selle kinnitatud kanalisse.

Assistent saab kasutada tööäpi sama eelvaate ja kinnituse voogu kasutaja korralduse alusel. Eraldi assistendi API-võtit ega autentimisest mööduvat otspunkti siin ei ole.

## Õigused ja olemasolevad andmed

Platvormi JWT-kontroll jääb sisse. Funktsioon kontrollib lisaks Supabase Authist kasutaja tegelikku isikut ning olemasolevast kasutajate tabelist aktiivset juhataja rolli. Saatmisõigus jääb senisele omanikule; teistele kasutajatele uusi õigusi ei anta.

RIK-i ja Fixie ühendus kasutab sama Supabase'i projekti olemasolevaid serveri saladusi. Ühenduse võtmeid ei saadeta brauserisse. Olemasolevad `job_invoices`, `job_delivery_sheets`, `job_invoice_delivery` ja `ai_manager.finance_docs` kirjed ning kinnituse versiooni- ja topeltarvekontrollid jäävad kasutusse.

## Tõrke käsitlemine

Ebaõnnestunud toimingu etapp ja piiratud pikkusega puhastatud veateade salvestatakse saatmiskirjele. Äpp näitab sama selgitust ka pärast lehe värskendamist. Võrgutõrget või tundmatut vastust ei käsitleta õnnestunud saatmisena. Automaatset kordussaatmist ei ole.

Enne teadmata tulemusega katse vabastamist kontrolli e-arveldajast arve olemasolu, numbrit, staatust ja saatmisajalugu. Kui katkestus oli enne arve loomist, kontrolli ka kliendikirjet ning API päringute ajalugu. Taastamisel säilita algse katse audit ja nõua uut eelvaadet ning kinnitust.

## Kontroll ja avaldamine

Käivita tööäpi juurkaustas `npm test`. See hõlmab kasutajaliidese olekuid, SQL-i tõrkeväljade ja lukkude kontrolli ning Edge Functioni autentimise ja arveldusvoo teste.

Rakenda esmalt migratsioon `20261215210000_invoice_delivery_failure.sql`. Avalda funktsioon nimega `job-invoice`, algusfailiga `index.js` ja seadistusega `verify_jwt = true`. Avalda seejärel tööäpp. Kontrolli päris sisselogitud juhataja vaates arve eelvaadet; kliendile saatmine vajab konkreetse arve kinnitust.
