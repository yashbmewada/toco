// In-memory relay that runs the real room rules from worker/src/room.ts. Only the
// routing, the sockets and the network controls are fake.
import type { SocketLike } from '../src/share/follow'
import { READ_BUDGET, RoomCore, WRITE_BUDGET, type RoomSocket, type RoomState } from '../worker/src/room'
import { FakeStorage } from '../worker/test/fakes'

type Room =
  | { hash: string; seq: number; box: string; gone?: false }
  | { gone: true }

export const relayBase = 'https://relay.test'

const ROOM_PATH_RE = /^\/rooms\/([A-Za-z0-9_-]{22})$/
const LIVE_URL_RE = /^wss:\/\/relay\.test\/rooms\/([A-Za-z0-9_-]{22})\/live$/

/** `budget` sets both daily caps. Defaults follow the relay: 15,000 reads and 5,000 writes. */
export function fakeRelay(options: { budget?: number; reads?: number; writes?: number } = {}) {
  const limits = {
    reads: options.budget ?? options.reads ?? READ_BUDGET,
    writes: options.budget ?? options.writes ?? WRITE_BUDGET,
  }
  const stores = new Map<string, FakeStorage>()
  const cores = new Map<string, RoomCore>()
  const sockets = new Map<string, Set<FakeSocket>>()
  /** Every request, WebSocket connects included as method 'WS' (status 101, or 0 when refused). */
  const log: { method: string; id: string; status: number }[] = []

  function storage(id: string) {
    if (!stores.has(id)) stores.set(id, new FakeStorage())
    return stores.get(id)!
  }

  function core(id: string) {
    if (!cores.has(id)) restart(id)
    return cores.get(id)!
  }

  /** A fresh object on the same storage, as after an eviction. */
  function restart(id: string) {
    cores.set(id, new RoomCore({
      storage: storage(id),
      now: () => Date.now(),
      sockets: () => [...(sockets.get(id) ?? [])].map((socket) => socket.server),
      limits,
    }))
  }

  const stored = (id: string) => stores.get(id)?.data.get('state') as RoomState | undefined

  /** Each room's stored record in a short form: a tombstone reads as { gone: true }. */
  const rooms = {
    get size() {
      return [...stores.keys()].filter(stored).length
    },
    get(id: string): Room | undefined {
      const s = stored(id)
      if (!s) return undefined
      return s.deletedAt !== undefined ? { gone: true } : { hash: s.tokenHash, seq: s.seq, box: s.box! }
    },
    /** Overwrites a room's record and restarts its object so it reads the change. */
    set(id: string, room: Room) {
      const s = stored(id)
      const now = Date.now()
      const next: RoomState = room.gone
        ? { seq: s?.seq ?? 0, tokenHash: s?.tokenHash ?? '', lastPut: s?.lastPut ?? now, deletedAt: now, budget: s?.budget }
        : { seq: room.seq, box: room.box, tokenHash: room.hash, lastPut: now, budget: s?.budget }
      storage(id).data.set('state', next)
      restart(id)
      return rooms
    },
  }

  const relay = {
    rooms,
    log,
    /** While true every request fails as if the network were down. */
    offline: false,
    /** While false WebSocket connections fail. */
    sockets: true,
    /** When set, each socket drops this many ms after it opens. */
    flap: undefined as number | undefined,
    /** While true open sockets go silent: no pongs, no pushes, no close. */
    mute: false,
    fetch,
    WebSocket: undefined as unknown as new (url: string) => FakeSocket,
    open: () => [...sockets.values()].reduce((n, set) => n + set.size, 0),
    /** Drops every open socket, as a network change would. */
    drop() {
      for (const set of sockets.values()) for (const socket of [...set]) socket.end()
    },
    /** Sends any text to every socket of a room, to test what viewers do with it. */
    push(id: string, message: unknown) {
      for (const socket of sockets.get(id) ?? [])
        socket.deliver(JSON.stringify(message))
    },
  }

  async function fetch(input: RequestInfo | URL, init: RequestInit = {}) {
    if (relay.offline) throw new TypeError('Failed to fetch')
    const url = new URL(String(input))
    if (url.origin !== relayBase) throw new TypeError('Unknown host')
    const id = ROOM_PATH_RE.exec(url.pathname)?.[1]
    const response = id
      ? await core(id).handle(new Request(url, init))
      : new Response(null, { status: 400 })
    log.push({ method: init.method ?? 'GET', id: url.pathname.split('/')[2], status: response.status })
    return response
  }

  class FakeSocket implements SocketLike {
    onopen: SocketLike['onopen'] = null
    onmessage: SocketLike['onmessage'] = null
    onclose: SocketLike['onclose'] = null
    onerror: SocketLike['onerror'] = null
    closed = false
    readonly id: string
    /** The relay's end of the socket. */
    readonly server: RoomSocket = {
      send: (message) => this.deliver(message),
      close: () => this.end(),
    }
    constructor(url: string) {
      this.id = LIVE_URL_RE.exec(url)?.[1] ?? ''
      setTimeout(() => void this.connect(), 0)
    }
    private async connect() {
      if (this.closed) return
      if (!relay.sockets || relay.offline || !this.id || !(await core(this.id).charge('read'))) {
        log.push({ method: 'WS', id: this.id, status: 0 })
        this.onerror?.(new Event('error'))
        this.end()
        return
      }
      if (this.closed) return
      log.push({ method: 'WS', id: this.id, status: 101 })
      if (!sockets.has(this.id)) sockets.set(this.id, new Set())
      sockets.get(this.id)!.add(this)
      this.onopen?.(new Event('open'))
      await core(this.id).greet(this.server)
      if (relay.flap !== undefined) setTimeout(() => this.end(), relay.flap)
    }
    deliver(data: string) {
      if (!this.closed && !relay.mute) this.onmessage?.({ data } as MessageEvent)
    }
    send(text: string) {
      if (text === 'ping') this.deliver('pong')
    }
    end() {
      if (this.closed) return
      this.closed = true
      sockets.get(this.id)?.delete(this)
      this.onclose?.({} as CloseEvent)
    }
    close() {
      this.end()
    }
  }
  relay.WebSocket = FakeSocket
  return relay
}
