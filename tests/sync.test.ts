import { it, expect, vi } from 'vitest'
import { sendPending, scriptAddress } from '../src/sync'
import { initialState } from '../src/model'

it('limits network destinations to Apps Script deployments', () => {
  expect(scriptAddress('https://script.google.com/macros/s/abc-12/exec')).toBe(
    true,
  )
  for (const url of [
    'http://script.google.com/macros/s/x/exec',
    'https://script.google.com.attacker.test/macros/s/x/exec',
    'https://example.com',
  ])
    expect(scriptAddress(url)).toBe(false)
})
it('acknowledges only the sent revision and omits contact details', async () => {
  const s = initialState()
  Object.assign(s.settings, {
    scriptUrl: 'https://script.google.com/macros/s/test/exec',
    writeKey: 'private',
    readKey: 'reader',
    ldNumber: '5550100',
  })
  const ack = vi.fn()
  let uploaded: unknown
  const fetcher = vi.fn(async (url, options) => {
    if (options.method !== 'POST') return Response.json(uploaded)
    uploaded = JSON.parse(options.body).data
    expect(options.headers['Content-Type']).toBe('text/plain')
    expect(options.body).not.toContain('5550100')
    expect(options.body).not.toContain('reader')
    return Response.json({ ok: true, revision: 8 })
  })
  await sendPending(
    { pending: async () => ({ state: s, revision: 8 }), ack },
    fetcher,
  )
  expect(ack).toHaveBeenCalledWith(8)
})
it('keeps conflicting changes queued and explains what happened', async () => {
  const state = initialState()
  Object.assign(state.settings, {
    scriptUrl: 'https://script.google.com/macros/s/test/exec',
    writeKey: 'private',
  })
  const ack = vi.fn()
  await expect(
    sendPending(
      { pending: async () => ({ state, revision: 8 }), ack },
      async () => Response.json({ ok: false, conflict: true }),
    ),
  ).rejects.toThrow(/Check the phone clock/)
  expect(ack).not.toHaveBeenCalled()
})

it('does not confirm sync until the doula key reads the same log', async () => {
  const state = initialState()
  Object.assign(state.settings, {
    scriptUrl: 'https://script.google.com/macros/s/test/exec',
    writeKey: 'private',
    readKey: 'reader',
  })
  const ack = vi.fn()
  const queue = { pending: async () => ({ state, revision: 8 }), ack }
  let saved: any
  const fetcher = vi.fn(async (url, options) => {
    if (options.method === 'POST') {
      saved = JSON.parse(options.body).data
      return Response.json({ ok: true, revision: 8 })
    }
    expect(url).toBe(state.settings.scriptUrl + '?k=reader')
    return Response.json({ ...saved, at: 7 })
  })
  await expect(sendPending(queue, fetcher)).rejects.toThrow(/doula/i)
  expect(ack).not.toHaveBeenCalled()
})
