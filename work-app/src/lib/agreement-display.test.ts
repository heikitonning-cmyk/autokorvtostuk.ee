import test from 'node:test'
import assert from 'node:assert/strict'
import { agreementDisplay } from './agreement-display.ts'

test('only an explicit breakdown matching the agreed cents is displayed, never contacts or hourly extras as items',()=>{
  const note='Kinnitatud 15.11.2026 summa 142 € (80 € kuni 2 m² parandus + 42 € kaks sõela + 20 € sõit). Lisatööd kokkuleppel 30 €/h inimese kohta (2 inimest = 60 €/h). Nimi, kontakt@example.org.'
  assert.deepEqual(agreementDisplay(note,14200),{
    rows:[{label:'kuni 2 m² parandus',amount:8000},{label:'kaks sõela',amount:4200},{label:'sõit',amount:2000}],
    extras:'Lisatööd kokkuleppel 30 €/h inimese kohta (2 inimest = 60 €/h).'
  })
  assert.equal(agreementDisplay(note,15000).rows.length,0)
  assert.equal(agreementDisplay(note.replace('142 €','155 €'),14200).rows.length,0)
})
test('one item per line works with cents, additional notes and no hourly rates in the sum',()=>{
  assert.deepEqual(agreementDisplay('Töö 49,95 €\nSõit 10.05 €\nLisatööd 25,50 €/h.\nHelista ette.',6000),{
    rows:[{label:'Töö',amount:4995},{label:'Sõit',amount:1005}], extras:'Lisatööd 25,50 €/h.'
  })
})
test('no breakdown from unrelated text, competing prices, per-unit rates or incomplete sums',()=>{
  for(const note of ['', 'Kontrollida 20 m² kell 11.00.', '50 € (20 € sõit + 30 €/h töö)', '50 € (20 € sõit + 30 € töö + materjal)', 'Töö 50 €\nSõit 25 €', 'Töö 50 €\nTöö 50 €','Töö 50 €/h','Hind 50 € (50 € töö) või 50 € (50 € transport)']) {
    assert.equal(agreementDisplay(note,5000).rows.length,0,note)
  }
  assert.deepEqual(agreementDisplay('',0),{rows:[],extras:''})
})
