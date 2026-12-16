import { json } from './room'

export { Room } from './room'

export interface Env {
  ROOM: DurableObjectNamespace
  ALLOWED_ORIGINS: string
}

const ROOM_ID_RE = /^[A-Za-z0-9_-]{22}$/
const PATH_RE = /^\/rooms\/([^/]+)(\/live)?$/

function allowedOrigins(env: Env): string[] {
  return env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
}

function withCors(res: Response, origin: string | null): Response {
  const out = new Response(res.body, res)
  out.headers.set('Cache-Control', 'no-store')
  if (origin) {
    out.headers.set('Access-Control-Allow-Origin', origin)
    out.headers.append('Vary', 'Origin')
  }
  return out
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const origin = req.headers.get('Origin')
    const allowed = origin !== null && allowedOrigins(env).includes(origin)
    const corsOrigin = allowed ? origin : null

    if (req.method === 'OPTIONS') {
      if (!allowed) return new Response(null, { status: 403 })
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '86400',
          Vary: 'Origin',
        },
      })
    }

    const match = PATH_RE.exec(new URL(req.url).pathname)
    if (!match) return withCors(json(404, { error: 'not found' }), corsOrigin)
    const [, id, live] = match
    if (!ROOM_ID_RE.test(id)) return withCors(json(400, { error: 'room id' }), corsOrigin)

    const isWebSocket = req.headers.get('Upgrade')?.toLowerCase() === 'websocket'
    if (live) {
      if (req.method !== 'GET' || !isWebSocket) return withCors(json(426, { error: 'websocket only' }), corsOrigin)
      // Browsers always send Origin on a WebSocket handshake and CORS does not
      // apply, so a foreign page is refused here.
      if (origin !== null && !allowed) return json(403, { error: 'origin' })
    } else {
      if (!['GET', 'PUT', 'DELETE'].includes(req.method)) return withCors(json(405, { error: 'method' }), corsOrigin)
      if (req.method !== 'GET' && !allowed) return json(403, { error: 'origin' })
    }

    const stub = env.ROOM.get(env.ROOM.idFromName(id))
    const res = await stub.fetch(req)
    return res.status === 101 ? res : withCors(res, corsOrigin)
  },
}
