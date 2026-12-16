import { createStore as openDatabase, get, update } from 'idb-keyval'
import type { Outbox } from './sync'
import {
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
interface Saved {
  version: 1
  state: AppState
  revision?: number
  dirty?: boolean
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

function unpack(saved: Saved): AppState {
  if (saved.version !== 1)
    throw new Error('This history needs a newer version of Toco.')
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
          dirty: Boolean(result.settings.scriptUrl),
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
    window.dispatchEvent(new Event('toco-change'))
    return result
  }
  return {
    mutate,
    async pending() {
      const saved = await get<Saved>(key, database)
      if (saved?.dirty && saved.revision)
        return { state: unpack(saved), revision: saved.revision }
    },
    async ack(revision) {
      await update<Saved>(
        key,
        (saved) => {
          if (!saved) throw Error('Missing log')
          if (saved.revision === revision) saved.dirty = false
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
