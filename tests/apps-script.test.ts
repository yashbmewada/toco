import { expect, it } from 'vitest'
import { sheet } from './sheet'

it('accepts identical retries and rejects stale or conflicting writes without losing rows', () => {
  const log = sheet()
  expect(log.write(2, ['a', 'b']).ok).toBe(true)
  expect(log.write(2, ['a', 'b']).ok).toBe(true)
  expect(log.write(1, []).ok).toBe(false)
  expect(log.write(2, []).ok).toBe(false)
  expect(log.read().contractions).toEqual([{ id: 'a' }, { id: 'b' }])
  expect(log.write(3, ['b']).ok).toBe(true)
  expect(log.read().contractions).toEqual([{ id: 'b' }])
})

it('keeps read and write permissions separate', () => {
  const log = sheet()
  expect(log.write(1, ['a'], 'read')).toEqual({ ok: false })
  expect(log.read('write')).toEqual({ ok: false })
})
