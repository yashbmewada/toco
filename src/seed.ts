// Demo builds only (`vite build --mode demo`). Fills this browser's log with a
// fictional family so the app can be tried without timing real contractions.
import { createStore } from './store'
import type { Contraction } from './model'

const minute = 60_000
const now = Date.now()
const wobble = (n: number) => (Math.random() * 2 - 1) * n

// Six hours: early labor about 13 minutes apart, then about 8, then about
// 3.8 minutes apart and a minute long for the last 70 minutes.
const contractions: Contraction[] = []
for (let t = now - 6 * 60 * minute; t < now - 3 * minute; ) {
  const ago = now - t
  const [gap, seconds] =
    ago > 3 * 60 * minute ? [13, 40] : ago > 70 * minute ? [8, 50] : [3.8, 64]
  contractions.push({
    id: crypto.randomUUID(),
    start: Math.round(t),
    end: Math.round(t + (seconds + wobble(6)) * 1000),
    edited: false,
  })
  t += (gap + wobble(Math.min(gap * 0.1, 0.15))) * minute
}

const store = createStore()
await store.mutate((state) => {
  Object.assign(state.settings, {
    firstName: 'Anika',
    partnerName: 'Dev',
    dueDate: new Date(now + 5 * 86_400_000).toISOString().slice(0, 10),
    ldNumber: '415-555-0142',
    doulaName: 'Maya',
    doulaNumber: '415-555-0187',
    setupComplete: true,
  })
  state.contractions = contractions
  state.events = [
    {
      id: crypto.randomUUID(),
      type: 'note',
      at: now - 150 * minute,
      detail: 'Had toast and water. Resting on the ball.',
    },
  ]
  delete state.share
})
location.replace('./')
