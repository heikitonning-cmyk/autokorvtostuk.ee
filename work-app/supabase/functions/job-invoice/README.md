# Tööäpi arveühendus

Tööäpp kasutab arve koostamiseks ja saatmiseks otse e-arveldaja liidest. Ühendus ei vaja Gmaili, Assistendi ega AI-pealiku käivitamist. Juhataja kinnitab iga arve eraldi. Vaikimisi saab saata PDF-i e-postiga. Valida saab ka e-arve.

## Eelvaade ja saatmine

1. Tööäpi `POST /api/jobs/:id/invoice-delivery` kontrollib sisselogitud juhatajat ja päringu päritolu. Funktsioon `job-invoice` kontrollib JWT-d, omaniku isikut ja aktiivset juhataja rolli. `fin_assistant_status` loeb andmebaasist varasemaid ülesandeid ja saatmiskirjet, et vältida topeltarvet.
2. **Ava arve eelvaade** kutsub toimingut `fin_preview`. See kontrollib allkirjastatud saatelehte, loeb e-arveldajast kliente ja müügiarveid ning valmistab tööäpi andmebaasis ette mustandi ja kolmeminutilise ühekordse kinnituse. Kliendikaarti ega arvet e-arveldajas veel ei looda.
3. **Kinnita ja saada arve** kasutab `mode=direct` ja `confirm=true`. Vana vaate kinnituse korral tuleb avada uus eelvaade. Toiming `fin_send` kontrollib uuesti saatelehte, arve versiooni, numbrit, klienti ja summat. Andmebaas seob kinnituse ühe katsega enne esimest välist kirjutamist.
4. Vajadusel lisab liides e-arveldajasse ettevõtte kliendikaardi. Seejärel loob ja kontrollib arve, kinnitab selle ning taotleb saatmist valitud kanalisse.
5. Pärast e-arveldaja kinnitust salvestab tööäpp saatmiskirje ja loeb selle tagasi. Linnuke eeldab saatmise kinnitust, aega ja arvenumbrit. See ei tõenda, et adressaat kirja avas.

## Kui tulemus jääb teadmata

Tööäpp säilitab tõrke etapi ja piiratud pikkusega puhastatud teate. Teadmata tulemusega katset ei korrata automaatselt.

**Kontrolli e-arveldajast** kutsub toimingut `fin_review`. See kasutab ainult lugemispäringuid, võrdleb katset klientide ja müügiarvetega ning näitab võimalikke vasteid. Kontroll ei muuda arveid, saatmise lukku ega kinnitusi. Kui leidub võimalik vaste või päring jäi poolikuks, kontrolli e-arveldajas arve numbrit, olekut ja saatmisajalugu. Olemasolevat arvet ei tohi uuesti luua.

Enne tõendatult ebaõnnestunud katse vabastamist säilita algse dokumendi ja saatmiskirje ajalugu. Järgmine katse vajab uut eelvaadet ja omaniku kinnitust.

## Hooldus

RIK-i ja Fixie ühenduse võtmed on serveris. Kasutusel on senised tabelid `job_invoices`, `job_delivery_sheets`, `job_invoice_delivery` ja `ai_manager.finance_docs`. Varasema Assistendi vooga seotud andmebaasimigratsioonid ja olekukontrollid jäävad alles. Otseühendus ei lisa ülesandeid järjekorda ega kasuta Google’i volitust.

Käivita tööäpi juurkaustas `npm test` ja `npm run typecheck`. Avalda funktsioon `job-invoice` koos moodulitega, kasutades algusfaili `index.js` ja seadet `verify_jwt = true`. Kontrolli juhataja vaates arve eelvaadet. Pärisarve saatmine vajab konkreetse arve kinnitust.
