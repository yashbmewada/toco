import { expect, it } from 'vitest'
import { encode, fromBase64url, snapshot, toBase64url } from '../src/codec'
import { initialState } from '../src/model'
import {
  createRoom,
  openBox,
  parseViewerLink,
  seal,
  viewerLink,
  type Payload,
} from '../src/share/room'

async function payload(seq = 7, status: Payload['status'] = 'live'): Promise<Payload> {
  const state = initialState()
  state.settings.firstName = 'Anika'
  state.contractions.push({ id: 'a', start: 60_000, end: 120_000, edited: false, rating: 'strong' })
  state.events.push({ id: 'b', type: 'waters', at: 90_000, detail: 'clear' })
  return { v: 1, seq, sent: 130_000, status, d: await encode(snapshot(state, { now: () => 125_000 })) }
}

it('creates rooms with the sizes in the contract', () => {
  const room = createRoom(42)
  expect(room.id).toMatch(/^[A-Za-z0-9_-]{22}$/)
  expect(room.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(room.key).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(fromBase64url(room.key)).toHaveLength(32)
  expect(room.started).toBe(42)
  expect(createRoom().id).not.toBe(room.id)
})

it('round-trips base64url bytes', () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i)
  expect(fromBase64url(toBase64url(bytes))).toEqual(bytes)
  expect(() => fromBase64url('a+b/')).toThrow()
})

it('opens what it sealed', async () => {
  const room = createRoom()
  const sent = await payload()
  const opened = await openBox(room.id, room.key, await seal(room, sent))
  expect(opened).toMatchObject({ seq: 7, sent: 130_000, status: 'live' })
  expect(opened.snapshot.settings.firstName).toBe('Anika')
  expect(opened.snapshot.contractions[0]).toMatchObject({ start: 60_000, end: 120_000, rating: 'strong' })
})

it('rejects a wrong key, a box moved to another room and a tampered byte', async () => {
  const room = createRoom()
  const other = createRoom()
  const box = await seal(room, await payload())
  await expect(openBox(room.id, other.key, box)).rejects.toThrow()
  await expect(openBox(other.id, room.key, box)).rejects.toThrow()
  const bytes = fromBase64url(box)
  bytes[20] ^= 1
  await expect(openBox(room.id, room.key, toBase64url(bytes))).rejects.toThrow()
  await expect(openBox(room.id, room.key, 'short')).rejects.toThrow()
})

it('rejects boxes with an unknown version, bad seq or status', async () => {
  const room = createRoom()
  for (const change of [{ v: 2 }, { seq: 0 }, { seq: 1.5 }, { status: 'paused' }, { d: 'broken' }]) {
    const bad = { ...(await payload()), ...change } as Payload
    await expect(openBox(room.id, room.key, await seal(room, bad))).rejects.toThrow()
  }
})

it('builds and parses viewer links', () => {
  const room = createRoom()
  const link = viewerLink('https://example.org/toco/view.html#old', room, 'abc_-1')
  expect(link).toBe(`https://example.org/toco/view.html#r=${room.id}.${room.key}&d=abc_-1`)
  expect(parseViewerLink(new URL(link).hash)).toEqual({ room: { id: room.id, key: room.key }, d: 'abc_-1' })
  expect(parseViewerLink('#d=xyz')).toEqual({ d: 'xyz' })
  expect(parseViewerLink('#r=short.key&d=xyz')).toEqual({ d: 'xyz' })
  expect(parseViewerLink(`r=${room.id}.${room.key}.extra`)).toEqual({})
})
