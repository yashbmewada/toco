import { createStore as openDatabase, get, update } from 'idb-keyval'
import type { Outbox } from './share/send'
import {
  cleanSettings,
  systemClock,
  type Clock,
  initialState,
  type AppState,
  type Contraction,
} from './model'

export interface TocoStore extends Outbox {
  read(): Promise<AppState>
  mutate(change: (state: AppState) => void): Promise<AppState>
  requestPersistence(): Promise<AppState>
}

const key = 'toco-state'
const mirrorKey = 'toco-open'
export interface Saved {
  version: 1
  state: AppState
  revision?: number
  /** True while the relay is behind this revision or retired rooms wait for a delete. */
  dirty?: boolean
  /** The newest revision the relay confirmed. */
  sent?: number
}

/** Sharing is on and has not ended at the hospital, or retired rooms wait for a delete. */
export function needsSync(state: AppState) {
  return Boolean((state.share && !state.share.ended) || state.retired?.length)
}

/** Moves the live room to the delete queue. Sync sends the DELETE. */
export function retireShare(state: AppState) {
  if (!state.share) return
  const { id, token } = state.share
  state.retired = [...(state.retired ?? []), { id, token }]
  delete state.share
}

function restore(): AppState {
  const state = initialState()
  try {
    const item: Contraction | null = JSON.parse(
      localStorage.getItem(mirrorKey) ?? 'null',
    )
    if (
      item &&
      typeof item.id === 'string' &&
      item.id &&
      Number.isSafeInteger(item.start) &&
      item.start >= 0 &&
      item.end === null &&
      typeof item.edited === 'boolean' &&
      (item.rating === undefined ||
        ['mild', 'strong', 'very strong'].includes(item.rating)) &&
      (item.confirmedLong === undefined ||
        typeof item.confirmedLong === 'boolean')
    ) {
      state.contractions.push(item)
    }
  } catch {
    /* The optional mirror may be unavailable or corrupt. */
  }
  return state
}

export function unpack(saved: Saved): AppState {
  if (saved.version !== 1)
    throw new Error('This history needs a newer version of Toco.')
  // Logs saved before family sharing kept settings for the retired sharing method. Drop them.
  saved.state.settings = cleanSettings(saved.state.settings)
  return saved.state
}

export function createStore(clock: Clock = systemClock): TocoStore {
  const database = openDatabase('toco-labor', 'records')
  const mutate: TocoStore['mutate'] = async (change) => {
    let result!: AppState
    await update<Saved>(
      key,
      (saved) => {
        result = saved ? unpack(saved) : restore()
        change(result)
        // Coalesce the outbox into the newest complete state in this same transaction.
        const revision = Math.max(clock.now(), (saved?.revision ?? 0) + 1)
        return {
          version: 1,
          state: result,
          revision,
          dirty: needsSync(result),
          sent: saved?.sent,
        }
      },
      database,
    )
    try {
      const open = result.contractions.find((item) => item.end === null)
      if (open) localStorage.setItem(mirrorKey, JSON.stringify(open))
      else localStorage.removeItem(mirrorKey)
    } catch {
      /* IndexedDB committed even if localStorage is disabled. */
    }
    window.dispatchEvent(new CustomEvent('toco-change', { detail: result }))
    return result
  }
  return {
    mutate,
    async pending() {
      const saved = await get<Saved>(key, database)
      if (!saved) return
      const revision = saved.revision ?? 0
      return {
        state: unpack(saved),
        revision,
        due: Boolean(saved.dirty && revision),
        sent: saved.sent === revision,
      }
    },
    async ack(revision) {
      await update<Saved>(
        key,
        (saved) => {
          if (!saved) throw Error('Missing log')
          if (saved.revision === revision) {
            saved.sent = revision
            saved.dirty = Boolean(saved.state.retired?.length)
          }
          return saved
        },
        database,
      )
    },
    async read() {
      const saved = await get<Saved>(key, database)
      return saved ? unpack(saved) : mutate(() => {})
    },
    async requestPersistence() {
      let status: AppState['persistence'] = 'unavailable'
      try {
        if (navigator.storage?.persist)
          status = (await navigator.storage.persist()) ? 'granted' : 'denied'
      } catch {
        /* The browser can disable persistence in a private context. */
      }
      return mutate((state) => {
        state.persistence = status
      })
    },
  }
}
