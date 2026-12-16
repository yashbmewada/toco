import { beforeEach, describe, expect, it } from 'vitest'
import {
  BUDGET_SAVE_EVERY,
  DAY_MS,
  MAX_BODY_BYTES,
  READ_BUDGET,
  RETENTION_MS,
  RoomCore,
  constantTimeEqual,
  sha256Hex,
  WRITE_BUDGET,
} from '../src/room'
import { FakeSocket, FakeStorage, TOKEN } from './fakes'

const OTHER = 'B'.repeat(43)
const T0 = Date.UTC(2026, 11, 15, 3, 0, 0)

function req(method: string, opts: { token?: string; body?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...opts.headers }
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`
  return new Request('https://relay.test/rooms/abcdefghijklmnopqrstuv', { method, headers, body: opts.body })
}

const putReq = (seq: unknown, box: unknown = 'c2VhbGVk', token = TOKEN) =>
  req('PUT', { token, body: JSON.stringify({ seq, box }) })

describe('RoomCore', () => {
  let storage: FakeStorage
  let now: number
  let sockets: FakeSocket[]
  let core: RoomCore
  // A fresh core on the same storage, as after hibernation or eviction.
  const restart = () => (core = new RoomCore({ storage, now: () => now, sockets: () => sockets }))

  beforeEach(() => {
    storage = new FakeStorage()
    now = T0
    sockets = []
    restart()
  })

  it('claims the room on the first PUT and stores only the token hash', async () => {
    const res = await core.handle(putReq(1))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, seq: 1 })
    const stored = storage.data.get('state') as Record<string, unknown>
    expect(Object.keys(stored).sort()).toEqual(['box', 'budget', 'lastPut', 'seq', 'tokenHash'])
    expect(stored.tokenHash).toBe(await sha256Hex(TOKEN))
    expect(JSON.stringify([...storage.data])).not.toContain(TOKEN)
  })

  it('writes one storage row per PUT after the claim', async () => {
    await core.handle(putReq(1))
    const before = { writes: storage.writes, alarms: storage.alarmWrites }
    restart()
    expect((await core.handle(putReq(2))).status).toBe(200)
    expect((await core.handle(putReq(3))).status).toBe(200)
    expect(storage.writes - before.writes).toBe(2)
    expect(storage.alarmWrites - before.alarms).toBe(0)
  })

  it('rejects a wrong token with 403 and keeps the state', async () => {
    await core.handle(putReq(1, 'b25l'))
    expect((await core.handle(putReq(2, 'dHdv', OTHER))).status).toBe(403)
    expect((await core.handle(req('DELETE', { token: OTHER }))).status).toBe(403)
    expect(await (await core.handle(req('GET'))).json()).toEqual({ seq: 1, box: 'b25l' })
  })

  it('answers a replayed or older seq with 409 and the current seq', async () => {
    await core.handle(putReq(5))
    for (const seq of [5, 4]) {
      const res = await core.handle(putReq(seq))
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ seq: 5 })
    }
  })

  it('refuses bodies over 64 KB with 413', async () => {
    const box = 'x'.repeat(MAX_BODY_BYTES)
    expect((await core.handle(putReq(1, box))).status).toBe(413)
    const fits = 'x'.repeat(MAX_BODY_BYTES - JSON.stringify({ seq: 1, box: '' }).length)
    expect((await core.handle(putReq(1, fits))).status).toBe(200)
  })

  it('refuses a lying Content-Length before reading the body', async () => {
    const r = req('PUT', { token: TOKEN, body: '{}', headers: { 'Content-Length': String(MAX_BODY_BYTES + 1) } })
    expect((await core.handle(r)).status).toBe(413)
  })

  it('answers malformed tokens and bodies with 400', async () => {
    const bad = [
      req('PUT', { body: JSON.stringify({ seq: 1, box: 'eA' }) }),
      putReq(1, 'eA', 'A'.repeat(42)),
      putReq(1, 'eA', 'A'.repeat(44)),
      putReq(1, 'eA', 'A'.repeat(42) + '='),
      req('PUT', { token: TOKEN, body: 'not json' }),
      putReq(0),
      putReq(-1),
      putReq(1.5),
      putReq('1'),
      putReq(2 ** 53),
      putReq(1, ''),
      putReq(1, 'a+b/'),
      putReq(1, 42),
      req('DELETE'),
      req('DELETE', { token: 'short' }),
    ]
    for (const r of bad) expect((await core.handle(r)).status).toBe(400)
    expect(storage.data.has('state')).toBe(false)
  })

  it('serves GET as 404, then 200, then 410, never cached', async () => {
    let res = await core.handle(req('GET'))
    expect(res.status).toBe(404)
    await core.handle(putReq(3, 'Ym94'))
    res = await core.handle(req('GET'))
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(await res.json()).toEqual({ seq: 3, box: 'Ym94' })
    expect((await core.handle(req('DELETE', { token: TOKEN }))).status).toBe(204)
    res = await core.handle(req('GET'))
    expect(res.status).toBe(410)
    expect(await res.json()).toEqual({ gone: true })
  })

  it('keeps a tombstone after DELETE so PUT and DELETE get 410', async () => {
    expect((await core.handle(req('DELETE', { token: TOKEN }))).status).toBe(404)
    await core.handle(putReq(1))
    expect((await core.handle(req('DELETE', { token: TOKEN }))).status).toBe(204)
    restart()
    expect((await core.handle(putReq(2))).status).toBe(410)
    expect((await core.handle(putReq(2, 'eA', OTHER))).status).toBe(410)
    expect((await core.handle(req('DELETE', { token: TOKEN }))).status).toBe(410)
    const stored = storage.data.get('state') as Record<string, unknown>
    expect(stored.box).toBeUndefined()
    expect(stored.deletedAt).toBe(T0)
    expect(storage.alarmAt).toBe(T0 + RETENTION_MS)
  })

  const day = Math.floor(T0 / DAY_MS)
  const fill = async (n: number, make: () => Request, expected: number) => {
    for (let i = 0; i < n; i++) {
      const status = (await core.handle(make())).status
      if (status !== expected) throw new Error(`request ${i + 1} got ${status}`)
    }
  }

  it('caps reads at 15,000 a day without locking the family out of PUT and DELETE', async () => {
    await core.handle(putReq(1))
    await fill(READ_BUDGET, () => req('GET'), 200)
    const res = await core.handle(req('GET'))
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ budget: true })
    expect(await core.charge('read')).toBe(false) // WebSocket connects share the read cap
    expect((await core.handle(putReq(2))).status).toBe(200)
    expect((await core.handle(req('DELETE', { token: TOKEN }))).status).toBe(204)

    now = Date.UTC(2026, 11, 16, 0, 0, 0)
    expect((await core.handle(req('GET'))).status).toBe(410)
  })

  it('caps authenticated writes at 5,000 a day and keeps serving reads', async () => {
    await fill(WRITE_BUDGET, (() => {
      let seq = 0
      return () => putReq(++seq)
    })(), 200)
    expect((await core.handle(putReq(WRITE_BUDGET + 1))).status).toBe(429)
    expect((await core.handle(req('DELETE', { token: TOKEN }))).status).toBe(429)
    expect((await core.handle(req('GET'))).status).toBe(200)
    now = Date.UTC(2026, 11, 16, 0, 0, 0)
    expect((await core.handle(putReq(WRITE_BUDGET + 1))).status).toBe(200)
  })

  it('counts unauthenticated PUT and DELETE against the read cap', async () => {
    await core.handle(putReq(1))
    let seq = 1
    const attempts = [
      () => putReq(++seq, 'eA', OTHER),
      () => req('DELETE', { token: OTHER }),
      () => req('PUT', { body: JSON.stringify({ seq: 9, box: 'eA' }) }),
      () => req('DELETE'),
    ]
    let i = 0
    for (let n = 0; n < READ_BUDGET; n++) {
      const status = (await core.handle(attempts[i++ % attempts.length]())).status
      if (status !== 403 && status !== 400) throw new Error(`attempt ${n + 1} got ${status}`)
    }
    expect((await core.handle(req('GET'))).status).toBe(429)
    expect((await core.handle(putReq(OTHER.length, 'eA', OTHER))).status).toBe(429)
    expect((await core.handle(putReq(++seq))).status).toBe(200)
    expect((storage.data.get('state') as { budget: unknown }).budget).toEqual({ day, reads: READ_BUDGET, writes: 2 })
  })

  it('saves the counts with each PUT in the same row, so a restart keeps them', async () => {
    await core.handle(putReq(1))
    const reads = BUDGET_SAVE_EVERY - 1
    await fill(reads, () => req('GET'), 200)
    const writes = storage.writes
    await core.handle(putReq(2))
    expect(storage.writes - writes).toBe(1)
    expect(storage.data.has('budget')).toBe(false)
    expect((storage.data.get('state') as { budget: unknown }).budget).toEqual({ day, reads, writes: 2 })
    restart()
    await fill(READ_BUDGET - reads, () => req('GET'), 200)
    expect((await core.handle(req('GET'))).status).toBe(429)
  })

  it(`saves reads every ${BUDGET_SAVE_EVERY} and when a socket closes, so light traffic still hits the cap`, async () => {
    await fill(BUDGET_SAVE_EVERY + 3, () => req('GET'), 404)
    expect(storage.data.get('budget')).toEqual({ day, reads: BUDGET_SAVE_EVERY, writes: 0 })
    await core.saveBudget()
    expect(storage.data.get('budget')).toEqual({ day, reads: BUDGET_SAVE_EVERY + 3, writes: 0 })
    const writes = storage.writes
    await core.saveBudget()
    expect(storage.writes).toBe(writes) // nothing new, no write

    // A viewer that comes back after each eviction: three requests per wake.
    let used = BUDGET_SAVE_EVERY + 3
    while (used < READ_BUDGET) {
      restart()
      for (let i = 0; i < 3 && used < READ_BUDGET; i++, used++) await core.handle(req('GET'))
      await core.saveBudget()
    }
    restart()
    expect((await core.handle(req('GET'))).status).toBe(429)
  })

  it('deletes the room 7 days after the last PUT', async () => {
    await core.handle(putReq(1))
    expect(storage.alarmAt).toBe(T0 + RETENTION_MS)
    now = T0 + 3 * DAY_MS
    await core.handle(putReq(2))
    now = T0 + RETENTION_MS
    restart()
    await core.alarm()
    expect(storage.alarmAt).toBe(T0 + 3 * DAY_MS + RETENTION_MS)
    expect((await core.handle(req('GET'))).status).toBe(200)
    now = storage.alarmAt!
    await core.alarm()
    expect(storage.data.size).toBe(0)
    expect((await core.handle(req('GET'))).status).toBe(404)
  })

  it('tells open sockets the room is gone before retention deletes it', async () => {
    await core.handle(putReq(1))
    const ws = new FakeSocket()
    sockets.push(ws)
    now = T0 + RETENTION_MS
    await core.alarm()
    expect(storage.data.size).toBe(0)
    expect(ws.messages.at(-1)).toEqual({ gone: true })
    expect(ws.closed).toBe(1000)
  })

  it('drops the tombstone 7 days after DELETE, freeing the id', async () => {
    await core.handle(putReq(1))
    now = T0 + DAY_MS
    await core.handle(req('DELETE', { token: TOKEN }))
    expect(storage.alarmAt).toBe(T0 + DAY_MS + RETENTION_MS)
    now = T0 + RETENTION_MS
    await core.alarm()
    expect((await core.handle(req('GET'))).status).toBe(410)
    now = T0 + DAY_MS + RETENTION_MS
    await core.alarm()
    expect(storage.data.size).toBe(0)
    expect((await core.handle(req('GET'))).status).toBe(404)
    expect((await core.handle(putReq(1, 'eA', OTHER))).status).toBe(200)
  })

  it('greets sockets with the current state and pushes each PUT', async () => {
    const early = new FakeSocket()
    sockets.push(early)
    await core.greet(early)
    expect(early.sent).toEqual([])

    await core.handle(putReq(1, 'b25l'))
    const late = new FakeSocket()
    sockets.push(late)
    await core.greet(late)
    await core.handle(putReq(2, 'dHdv'))
    await core.handle(putReq(2, 'cmVqZWN0ZWQ')) // 409, not pushed

    expect(early.messages).toEqual([{ seq: 1, box: 'b25l' }, { seq: 2, box: 'dHdv' }])
    expect(late.messages).toEqual([{ seq: 1, box: 'b25l' }, { seq: 2, box: 'dHdv' }])
  })

  it('pushes gone and closes sockets on DELETE, and greets later sockets with gone', async () => {
    await core.handle(putReq(1))
    const ws = new FakeSocket()
    sockets.push(ws)
    await core.handle(req('DELETE', { token: TOKEN }))
    expect(ws.messages.at(-1)).toEqual({ gone: true })
    expect(ws.closed).toBe(1000)

    const later = new FakeSocket()
    await core.greet(later)
    expect(later.messages).toEqual([{ gone: true }])
    expect(later.closed).toBe(1000)
  })

  it('keeps broadcasting when one socket is already closed', async () => {
    const dead = new FakeSocket()
    dead.closed = 1006
    const alive = new FakeSocket()
    sockets.push(dead, alive)
    expect((await core.handle(putReq(1, 'eA'))).status).toBe(200)
    expect(alive.messages).toEqual([{ seq: 1, box: 'eA' }])
  })

  it('compares hashes in constant time over the full length', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true)
    expect(constantTimeEqual('abc', 'abd')).toBe(false)
    expect(constantTimeEqual('abc', 'ab')).toBe(false)
    expect(constantTimeEqual('', '')).toBe(true)
  })
})
