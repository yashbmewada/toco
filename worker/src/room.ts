// One Durable Object per room. RoomCore holds every rule and talks to storage,
// time and sockets through small interfaces so it runs under plain Node tests.

export const DAY_MS = 86_400_000
export const RETENTION_MS = 7 * DAY_MS
export const MAX_BODY_BYTES = 64 * 1024
/** GETs, WebSocket connects and PUT or DELETE attempts without the right token, per UTC day. */
export const READ_BUDGET = 15_000
/** PUTs and DELETEs with the right token, per UTC day. Viewers cannot spend these. */
export const WRITE_BUDGET = 5_000
/** Unsaved requests that force a save of the counts. */
export const BUDGET_SAVE_EVERY = 20

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/
const BOX_RE = /^[A-Za-z0-9_-]+$/

/** The only record a room keeps. A tombstone has `deletedAt` and no `box`. */
export interface RoomState {
  seq: number
  box?: string
  tokenHash: string
  lastPut: number
  deletedAt?: number
  /** Today's counts, saved in the same row write as the state. */
  budget?: Budget
}

export interface Budget {
  day: number
  reads: number
  writes: number
}

export type Charge = 'read' | 'write'

export interface BudgetLimits {
  reads: number
  writes: number
}

const LIMITS: BudgetLimits = { reads: READ_BUDGET, writes: WRITE_BUDGET }

export interface RoomStorage {
  get<T>(key: string): Promise<T | undefined>
  put<T>(key: string, value: T): Promise<void>
  deleteAll(): Promise<void>
  getAlarm(): Promise<number | null>
  setAlarm(at: number): Promise<void>
}

export interface RoomSocket {
  send(message: string): void
  close(code?: number, reason?: string): void
}

export interface RoomDeps {
  storage: RoomStorage
  now: () => number
  sockets: () => RoomSocket[]
  /** Daily caps. Defaults to READ_BUDGET and WRITE_BUDGET. */
  limits?: BudgetLimits
}

const STATE_KEY = 'state'
const BUDGET_KEY = 'budget'
const GONE = JSON.stringify({ gone: true })
const gone = () => json(410, { gone: true })

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

function empty(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
}

const budgetExceeded = () => json(429, { budget: true })

/** What a request costs and how to answer it once it is paid for. */
interface Plan {
  kind: Charge
  answer: () => Response | Promise<Response>
}

/** A request that did not prove the token costs a read. */
const refuse = (res: Response): Plan => ({ kind: 'read', answer: () => res })

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function constantTimeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) | 0) ^ (b.charCodeAt(i) | 0)
  return diff === 0
}

function bearer(req: Request): string | null {
  const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') ?? '')
  return m && TOKEN_RE.test(m[1]) ? m[1] : null
}

/** Reads at most `limit` bytes; returns null when the body is larger. */
async function readCapped(req: Request, limit: number): Promise<string | null> {
  const declared = Number(req.headers.get('Content-Length'))
  if (Number.isFinite(declared) && declared > limit) return null
  if (!req.body) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    all.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder().decode(all)
}

/** Today's request counts for one room. */
export class DailyBudget {
  private counts: Budget | undefined // undefined = not loaded yet
  private unsaved = 0

  constructor(
    private storage: RoomStorage,
    private now: () => number,
    private limits: BudgetLimits,
    /** The copy saved in the state row. */
    private inState: () => Promise<Budget | undefined>,
  ) {}

  /** Counts one request. False means today's cap for its kind is spent. */
  async spend(kind: Charge): Promise<boolean> {
    const day = Math.floor(this.now() / DAY_MS)
    this.counts ??= await this.restore(day)
    if (this.counts.day !== day) this.counts = { day, reads: 0, writes: 0 }
    const field = kind === 'read' ? 'reads' : 'writes'
    if (this.counts[field] >= this.limits[field]) return false
    this.counts[field]++
    this.unsaved++
    // A write is saved with the state it changes, so a PUT stays one row write.
    if (kind === 'read' && this.unsaved >= BUDGET_SAVE_EVERY) await this.save()
    return true
  }

  /**
   * Saves the counts. With `state`, writes that row carrying the counts.
   * Without, writes the budget row, and only when some counts are unsaved.
   */
  async save(state?: RoomState): Promise<void> {
    if (!state && (!this.counts || this.unsaved === 0)) return
    this.unsaved = 0
    if (!state) return this.storage.put(BUDGET_KEY, { ...this.counts })
    if (this.counts) state.budget = { ...this.counts }
    await this.storage.put(STATE_KEY, state)
  }

  /** Both rows hold a full copy of the counts. Today's copy with more requests is the later one. */
  private async restore(day: number): Promise<Budget> {
    let latest: Budget = { day, reads: 0, writes: 0 }
    for (const copy of [await this.storage.get<Budget>(BUDGET_KEY), await this.inState()]) {
      if (copy?.day === day && copy.reads + copy.writes > latest.reads + latest.writes) {
        latest = { day, reads: copy.reads, writes: copy.writes }
      }
    }
    return latest
  }
}

export class RoomCore {
  private state: RoomState | null | undefined // undefined = not loaded yet
  private alarmSet: boolean | undefined // undefined = not read yet
  private budget: DailyBudget

  constructor(private deps: RoomDeps) {
    this.budget = this.freshBudget()
  }

  private freshBudget(): DailyBudget {
    const { storage, now, limits = LIMITS } = this.deps
    return new DailyBudget(storage, now, limits, async () => (await this.load())?.budget)
  }

  private async load(): Promise<RoomState | null> {
    if (this.state === undefined) this.state = (await this.deps.storage.get<RoomState>(STATE_KEY)) ?? null
    return this.state
  }

  /** Writes the state with today's counts in one row. */
  private async save(next: RoomState): Promise<void> {
    this.state = next
    await this.budget.save(next)
  }

  /** Saves counts not yet written. Called when a socket closes, before the object may be evicted. */
  async saveBudget(): Promise<void> {
    await this.budget.save()
  }

  /** Counts one request against today's read or write cap. False means refuse with 429. */
  charge(kind: Charge = 'read'): Promise<boolean> {
    return this.budget.spend(kind)
  }

  /** Handles GET, PUT and DELETE on /rooms/:id. Each request is charged once, as a read or an owner's write. */
  async handle(req: Request): Promise<Response> {
    const plan = await this.plan(req)
    if (!plan) return empty(405)
    return (await this.charge(plan.kind)) ? plan.answer() : budgetExceeded()
  }

  private async plan(req: Request): Promise<Plan | null> {
    switch (req.method) {
      case 'GET':
        return { kind: 'read', answer: () => this.get() }
      case 'PUT':
        return this.put(req)
      case 'DELETE':
        return this.delete(req)
      default:
        return null
    }
  }

  /**
   * Refuses a token that does not match the room's as a read, and a tombstone as a write.
   * Null means the owner may change the room. An empty room is claimed by the first PUT,
   * so that PUT is the owner's.
   */
  private authorize(s: RoomState | null, hash: string): Plan | null {
    if (s && !constantTimeEqual(hash, s.tokenHash)) {
      return refuse(s.deletedAt !== undefined ? gone() : json(403, { error: 'token' }))
    }
    if (s?.deletedAt !== undefined) return { kind: 'write', answer: gone }
    return null
  }

  private async get(): Promise<Response> {
    const s = await this.load()
    if (s?.deletedAt !== undefined) return gone()
    if (!s?.box) return json(404, { error: 'empty' })
    return json(200, { seq: s.seq, box: s.box })
  }

  private async put(req: Request): Promise<Plan> {
    const token = bearer(req)
    if (!token) return refuse(json(400, { error: 'token' }))
    const text = await readCapped(req, MAX_BODY_BYTES)
    if (text === null) return refuse(json(413, { error: 'too large' }))
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return refuse(json(400, { error: 'json' }))
    }
    const { seq, box } = (body ?? {}) as { seq?: unknown; box?: unknown }
    if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq <= 0) return refuse(json(400, { error: 'seq' }))
    if (typeof box !== 'string' || !BOX_RE.test(box)) return refuse(json(400, { error: 'box' }))

    // Hash before reading state so nothing between the read and the save awaits
    // anything but storage, which the object's input gate serialises.
    const hash = await sha256Hex(token)
    const s = await this.load()
    return this.authorize(s, hash) ?? { kind: 'write', answer: () => this.write(s, hash, seq, box) }
  }

  private async write(s: RoomState | null, hash: string, seq: number, box: string): Promise<Response> {
    if (s && seq <= s.seq) return json(409, { seq: s.seq })
    const now = this.deps.now()
    await this.save({ seq, box, tokenHash: hash, lastPut: now })
    // The alarm is set once and re-armed from lastPut when it fires, so a PUT
    // normally costs a single row write.
    this.alarmSet ??= (await this.deps.storage.getAlarm()) !== null
    if (!this.alarmSet) await this.setAlarm(now + RETENTION_MS)
    this.broadcast(JSON.stringify({ seq, box }))
    return json(200, { ok: true, seq })
  }

  private async delete(req: Request): Promise<Plan> {
    const token = bearer(req)
    if (!token) return refuse(json(400, { error: 'token' }))
    const hash = await sha256Hex(token)
    const s = await this.load()
    if (!s) return refuse(json(404, { error: 'empty' }))
    return this.authorize(s, hash) ?? { kind: 'write', answer: () => this.tombstone(s) }
  }

  private async tombstone(s: RoomState): Promise<Response> {
    const now = this.deps.now()
    await this.save({ seq: s.seq, tokenHash: s.tokenHash, lastPut: s.lastPut, deletedAt: now })
    await this.setAlarm(now + RETENTION_MS)
    this.closeAll()
    return empty(204)
  }

  private async setAlarm(at: number): Promise<void> {
    await this.deps.storage.setAlarm(at)
    this.alarmSet = true
  }

  /** Tells every open socket the room is gone and closes it. */
  private closeAll(): void {
    for (const ws of this.deps.sockets()) {
      try {
        ws.send(GONE)
        ws.close(1000, 'gone')
      } catch {
        // socket already closing
      }
    }
  }

  /** Sends the current state to a socket that just connected. */
  async greet(ws: RoomSocket): Promise<void> {
    const s = await this.load()
    if (s?.deletedAt !== undefined) {
      ws.send(GONE)
      ws.close(1000, 'gone')
    } else if (s?.box) {
      ws.send(JSON.stringify({ seq: s.seq, box: s.box }))
    }
  }

  async alarm(): Promise<void> {
    // A fired alarm is no longer set.
    this.alarmSet = false
    const s = await this.load()
    if (!s) return
    const expires = (s.deletedAt ?? s.lastPut) + RETENTION_MS
    if (this.deps.now() >= expires) {
      this.closeAll()
      await this.deps.storage.deleteAll()
      this.state = null
      this.budget = this.freshBudget()
    } else {
      await this.setAlarm(expires)
    }
  }

  private broadcast(message: string): void {
    for (const ws of this.deps.sockets()) {
      try {
        ws.send(message)
      } catch {
        // socket already closing
      }
    }
  }
}

/** The Durable Object. Only runs inside the Workers runtime. */
export class Room implements DurableObject {
  private core: RoomCore

  constructor(private ctx: DurableObjectState, _env: unknown) {
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    const storage = ctx.storage
    this.core = new RoomCore({
      storage: {
        get: (key) => storage.get(key),
        put: (key, value) => storage.put(key, value),
        deleteAll: () => storage.deleteAll(),
        getAlarm: () => storage.getAlarm(),
        setAlarm: (at) => storage.setAlarm(at),
      },
      now: () => Date.now(),
      sockets: () => ctx.getWebSockets(),
    })
  }

  /** The Worker has already checked the path, method and upgrade header. */
  async fetch(req: Request): Promise<Response> {
    if (!new URL(req.url).pathname.endsWith('/live')) return this.core.handle(req)
    if (!(await this.core.charge('read'))) return budgetExceeded()
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    await this.core.greet(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  async alarm(): Promise<void> {
    await this.core.alarm()
  }

  async webSocketMessage(): Promise<void> {
    // Viewers only send "ping", which the auto-response answers without waking us.
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason)
    } catch {
      // already closed
    }
    // The object may be evicted once its last socket closes.
    await this.core.saveBudget()
  }
}
