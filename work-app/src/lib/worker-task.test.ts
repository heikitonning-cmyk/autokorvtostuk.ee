import test from 'node:test'
import assert from 'node:assert/strict'
import { workerTask } from './worker-task.ts'
test('worker instructions preserve task and access but omit old commercial boilerplate',()=>{
 const source='Puhastada rennid. Kõrgus 6 m. Hinnang 2 h, esialgne hind 165 €. Hoovis pääseb ligi.\nKirjavahetus: https://mail.google.com/x'
 assert.equal(workerTask(source),'Puhastada rennid.\nKõrgus 6 m.\nHoovis pääseb ligi.')
 assert.ok(source.includes('165'))
})
test('website booking keeps crew and operator task without prices',()=>{
 const source='Töö liik: Rennide puhastus\\nLisameeste arv: 2\\nOperaator teostab töö: Jah\\nOperaatori teostatav töö: +30 €\\nEeldatav koguhind: 310 €\\nLisainfo: Ära alusta enne telefonikõnet.'
 assert.equal(workerTask(source),'Töö liik: Rennide puhastus\nLisameeste arv: 2\nOperaator teostab töö: Jah\nLisainfo: Ära alusta enne telefonikõnet.')
 assert.equal(workerTask(null),'')
})
