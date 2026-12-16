import { encode, snapshot } from '../codec'
import { isHospitalEvent, type AppState, type Share } from '../model'
import { minute, relayUrl, request } from './relay'
import { seal } from './room'

export { relayUrl }


/** The newest saved state. `due` is true while sharing needs network. `sent` is true when the relay already has `revision`. */
export interface Pending {
  state: AppState
  revision: number
  due: boolean
  sent?: boolean
}

export interface Outbox {
  /** Undefined only before anything was saved. */
  pending(): Promise<Pending | undefined>
  ack(revision: number): Promise<void>
  mutate(change: (state: AppState) => void): Promise<AppState>
}

export const statuses = {
  sent: 'Sharing is up to date.',
  final: 'Final update sent. Sharing has ended.',
  deleted: 'Sharing stopped. The old link no longer updates.',
  deleting: 'Turning off the old link. Toco will keep trying.',
  offline: 'Changes are saved on this phone. Sending when back online.',
  lost: 'Sharing has stopped. Start sharing again to send a new link.',
  elsewhere:
    'Another copy of Toco is sharing this log. Changes here are saved but not sent.',
  tooLong:
    'This log is too long to share live. Changes are saved on this phone.',
  busy: 'Sharing has reached its limit for today. Changes are saved on this phone.',
} as const
export type SyncStatus = keyof typeof statuses

export class SyncProblem extends Error {
  constructor(
    readonly status: SyncStatus,
    /** Milliseconds to wait before the next attempt. */
    readonly retryAfter?: number,
  ) {
    super(statuses[status])
  }
}

/** True once a hospital, arrival or birth event is logged at or after sharing started. */
export function wentToHospital(state: AppState): boolean {
  const share = state.share
  return Boolean(
    share &&
      state.events.some((e) => isHospitalEvent(e) && e.at >= share.started),
  )
}

// Batch rapid edits without delaying ordinary start and stop taps.
const minGap = 1_000
const retryBase = 15_000
/** A DELETE answered 404 is retried after this long, in case an unconfirmed PUT lands late. */
const deleteRetry = minute
/** DELETEs after the first 404 before the room counts as never created. */
const deleteRetries = 3
/** A 403 or 410 on PUT counts only when a second attempt this long after the first gets one too. */
const refusalWait = minute

/** A retired room with the bookkeeping for DELETEs answered 404. */
type Retired = NonNullable<AppState['retired']>[number] & {
  misses?: number
  retryAt?: number
}
/** A share with the time the relay first refused it with 403 or 410. */
type Shared = Share & { refusedAt?: number }

function untilNextUtcDay(now: number) {
  const day = 24 * 60 * minute
  return day - (now % day) + minute
}


async function sealState(
  share: Share,
  state: AppState,
  revision: number,
  status: 'live' | 'hospital',
  now: number,
) {
  const d = await encode(snapshot(state, { now: () => revision }))
  return seal(share, { v: 1, seq: revision, sent: now, status, d })
}

async function due(queue: Outbox) {
  const item = await queue.pending()
  return item?.due ? item : undefined
}

/**
 * The outbox's newest state when it needs network. When sharing ended at the hospital but no
 * hospital event after sharing started remains, clears `share.ended` first so live sends resume.
 */
async function nextPending(queue: Outbox) {
  const item = await queue.pending()
  if (!item?.state.share?.ended || wentToHospital(item.state))
    return item?.due ? item : undefined
  await queue.mutate((s) => {
    if (s.share?.ended && !wentToHospital(s)) delete s.share.ended
  })
  return due(queue)
}

/**
 * Deletes retired rooms, then uploads the newest state with seq = revision.
 * Returns a status after any network work, or undefined when nothing was due.
 * Throws SyncProblem with a status the phone can show.
 */
export async function sendPending(
  queue: Outbox,
  fetcher: typeof fetch = fetch,
  base: string = relayUrl,
  now: () => number = Date.now,
): Promise<SyncStatus | undefined> {
  if (!base) return
  const item = await nextPending(queue)
  if (item) return send(queue, item, fetcher, base, now)
}

/** sendPending for an item nextPending returned. */
async function send(
  queue: Outbox,
  first: Pending,
  fetcher: typeof fetch,
  base: string,
  now: () => number,
): Promise<SyncStatus | undefined> {
  let item: Pending | undefined = first
  let status: SyncStatus | undefined
  let deleting = false
  /** Reports `result`, unless a retired room still waits for its DELETE. */
  const done = (result: SyncStatus | undefined) => {
    if (deleting) throw new SyncProblem('deleting')
    return result
  }
  const retired: Retired[] = item.state.retired ?? []
  if (retired.length) {
    const deleted: string[] = []
    const missed = new Map<string, number>()
    await Promise.allSettled(
      retired.map(async (room) => {
        if (room.retryAt && room.retryAt > now()) return
        const response = await request(fetcher, base + '/rooms/' + room.id, {
          method: 'DELETE',
          headers: { Authorization: 'Bearer ' + room.token },
        })
        // Any retired room may have had a PUT whose reply was lost, and that PUT can still
        // land after a 404. Ask again a few times before calling the room empty.
        const misses = (room.misses ?? 0) + 1
        if (response.status === 404 && misses <= deleteRetries)
          missed.set(room.id, misses)
        else if ([204, 403, 404, 410].includes(response.status))
          deleted.push(room.id)
        // Anything else is retried on the next attempt.
      }),
    )
    deleting = deleted.length < retired.length
    if (deleted.length || missed.size) {
      await queue.mutate((state) => {
        state.retired = state.retired?.filter((r) => !deleted.includes(r.id))
        for (const room of (state.retired ?? []) as Retired[]) {
          const misses = missed.get(room.id)
          if (misses === undefined) continue
          room.misses = misses
          room.retryAt = now() + deleteRetry
        }
        if (!state.retired?.length) delete state.retired
      })
      if (deleted.length) status = 'deleted'
      item = await due(queue)
    }
  }

  let share: Shared | undefined = item?.state.share
  if (!item || item.sent || !share || share.ended) {
    if (item && !item.sent && !item.state.retired?.length)
      await queue.ack(item.revision)
    return done(status)
  }

  let retried = false
  for (;;) {
    const { state, revision }: Pending = item
    const final = wentToHospital(state)
    const box = await sealState(
      share,
      state,
      revision,
      final ? 'hospital' : 'live',
      now(),
    )
    let response: Response
    try {
      response = await request(fetcher, base + '/rooms/' + share.id, {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + share.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ seq: revision, box }),
      })
    } catch {
      throw new SyncProblem('offline')
    }
    const body = await response.json().catch(() => ({}))
    // A 409 naming our own seq means an earlier reply was lost after the relay stored it.
    const stored =
      (response.status === 200 && body.ok === true) ||
      (response.status === 409 && body.seq === revision)
    if (stored) {
      await queue.ack(revision)
      const id = share.id
      if (final || share.refusedAt)
        await queue.mutate((s) => {
          const current: Shared | undefined = s.share
          if (current?.id !== id) return
          delete current.refusedAt
          if (final && !current.ended) current.ended = now()
        })
      return done(final ? 'final' : 'sent')
    }
    switch (response.status) {
      case 403:
      case 410: {
        // One refusal can be a passing fault, such as a misconfigured deploy. Only a second
        // one at least a minute later drops the share secrets.
        const id = share.id
        const refused = share.refusedAt
        const lost = refused !== undefined && now() - refused >= refusalWait
        if (lost || refused === undefined)
          await queue.mutate((s) => {
            const current: Shared | undefined = s.share
            if (current?.id !== id) return
            if (lost) delete s.share
            else current.refusedAt = now()
          })
        if (lost) throw new SyncProblem('lost')
        throw new SyncProblem(
          'offline',
          refused === undefined ? refusalWait : refused + refusalWait - now(),
        )
      }
      case 409: {
        // Another tab of this phone may have sent a newer revision. Re-read once before holding.
        const fresh = retried ? undefined : await due(queue)
        const current: Shared | undefined = fresh?.state.share
        if (fresh && current?.id === share.id && !current.ended) {
          if (fresh.sent) return 'sent'
          if (fresh.revision === body.seq) {
            await queue.ack(fresh.revision)
            return 'sent'
          }
          if (fresh.revision > body.seq) {
            retried = true
            item = fresh
            share = current
            continue
          }
        }
        throw new SyncProblem('elsewhere', 5 * minute)
      }
      case 413:
        throw new SyncProblem('tooLong', 10 * minute)
      case 429:
        throw new SyncProblem('busy', untilNextUtcDay(now()))
      default:
        throw new SyncProblem('offline')
    }
  }
}

function lastActivity(state: AppState) {
  let latest = state.share?.started ?? 0
  for (const c of state.contractions)
    latest = Math.max(latest, c.start, c.end ?? 0)
  for (const e of state.events) latest = Math.max(latest, e.at)
  return latest
}

export interface SyncOptions {
  fetcher?: typeof fetch
  base?: string
  now?: () => number
}

/**
 * Sends changes at most once per second, and a check-in every 5 min while Toco is visible,
 * sharing is live and something was tapped in the last 12 h. Does nothing without a relay URL.
 * Returns a function that stops syncing.
 */
export function startSync(
  queue: Outbox,
  notify: (status: SyncStatus) => void,
  options: SyncOptions = {},
): () => void {
  const fetcher = options.fetcher ?? ((...args) => fetch(...args))
  const base = options.base ?? relayUrl
  const now = options.now ?? Date.now
  if (!base) return () => {}
  let busy = false,
    stopped = false,
    again = false,
    failures = 0,
    lastSend = -Infinity,
    lastOk = now(),
    hold = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const visible = () => typeof document === 'undefined' || !document.hidden
  const later = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(flush, ms)
  }

  async function flush() {
    if (stopped) return
    if (busy) {
      again = true
      return
    }
    busy = true
    try {
      do {
        again = false
        const item = await nextPending(queue)
        if (!item) break
        if (globalThis.navigator?.onLine === false)
          throw new SyncProblem('offline')
        const wait = Math.max(lastSend + minGap, hold) - now()
        if (wait > 0) {
          later(wait)
          break
        }
        lastSend = now()
        const status = await send(queue, item, fetcher, base, now)
        failures = 0
        lastOk = now()
        if (status) notify(status)
      } while (again && !stopped)
    } catch (error) {
      if (stopped) return
      failures++
      notify(error instanceof SyncProblem ? error.status : 'offline')
      if (error instanceof SyncProblem && error.retryAfter)
        hold = now() + error.retryAfter
      const backoff = Math.min(retryBase * 2 ** (failures - 1), 5 * minute)
      later(Math.max(hold - now(), backoff))
    } finally {
      busy = false
    }
  }

  async function checkIn() {
    if (stopped || !visible() || now() - lastOk < 5 * minute) return
    const state = (await queue.pending())?.state
    if (!state?.share || state.share.ended) return
    if (now() - lastActivity(state) > 12 * 60 * minute) return
    lastOk = now()
    // The change event this mutate fires runs flush.
    await queue.mutate(() => {})
  }

  const onVisible = () => {
    if (!visible()) return
    void flush()
    void checkIn()
  }
  const ticker = setInterval(() => void checkIn(), 30_000)
  const hasWindow = typeof window !== 'undefined'
  if (hasWindow) {
    window.addEventListener('online', flush)
    window.addEventListener('toco-change', flush)
  }
  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', onVisible)
  void flush()
  return () => {
    stopped = true
    clearTimeout(timer)
    clearInterval(ticker)
    if (hasWindow) {
      window.removeEventListener('online', flush)
      window.removeEventListener('toco-change', flush)
    }
    if (typeof document !== 'undefined')
      document.removeEventListener('visibilitychange', onVisible)
  }
}
