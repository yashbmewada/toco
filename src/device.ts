type Lock = { release: () => Promise<void> | void }

export function maintainWakeLock(
  doc: EventTarget & { hidden: boolean },
  request: () => Promise<Lock>,
  hint: (show: boolean) => void,
) {
  let lock: Lock | undefined,
    generation = 0
  async function resume() {
    const current = ++generation
    if (doc.hidden) return
    try {
      const next = await request()
      if (generation !== current) {
        await next.release()
        return
      }
      if (lock && lock !== next) await lock.release()
      lock = next
      hint(false)
    } catch {
      if (current === generation) hint(true)
    }
  }
  void resume()
  doc.addEventListener('visibilitychange', resume)
  return () => {
    generation++
    doc.removeEventListener('visibilitychange', resume)
    void lock?.release()
  }
}

export async function watchUpdates(ready: (waiting: boolean) => void) {
  if (!('serviceWorker' in navigator)) return
  const registration = await navigator.serviceWorker.register(
    import.meta.env.BASE_URL + 'sw.js',
    { updateViaCache: 'none' },
  )
  const check = () => {
    if (!document.hidden) void registration.update().catch(() => {})
  }
  const inspect = () => {
    ready(Boolean(registration.waiting))
    const installing = registration.installing
    installing?.addEventListener('statechange', () =>
      ready(Boolean(registration.waiting)),
    )
  }
  registration.addEventListener('updatefound', inspect)
  document.addEventListener('visibilitychange', check)
  inspect()
  check()
  return registration
}
