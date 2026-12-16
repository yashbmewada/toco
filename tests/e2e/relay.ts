// Routes the relay origin from .env.production to the in-memory relay in tests/fake-relay.ts.
import { readFileSync } from 'node:fs'
import type { BrowserContext } from '@playwright/test'
import { fakeRelay, relayBase } from '../fake-relay'

export type Relay = ReturnType<typeof fakeRelay>
export { fakeRelay }

const configured = readFileSync('.env.production', 'utf8').match(
  /^VITE_RELAY_URL=(.+)$/m,
)
export const relayOrigin = new URL(configured![1].trim()).origin
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const http = new RegExp('^' + escape(relayOrigin) + '/')
const ws = new RegExp('^' + escape(relayOrigin.replace(/^http/, 'ws')) + '/')
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, DELETE',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store',
}

/** Fails every relay request, so a test that does not install a fake can never reach the real relay. */
export async function blockRelay(context: BrowserContext) {
  await context.route(http, (route) => route.abort())
  await context.routeWebSocket(ws, (socket) => socket.close())
}

/** Serves the relay origin from `relay`. Routes added later win over blockRelay. */
export async function useRelay(context: BrowserContext, relay: Relay) {
  await context.route(http, async (route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: cors })
    try {
      const response = await relay.fetch(
        relayBase + new URL(request.url()).pathname,
        {
          method: request.method(),
          headers: await request.allHeaders(),
          body: request.postData() ?? undefined,
        },
      )
      await route.fulfill({
        status: response.status,
        headers: { ...cors, 'Content-Type': 'application/json' },
        body: await response.text(),
      })
    } catch {
      await route.abort('failed')
    }
  })
  await context.routeWebSocket(ws, (route) => {
    const socket = new relay.WebSocket(
      relayBase.replace(/^https/, 'wss') + new URL(route.url()).pathname,
    )
    socket.onmessage = (event) => route.send(String(event.data))
    socket.onclose = () => void route.close()
    route.onMessage((message) => socket.send(String(message)))
    route.onClose(() => socket.close())
  })
}
