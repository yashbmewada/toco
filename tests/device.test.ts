import { expect, it, vi } from 'vitest'
import { maintainWakeLock } from '../src/device'
it('requests on start and reacquires on visibility, releases on stop', async () => {
  const release = vi.fn(),
    request = vi.fn(async () => ({ release }))
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const hint = vi.fn()
  const stop = maintainWakeLock(doc, request, hint)
  await Promise.resolve()
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  await Promise.resolve()
  expect(request).toHaveBeenCalledTimes(2)
  stop()
  expect(release).toHaveBeenCalled()
})
it('shows the Auto-Lock hint if wake lock fails', async () => {
  const hint = vi.fn()
  const stop = maintainWakeLock(
    Object.assign(new EventTarget(), { hidden: false }),
    async () => {
      throw Error()
    },
    hint,
  )
  await Promise.resolve()
  expect(hint).toHaveBeenCalledWith(true)
  stop()
})
