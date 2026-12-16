import { snapshot, validate } from './codec'
import type { AppState } from './model'
export interface Outbox {
  pending(): Promise<{ state: AppState; revision: number } | undefined>
  ack(revision: number): Promise<void>
}
export function scriptAddress(url: string) {
  return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)
}
class SyncProblem extends Error {}
export async function sendPending(queue: Outbox, fetcher = fetch) {
  const item = await queue.pending()
  if (!item) return false
  const { state, revision } = item
  const { scriptUrl, writeKey } = state.settings
  if (!scriptAddress(scriptUrl) || !writeKey)
    throw Error('Check your Apps Script settings.')
  const data = snapshot(state, { now: () => revision })
  // Preserve stable row IDs in Sheets. Snapshot links use compact ordinal IDs.
  data.contractions = state.contractions
  data.events = state.events
  const response = await fetcher(scriptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    credentials: 'omit',
    body: JSON.stringify({ writeKey, revision, data }),
    signal: AbortSignal.timeout(15000),
  })
  const result = await response.json()
  if (result.conflict)
    throw new SyncProblem(
      'Changes saved on this phone. The Sheet has a different log. Check the phone clock and compare both logs before editing.',
    )
  if (!response.ok || !result.ok || result.revision !== revision)
    throw Error('Sync failed')
  try {
    const visible = await readLive(scriptUrl, state.settings.readKey, fetcher)
    if (
      visible.at !== revision ||
      JSON.stringify(visible.settings) !== JSON.stringify(data.settings) ||
      JSON.stringify(visible.contractions) !==
        JSON.stringify(data.contractions) ||
      JSON.stringify(visible.events) !== JSON.stringify(data.events)
    )
      throw Error('Mismatched log')
  } catch {
    throw new SyncProblem(
      'Upload accepted, but the doula link could not confirm this log. Check READ_KEY and deployment access. Retrying automatically.',
    )
  }
  await queue.ack(revision)
  return true
}
export async function readLive(url: string, key: string, fetcher = fetch) {
  if (!scriptAddress(url) || !key) throw Error('Invalid link')
  const response = await fetcher(url + '?k=' + encodeURIComponent(key), {
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw Error('Read failed')
  return validate(await response.json())
}
export function startSync(queue: Outbox, notify: (status: string) => void) {
  let busy = false,
    stopped = false,
    again = false
  async function flush() {
    if (busy) {
      again = true
      return
    }
    busy = true
    try {
      do {
        again = false
        if (!(await queue.pending())) break
        if (!navigator.onLine) throw Error()
        notify('Sending updates…')
        if (await sendPending(queue)) notify('All changes sent.')
      } while (again && !stopped)
    } catch (error) {
      notify(
        error instanceof SyncProblem
          ? error.message
          : 'Changes saved on this phone. Retrying when connected.',
      )
    } finally {
      busy = false
    }
  }
  const onVisible = () => {
    if (!document.hidden) void flush()
  }
  const interval = setInterval(onVisible, 5000)
  window.addEventListener('online', flush)
  window.addEventListener('toco-change', flush)
  document.addEventListener('visibilitychange', onVisible)
  void flush()
  return () => {
    stopped = true
    clearInterval(interval)
    window.removeEventListener('online', flush)
    window.removeEventListener('toco-change', flush)
    document.removeEventListener('visibilitychange', onVisible)
  }
}
