import { test, expect } from '@playwright/test'
import { build } from 'vite'
import type { RollupOutput } from 'rollup'
import type * as StoreModule from '../../src/store'

declare global { interface Window { storeModule: typeof StoreModule } }

let script: string
test.beforeAll(async () => {
  const result = await build({
    configFile: false, logLevel: 'silent', build: { write: false,
      lib: { entry: 'src/store.ts', name: 'storeModule', formats: ['iife'] } }
  }) as RollupOutput[]
  script = result[0].output[0].code
})

test('commits across instances and simultaneous changes, mirrors and recovers an open contraction', async ({ page }) => {
  await page.route('**/store-test', route => route.fulfill({ contentType: 'text/html', body: '<title>Storage test</title>' }))
  await page.goto('/store-test')
  await page.addScriptTag({ content: script })
  const result = await page.evaluate(async () => {
    const { createStore } = window.storeModule
    const open = { id: 'one', start: 12345, end: null, edited: false }
    const first = createStore()
    const second = createStore()
    await Promise.all([
      first.mutate(state => { state.contractions.push(open) }),
      second.mutate(state => { state.settings.firstName = 'Anika' })
    ])
    const saved = await createStore().read()
    const mirror = JSON.parse(localStorage.getItem('toco-open')!)
    // A new database entry exercises recovery without deleting an open database.
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('toco-labor')
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction('records', 'readwrite')
        tx.objectStore('records').clear()
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onerror = () => reject(tx.error)
      }
      req.onerror = () => reject(req.error)
    })
    const recovered = await createStore().read()
    await second.mutate(s => { s.contractions[0].end = 20000 })
    localStorage.setItem('toco-open', JSON.stringify(open))
    const closed = await first.read()
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { persist: async () => true } })
    await first.requestPersistence()
    return { saved, mirror, recovered, closed, persistence: (await second.read()).persistence }
  })
  expect(result.saved.settings.firstName).toBe('Anika')
  expect(result.saved.contractions).toEqual([result.mirror])
  expect(result.recovered.contractions).toEqual([result.mirror])
  expect(result.closed.contractions[0].end).toBe(20000)
  expect(result.persistence).toBe('granted')
})

test('a stale acknowledgment cannot discard a newer saved change',async({page})=>{
 await page.route('**/queue-test',route=>route.fulfill({contentType:'text/html',body:'<title>Queue</title>'}))
 await page.goto('/queue-test')
 await page.addScriptTag({content:script})
 const result=await page.evaluate(async()=>{
  const store=window.storeModule.createStore({now:()=>123})
  await store.mutate(s=>{s.share={id:'a'.repeat(22),token:'b'.repeat(43),key:'c'.repeat(43),started:1}})
  const first=await store.pending()
  await store.mutate(s=>{s.settings.firstName='Anika'})
  await store.ack(first!.revision)
  const next=await window.storeModule.createStore().pending()
  await store.ack(next!.revision)
  return [next?.state.settings.firstName,(await store.pending())?.due]
 })
 expect(result).toEqual(['Anika',false])
})
