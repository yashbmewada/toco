import { it, expect } from 'vitest'
import { snapshot, encode, decode } from '../src/codec'
import { initialState } from '../src/model'
import { base } from './scenarios/series'

it.each([0, 1, 300])(
  'shares %i rows with events and no credentials',
  async (n) => {
    const s = initialState()
    s.share = { id: 'secret-id', token: 'secret-token', key: 'secret-key', started: 0 }
    let start = base,
      seed = 11
    const random = () => (seed = (seed * 16807) % 2147483647)
    for (let i = 0; i < n; i++) {
      start += (180 + (random() % 800)) * 1000
      s.contractions.push({
        id: crypto.randomUUID(),
        start,
        end: i === n - 1 ? null : start + (35 + (random() % 40)) * 1000,
        rating: ['mild', 'strong', 'very strong'][random() % 3],
        edited: i === 2,
      })
    }
    if (n)
      s.events.push({
        id: 'water',
        at: base + 123,
        type: 'waters',
        detail: '🌿',
        waterColor: 'green',
      })
    const data = snapshot(s, { now: () => start + 9999 })
    const fragment = await encode(data)
    expect(fragment.length).toBeLessThan(2000)
    expect(JSON.stringify(data)).not.toContain('secret')
    expect(await decode(fragment)).toEqual(data)
  },
)
it('rejects corrupted data', async () => {
  await expect(decode('broken')).rejects.toThrow()
})
