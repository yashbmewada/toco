import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { exportCsv, importCsv } from '../src/csv'
import { initialState, type AppState } from '../src/model'
import { createRoom, openBox, type Opened } from '../src/share/room'
import { needsSync, unpack } from '../src/store'
import { followRoom, type FollowStatus } from '../src/share/follow'
import {
  relayUrl,
  sendPending,
  startSync,
  statuses,
  SyncProblem,
  type SyncStatus,
  type Outbox,
} from '../src/share/send'
import { fakeRelay, relayBase } from './fake-relay'

const hour = 3_600_000

/** Mirrors the store: revision grows on every change, dirty follows needsSync. */
function memoryQueue(state: AppState, start = Date.now()) {
  let revision = start
  let dirty = needsSync(state)
  let sent: number | undefined
  const queue: Outbox & { state: AppState; acks: number[] } = {
    state,
    acks: [],
    async pending() {
      return { state: structuredClone(state), revision, due: dirty, sent: sent === revision }
    },
    async ack(r) {
      queue.acks.push(r)
      if (r !== revision) return
      sent = r
      dirty = Boolean(state.retired?.length)
    },
    async mutate(change) {
      change(state)
      revision = Math.max(Date.now(), revision + 1)
      dirty = needsSync(state)
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('toco-change'))
      return state
    },
  }
  return queue
}

function family(name: string, at = Date.now()) {
  const state = initialState()
  state.settings.firstName = name
  state.share = createRoom(at - 1000)
  state.contractions.push({ id: name, start: at - 60_000, end: at - 10_000, edited: false })
  return state
}

async function readRoom(relay: ReturnType<typeof fakeRelay>, id: string, key: string) {
  const response = await relay.fetch(`${relayBase}/rooms/${id}`)
  return openBox(id, key, (await response.json()).box)
}

it('reads the relay address from the build and stays off without one', async () => {
  expect(relayUrl).toBe('')
  const fetcher = vi.fn()
  const queue = memoryQueue(family('A'))
  expect(await sendPending(queue, fetcher)).toBeUndefined()
  expect(startSync(queue, () => {}, { fetcher })).toBeTypeOf('function')
  expect(fetcher).not.toHaveBeenCalled()
})

it('makes no request when nothing is shared', async () => {
  const fetcher = vi.fn()
  const state = initialState()
  state.contractions.push({ id: 'a', start: 1, end: 2, edited: false })
  expect(await sendPending(memoryQueue(state), fetcher, relayBase)).toBeUndefined()
  expect(fetcher).not.toHaveBeenCalled()
})

it('uploads a sealed log with seq equal to the revision and acknowledges it', async () => {
  const relay = fakeRelay()
  const state = family('A')
  const queue = memoryQueue(state, 5000)
  const fetcher = vi.fn(relay.fetch)
  expect(await sendPending(queue, fetcher, relayBase)).toBe('sent')
  const [, init] = fetcher.mock.calls[0]
  expect(init?.credentials).toBe('omit')
  expect(String(init?.body)).not.toContain(state.share!.key)
  expect(String(init?.body)).not.toContain('"A"')
  const opened = await readRoom(relay, state.share!.id, state.share!.key)
  expect(opened).toMatchObject({ seq: 5000, status: 'live' })
  expect(opened.snapshot.settings.firstName).toBe('A')
  expect(queue.acks).toEqual([5000])
  expect((await queue.pending())?.due).toBe(false)
})

it('keeps two families apart', async () => {
  const relay = fakeRelay()
  const a = family('Test A')
  const b = family('Test B')
  await sendPending(memoryQueue(a, 100), relay.fetch, relayBase)
  await sendPending(memoryQueue(b, 100), relay.fetch, relayBase)
  // B's key cannot read A's room.
  await expect(readRoom(relay, a.share!.id, b.share!.key)).rejects.toThrow()
  // B's token cannot overwrite or delete A's room.
  const intruder = initialState()
  intruder.share = { ...b.share!, id: a.share!.id }
  intruder.retired = [{ id: a.share!.id, token: b.share!.token }]
  const queue = memoryQueue(intruder, 999)
  await expect(sendPending(queue, relay.fetch, relayBase)).rejects.toThrow(statuses.offline)
  await expect(sendPending(queue, relay.fetch, relayBase, () => Date.now() + 61_000)).rejects.toThrow(statuses.lost)
  expect(relay.log.filter((r) => r.id === a.share!.id).map((r) => r.status)).toEqual([200, 200, 403, 403, 403])
  const still = await readRoom(relay, a.share!.id, a.share!.key)
  expect(still.seq).toBe(100)
  expect(still.snapshot.settings.firstName).toBe('Test A')
})

it('keeps a stale writer queued after a 409', async () => {
  const relay = fakeRelay()
  const state = family('A')
  await sendPending(memoryQueue(state, 9000), relay.fetch, relayBase)
  const stale = memoryQueue(state, 8000)
  const error = await sendPending(stale, relay.fetch, relayBase).catch((e) => e)
  expect(error).toBeInstanceOf(SyncProblem)
  expect(error.message).toBe(statuses.elsewhere)
  expect(error.retryAfter).toBeGreaterThan(0)
  expect(stale.acks).toEqual([])
  expect(await stale.pending()).toMatchObject({ revision: 8000, due: true, sent: false })
  expect((await readRoom(relay, state.share!.id, state.share!.key)).seq).toBe(9000)
})

it('acknowledges a 409 that names its own seq after a lost reply', async () => {
  const relay = fakeRelay()
  const state = family('A')
  await sendPending(memoryQueue(state, 9000), relay.fetch, relayBase)
  const retry = memoryQueue(state, 9000)
  expect(await sendPending(retry, relay.fetch, relayBase)).toBe('sent')
  expect(retry.acks).toEqual([9000])
})

it('stops sharing only when the room is refused twice at least 60 s apart', async () => {
  const relay = fakeRelay()
  const state = family('A')
  await sendPending(memoryQueue(state, 100), relay.fetch, relayBase)
  relay.rooms.set(state.share!.id, { gone: true })
  const queue = memoryQueue(state, 200)
  const t = Date.now()
  const first = await sendPending(queue, relay.fetch, relayBase, () => t).catch((e) => e)
  expect(first.message).not.toBe(statuses.lost)
  expect(first.retryAfter).toBeGreaterThanOrEqual(60_000)
  expect(queue.state.share).toBeDefined()
  await expect(sendPending(queue, relay.fetch, relayBase, () => t + 30_000)).rejects.not.toThrow(statuses.lost)
  expect(queue.state.share).toBeDefined()
  await expect(sendPending(queue, relay.fetch, relayBase, () => t + 60_000)).rejects.toThrow(statuses.lost)
  expect(queue.state.share).toBeUndefined()
  expect((await queue.pending())?.due).toBe(false)
})

it('keeps sharing when a single 403 was a passing fault', async () => {
  const relay = fakeRelay()
  const state = family('A')
  const queue = memoryQueue(state, 100)
  let refuse = true
  const fetcher: typeof fetch = async (input, init) => {
    if (refuse && init?.method === 'PUT') {
      refuse = false
      return Response.json({ error: 'origin' }, { status: 403 })
    }
    return relay.fetch(input, init)
  }
  await expect(sendPending(queue, fetcher, relayBase)).rejects.toThrow(SyncProblem)
  expect(queue.state.share).toBeDefined()
  expect(await sendPending(queue, fetcher, relayBase, () => Date.now() + 61_000)).toBe('sent')
  // The next refusal starts a fresh 60 s wait.
  relay.rooms.set(state.share!.id, { gone: true })
  await queue.mutate(() => {})
  await expect(sendPending(queue, fetcher, relayBase, () => Date.now() + 70_000)).rejects.not.toThrow(statuses.lost)
  expect(queue.state.share).toBeDefined()
})

it('re-reads the outbox and retries once when the relay holds a newer seq from this phone', async () => {
  const relay = fakeRelay()
  const state = family('A')
  await sendPending(memoryQueue(state, 9000), relay.fetch, relayBase)
  const queue = memoryQueue(state, 8000)
  // Another tab of this phone saved a newer change while this PUT was in flight.
  const fetcher: typeof fetch = async (input, init) => {
    const response = await relay.fetch(input, init)
    if (response.status === 409) await queue.mutate(() => {})
    return response
  }
  expect(await sendPending(queue, fetcher, relayBase)).toBe('sent')
  const puts = relay.log.filter((r) => r.method === 'PUT').map((r) => r.status)
  expect(puts).toEqual([200, 409, 200])
  expect((await readRoom(relay, state.share!.id, state.share!.key)).seq).toBeGreaterThan(9000)
  expect((await queue.pending())?.due).toBe(false)
})

it('retries DELETE after a 404 so a late first PUT does not leave the room readable', async () => {
  const relay = fakeRelay()
  const state = family('A')
  const share = state.share!
  const queue = memoryQueue(state, 100)
  // The first PUT leaves the phone but its reply never comes back.
  let late: Promise<Response> | undefined
  const lossy: typeof fetch = async (input, init) => {
    late = new Promise((resolve) => setTimeout(() => resolve(relay.fetch(input, init)), 20_000))
    throw new TypeError('Failed to fetch')
  }
  await expect(sendPending(queue, lossy, relayBase)).rejects.toThrow(statuses.offline)
  await queue.mutate((s) => {
    s.retired = [{ id: share.id, token: share.token }]
    delete s.share
  })
  const t = Date.now()
  await expect(sendPending(queue, relay.fetch, relayBase, () => t)).rejects.toThrow(statuses.deleting)
  expect(queue.state.retired).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(20_000)
  expect((await late)!.status).toBe(200)
  // Not due yet: no request.
  const before = relay.log.length
  await expect(sendPending(queue, relay.fetch, relayBase, () => t + 30_000)).rejects.toThrow(statuses.deleting)
  expect(relay.log.length).toBe(before)
  expect(await sendPending(queue, relay.fetch, relayBase, () => t + 60_000)).toBe('deleted')
  expect(relay.rooms.get(share.id)).toEqual({ gone: true })
  expect(queue.state.retired).toBeUndefined()
})

it('gives up on a room that stays empty after three more DELETEs', async () => {
  const relay = fakeRelay()
  const state = initialState()
  state.retired = [createRoom()].map(({ id, token }) => ({ id, token }))
  const queue = memoryQueue(state, 100)
  let t = Date.now()
  for (let i = 0; i < 3; i++) {
    await expect(sendPending(queue, relay.fetch, relayBase, () => t)).rejects.toThrow(statuses.deleting)
    t += 60_000
  }
  expect(await sendPending(queue, relay.fetch, relayBase, () => t)).toBe('deleted')
  expect(relay.log.map((r) => r.status)).toEqual([404, 404, 404, 404])
  expect((await queue.pending())?.due).toBe(false)
})

it('retries a retired room delete until the relay confirms it', async () => {
  const relay = fakeRelay()
  const state = family('A')
  await sendPending(memoryQueue(state, 100), relay.fetch, relayBase)
  const id = state.share!.id
  state.retired = [{ id, token: state.share!.token }]
  delete state.share
  const queue = memoryQueue(state, 200)
  relay.offline = true
  await expect(sendPending(queue, relay.fetch, relayBase)).rejects.toThrow(statuses.deleting)
  expect(queue.state.retired).toHaveLength(1)
  relay.offline = false
  expect(await sendPending(queue, relay.fetch, relayBase)).toBe('deleted')
  expect(queue.state.retired).toBeUndefined()
  expect((await queue.pending())?.due).toBe(false)
  expect(relay.rooms.get(id)).toEqual({ gone: true })
})

it('deletes old rooms and keeps sharing the new one in the same pass', async () => {
  const relay = fakeRelay()
  const old = family('A')
  await sendPending(memoryQueue(old, 100), relay.fetch, relayBase)
  const state = family('A')
  state.retired = [{ id: old.share!.id, token: old.share!.token }]
  const queue = memoryQueue(state, 300)
  expect(await sendPending(queue, relay.fetch, relayBase)).toBe('sent')
  expect(relay.rooms.get(old.share!.id)).toEqual({ gone: true })
  expect((await readRoom(relay, state.share!.id, state.share!.key)).seq).toBeGreaterThan(300)
  expect((await queue.pending())?.due).toBe(false)
})

it('sends a final hospital update and then stops', async () => {
  const relay = fakeRelay()
  const state = family('A')
  state.events.push({ id: 'old', type: 'leftHospital', at: state.share!.started - 5000, detail: '' })
  const queue = memoryQueue(state, 100)
  expect(await sendPending(queue, relay.fetch, relayBase)).toBe('sent')
  expect((await readRoom(relay, state.share!.id, state.share!.key)).status).toBe('live')
  await queue.mutate((s) => {
    s.events.push({ id: 'go', type: 'arrived', at: s.share!.started + 5000, detail: '' })
  })
  expect(await sendPending(queue, relay.fetch, relayBase)).toBe('final')
  expect((await readRoom(relay, state.share!.id, state.share!.key)).status).toBe('hospital')
  expect(queue.state.share!.ended).toBeTypeOf('number')
  await queue.mutate((s) => s.contractions.push({ id: 'later', start: Date.now(), end: null, edited: false }))
  const before = relay.log.length
  expect(await sendPending(queue, relay.fetch, relayBase)).toBeUndefined()
  expect(relay.log.length).toBe(before)
})

it('resumes live sharing when the hospital event is deleted', async () => {
  const relay = fakeRelay()
  const state = family('A')
  state.events.push({ id: 'go', type: 'leftHospital', at: state.share!.started + 5000, detail: '' })
  const queue = memoryQueue(state, 100)
  expect(await sendPending(queue, relay.fetch, relayBase)).toBe('final')
  expect(queue.state.share!.ended).toBeTypeOf('number')
  await queue.mutate((s) => {
    s.events = s.events.filter((e) => e.id !== 'go')
  })
  expect(await sendPending(queue, relay.fetch, relayBase)).toBe('sent')
  expect(queue.state.share!.ended).toBeUndefined()
  const opened = await readRoom(relay, state.share!.id, state.share!.key)
  expect(opened.status).toBe('live')
  expect(opened.seq).toBeGreaterThan(100)
})

it('waits after a full room or a spent daily budget and stays queued', async () => {
  const relay = fakeRelay({ budget: 0 })
  const queue = memoryQueue(family('A'), 100)
  const busy = await sendPending(queue, relay.fetch, relayBase).catch((e) => e)
  expect(busy.message).toBe(statuses.busy)
  expect(busy.retryAfter).toBeGreaterThan(60_000)
  const tooLong = await sendPending(queue, async () => new Response(null, { status: 413 }), relayBase).catch((e) => e)
  expect(tooLong.message).toBe(statuses.tooLong)
  expect(queue.acks).toEqual([])
  expect((await queue.pending())?.due).toBe(true)
})

it('never puts sharing secrets in a CSV backup and drops old sheet settings', () => {
  const state = family('A')
  state.contractions[0].id = 'c1'
  state.retired = [createRoom()]
  const csv = exportCsv(state)
  for (const secret of [state.share!.id, state.share!.token, state.share!.key, state.retired[0].id, state.retired[0].token])
    expect(csv).not.toContain(secret)
  expect(csv).not.toMatch(/[A-Za-z0-9_-]{22,}/)
  const imported = importCsv(csv)
  expect(imported.share).toBeUndefined()
  expect(imported.retired).toBeUndefined()
  const old = csv.replace(
    '{""firstName""',
    '{""scriptUrl"":""https://script.google.com/macros/s/x/exec"",""writeKey"":""w"",""readKey"":""r"",""paused"":true,""firstName""',
  )
  expect(old).toContain('scriptUrl')
  const restored = importCsv(old)
  expect(restored.settings).toEqual(state.settings)
  expect(restored.settings).not.toHaveProperty('scriptUrl')
  expect(restored.settings).not.toHaveProperty('paused')
})

it('strips old sheet settings from saved state', () => {
  const state = initialState()
  Object.assign(state.settings, { scriptUrl: 'https://script.google.com/x', writeKey: 'w', readKey: 'r', paused: false })
  const read = unpack({ version: 1, state, revision: 5, dirty: true })
  for (const name of ['scriptUrl', 'writeKey', 'readKey', 'paused']) expect(read.settings).not.toHaveProperty(name)
  expect(read.settings).toEqual(initialState().settings)
  expect(needsSync(read)).toBe(false)
})

const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(new Date('2026-12-15T03:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('coalesces changes for at most one second between uploads and checks in every 5 min while active', async () => {
  vi.stubGlobal('window', new EventTarget())
  const relay = fakeRelay()
  const state = family('A')
  const queue = memoryQueue(state)
  const puts = () => relay.log.filter((r) => r.method === 'PUT').length
  const notes: SyncStatus[] = []
  const stop = startSync(queue, (s) => notes.push(s), { fetcher: relay.fetch, base: relayBase })
  await settle()
  expect(puts()).toBe(1)
  await queue.mutate((s) => s.contractions.push({ id: 'b', start: Date.now(), end: null, edited: false }))
  await settle()
  expect(puts()).toBe(1)
  await vi.advanceTimersByTimeAsync(999)
  expect(puts()).toBe(1)
  await vi.advanceTimersByTimeAsync(1)
  await settle()
  expect(puts()).toBe(2)
  expect(notes.at(-1)).toBe('sent')
  await vi.advanceTimersByTimeAsync(5.5 * 60_000)
  await settle()
  expect(puts()).toBe(3)
  // Nothing tapped for 12 h: check-ins stop.
  await queue.mutate((s) => {
    s.contractions = [{ id: 'c', start: Date.now() - 13 * hour, end: Date.now() - 13 * hour + 50_000, edited: false }]
    s.share!.started = Date.now() - 14 * hour
  })
  await vi.advanceTimersByTimeAsync(15_000)
  await settle()
  const quiet = puts()
  await vi.advanceTimersByTimeAsync(20 * 60_000)
  await settle()
  expect(puts()).toBe(quiet)
  stop()
})

it('retains the 15-second first retry delay when an upload fails', async () => {
  const queue = memoryQueue(family('A'))
  const fetcher = vi.fn(async () => new Response(null, { status: 503 }))
  const stop = startSync(queue, () => {}, { fetcher, base: relayBase })
  try {
    await settle()
    expect(fetcher).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(14_999)
    expect(fetcher).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await settle()
    expect(fetcher).toHaveBeenCalledTimes(2)
  } finally {
    stop()
  }
})

function viewer(relay: ReturnType<typeof fakeRelay>, id: string, key: string) {
  const states: Opened[] = []
  const status: FollowStatus[] = []
  const target = new EventTarget()
  const visibility = {
    hidden: false,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    set(hidden: boolean) {
      this.hidden = hidden
      target.dispatchEvent(new Event('visibilitychange'))
    },
  }
  const stop = followRoom(id, key, (s) => states.push(s), (s) => status.push(s), {
    base: relayBase,
    fetcher: relay.fetch,
    WebSocket: relay.WebSocket,
    document: visibility,
  })
  return { states, status, stop, visibility }
}

it('follows pushes over a socket, drops older boxes and reports a deleted room', async () => {
  const relay = fakeRelay()
  const state = family('A')
  const queue = memoryQueue(state, 1000)
  await sendPending(queue, relay.fetch, relayBase)
  const view = viewer(relay, state.share!.id, state.share!.key)
  await vi.advanceTimersByTimeAsync(0)
  await settle()
  expect(view.states.map((s) => s.seq)).toEqual([1000])
  expect(view.status).toEqual(['live'])
  await queue.mutate(() => {})
  await sendPending(queue, relay.fetch, relayBase)
  await settle()
  const newest = view.states.at(-1)!.seq
  expect(newest).toBeGreaterThan(1000)
  // Replay the first box: it must not replace the newer one.
  const first = memoryQueue(state, 500)
  const other = fakeRelay()
  await sendPending(first, other.fetch, relayBase)
  relay.push(state.share!.id, { seq: 500, box: (other.rooms.get(state.share!.id) as { box: string }).box })
  await settle()
  expect(view.states.at(-1)!.seq).toBe(newest)
  expect(view.states).toHaveLength(2)
  await relay.fetch(`${relayBase}/rooms/${state.share!.id}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer ' + state.share!.token },
  })
  await settle()
  expect(view.status.at(-1)).toBe('gone')
  expect(relay.open()).toBe(0)
})

it('falls back to GET every 30 s without a socket, every 120 s when quiet, and reports offline', async () => {
  const relay = fakeRelay()
  relay.sockets = false
  const state = family('A')
  await sendPending(memoryQueue(state, 1000), relay.fetch, relayBase)
  const view = viewer(relay, state.share!.id, state.share!.key)
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(1)
  await settle()
  expect(view.states.map((s) => s.seq)).toEqual([1000])
  expect(view.status).toEqual(['live'])
  const gets = () => relay.log.filter((r) => r.method === 'GET').length
  const before = gets()
  await vi.advanceTimersByTimeAsync(60_000)
  await settle()
  expect(gets() - before).toBe(2)
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  await settle()
  const quiet = gets()
  await vi.advanceTimersByTimeAsync(240_000)
  await settle()
  expect(gets() - quiet).toBe(2)
  relay.offline = true
  await vi.advanceTimersByTimeAsync(60_000)
  await settle()
  expect(view.status.at(-1)).toBe('offline')
  view.stop()
})

it('closes the socket while hidden and reconnects when visible', async () => {
  const relay = fakeRelay()
  const state = family('A')
  await sendPending(memoryQueue(state, 1000), relay.fetch, relayBase)
  const view = viewer(relay, state.share!.id, state.share!.key)
  await vi.advanceTimersByTimeAsync(0)
  await settle()
  expect(relay.open()).toBe(1)
  view.visibility.set(true)
  expect(relay.open()).toBe(0)
  const requests = relay.log.length
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(relay.log.length).toBe(requests)
  view.visibility.set(false)
  await vi.advanceTimersByTimeAsync(0)
  await settle()
  expect(relay.open()).toBe(1)
  view.stop()
  expect(relay.open()).toBe(0)
})

it('stops the socket after the final hospital update and checks slowly for 2 h', async () => {
  const relay = fakeRelay()
  const state = family('A')
  state.events.push({ id: 'go', type: 'leftHospital', at: Date.now(), detail: '' })
  await sendPending(memoryQueue(state, 1000), relay.fetch, relayBase)
  const view = viewer(relay, state.share!.id, state.share!.key)
  await vi.advanceTimersByTimeAsync(0)
  await settle()
  expect(view.states[0].status).toBe('hospital')
  expect(view.status).toEqual(['stopped'])
  expect(relay.open()).toBe(0)
  const gets = () => relay.log.filter((r) => r.method === 'GET').length
  await vi.advanceTimersByTimeAsync(9 * 60_000)
  expect(gets()).toBe(0)
  await vi.advanceTimersByTimeAsync(60_000)
  await settle()
  expect(gets()).toBe(1)
  view.visibility.set(true)
  await vi.advanceTimersByTimeAsync(30 * 60_000)
  expect(gets()).toBe(1)
  view.visibility.set(false)
  await vi.advanceTimersByTimeAsync(3 * hour)
  await settle()
  const total = gets()
  expect(total).toBeLessThanOrEqual(12)
  await vi.advanceTimersByTimeAsync(5 * hour)
  expect(gets()).toBe(total)
  expect(view.status).toEqual(['stopped'])
  expect(relay.log.some((r) => r.method === 'WS' && r.status === 101)).toBe(true)
  expect(relay.log.filter((r) => r.method === 'WS')).toHaveLength(1)
})

it('follows live again when the family deletes the hospital event', async () => {
  const relay = fakeRelay()
  const state = family('A')
  state.events.push({ id: 'go', type: 'leftHospital', at: state.share!.started + 5000, detail: '' })
  const queue = memoryQueue(state, 1000)
  await sendPending(queue, relay.fetch, relayBase)
  const view = viewer(relay, state.share!.id, state.share!.key)
  await vi.advanceTimersByTimeAsync(0)
  await settle()
  expect(view.status).toEqual(['stopped'])
  await queue.mutate((s) => {
    s.events = []
  })
  await sendPending(queue, relay.fetch, relayBase)
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  await settle()
  await vi.advanceTimersByTimeAsync(0)
  await settle()
  expect(view.status).toEqual(['stopped', 'live'])
  expect(view.states.at(-1)!.status).toBe('live')
  expect(relay.open()).toBe(1)
  view.stop()
})

it('backs off reconnects on a flapping link instead of resetting on each open', async () => {
  const relay = fakeRelay()
  relay.flap = 2000
  const state = family('A')
  await sendPending(memoryQueue(state, 1000), relay.fetch, relayBase)
  const view = viewer(relay, state.share!.id, state.share!.key)
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  await settle()
  // 5, 10, 20, 40 s, then every 60 s: about 13 connects in 10 min.
  expect(relay.log.filter((r) => r.method === 'WS').length).toBeLessThanOrEqual(14)
  view.stop()
})

it('resets the reconnect delay only after a socket lived 30 s or delivered a push', async () => {
  const relay = fakeRelay()
  const state = family('A')
  const queue = memoryQueue(state, 1000)
  await sendPending(queue, relay.fetch, relayBase)
  const view = viewer(relay, state.share!.id, state.share!.key)
  const connects = () => relay.log.filter((r) => r.method === 'WS').length
  const at = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms - (Date.now() - start))
    await settle()
  }
  const start = Date.now()
  await at(1_000)
  relay.drop() // opened at 0 s, greeting only: retry in 5 s, then 10 s
  await at(5_500)
  expect(connects()).toBe(1)
  await at(6_500)
  expect(connects()).toBe(2)
  await at(7_000)
  relay.drop() // short again: retry in 10 s
  await at(16_500)
  expect(connects()).toBe(2)
  await at(17_500)
  expect(connects()).toBe(3)
  await queue.mutate(() => {})
  await sendPending(queue, relay.fetch, relayBase) // a push on the open socket
  await at(19_000)
  relay.drop() // delivered a push: back to 5 s
  await at(24_500)
  expect(connects()).toBe(4)
  await at(60_000)
  relay.drop() // lived 35 s: 5 s again
  await at(65_500)
  expect(connects()).toBe(5)
  view.stop()
})

it('probes the socket when the page becomes visible and replaces a dead one within 10 s', async () => {
  const relay = fakeRelay()
  const state = family('A')
  await sendPending(memoryQueue(state, 1000), relay.fetch, relayBase)
  const view = viewer(relay, state.share!.id, state.share!.key)
  await vi.advanceTimersByTimeAsync(0)
  await settle()
  const connects = () => relay.log.filter((r) => r.method === 'WS').length
  expect(connects()).toBe(1)
  // A live socket answers the probe and stays.
  view.visibility.set(false)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(connects()).toBe(1)
  expect(relay.open()).toBe(1)
  // The link died without a close, for example while the phone slept.
  relay.mute = true
  view.visibility.set(false)
  await vi.advanceTimersByTimeAsync(9_000)
  expect(relay.log.filter((r) => r.method === 'GET')).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(1_000)
  relay.mute = false
  await vi.advanceTimersByTimeAsync(5_100)
  expect(connects()).toBe(2)
  view.stop()
})

/** Runs a family that checks in every 5 min for 24 h and returns the viewers' GETs and connect attempts. */
async function day(relay: ReturnType<typeof fakeRelay>, viewers: number) {
  const state = family('A')
  const queue = memoryQueue(state)
  await sendPending(queue, relay.fetch, relayBase)
  const views = Array.from({ length: viewers }, () => viewer(relay, state.share!.id, state.share!.key))
  for (let minute = 1; minute <= 24 * 60; minute++) {
    if (minute % 5 === 0) {
      await queue.mutate(() => {})
      await sendPending(queue, relay.fetch, relayBase)
    }
    await vi.advanceTimersByTimeAsync(60_000)
    await settle()
  }
  for (const view of views) {
    // Each viewer still saw nearly every one of the 289 updates.
    expect(view.states.length).toBeGreaterThan(280)
    view.stop()
  }
  return relay.log.filter((r) => r.method === 'GET' || r.method === 'WS').length
}

it('keeps one viewer on a flapping network under 3,000 requests a day', async () => {
  const relay = fakeRelay()
  relay.flap = 5_000
  expect(await day(relay, 1)).toBeLessThan(3_000)
}, 60_000)

it('keeps three viewers with WebSocket blocked under the 15,000 read cap', async () => {
  const relay = fakeRelay()
  relay.sockets = false
  expect(await day(relay, 3)).toBeLessThan(15_000)
}, 60_000)
