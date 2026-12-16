import { beforeEach, describe, expect, it } from 'vitest'
import worker, { type Env } from '../src/index'
import { RoomCore } from '../src/room'
import { FakeStorage, TOKEN } from './fakes'

const APP = 'https://yashbmewada.github.io'
const EVIL = 'https://evil.example'
const ID_A = 'aaaaaaaaaaaaaaaaaaaaaa'
const ID_B = 'bbbbbbbbbbbbbbbbbbbbbb'

// Stands in for the ROOM namespace: one RoomCore per name, counting forwarded requests.
function fakeEnv() {
  const rooms = new Map<string, RoomCore>()
  const forwarded: string[] = []
  const ROOM = {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      fetch: async (req: Request) => {
        forwarded.push(`${req.method} ${name}`)
        if (!rooms.has(name)) {
          rooms.set(name, new RoomCore({ storage: new FakeStorage(), now: () => Date.now(), sockets: () => [] }))
        }
        if (new URL(req.url).pathname.endsWith('/live')) return new Response('upgraded')
        return rooms.get(name)!.handle(req)
      },
    }),
  }
  const env = { ROOM, ALLOWED_ORIGINS: `${APP}, http://localhost:5173` } as unknown as Env
  return { env, forwarded }
}

function call(env: Env, method: string, path: string, headers: Record<string, string> = {}, body?: string) {
  return worker.fetch(new Request(`https://relay.test${path}`, { method, headers, body }), env)
}

const put = (env: Env, id: string, seq: number, box: string, origin = APP) =>
  call(env, 'PUT', `/rooms/${id}`, { Origin: origin, Authorization: `Bearer ${TOKEN}` }, JSON.stringify({ seq, box }))

describe('Worker', () => {
  let env: Env
  let forwarded: string[]
  beforeEach(() => ({ env, forwarded } = fakeEnv()))

  it('answers preflight in the Worker without reaching a room', async () => {
    const res = await call(env, 'OPTIONS', `/rooms/${ID_A}`, {
      Origin: APP,
      'Access-Control-Request-Method': 'PUT',
      'Access-Control-Request-Headers': 'authorization, content-type',
    })
    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP)
    expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, PUT, DELETE, OPTIONS')
    expect(res.headers.get('Access-Control-Allow-Headers')).toBe('Authorization, Content-Type')
    expect(res.headers.get('Access-Control-Max-Age')).toBe('86400')
    expect((await call(env, 'OPTIONS', `/rooms/${ID_A}`, { Origin: EVIL })).status).toBe(403)
    expect(forwarded).toEqual([])
  })

  it('refuses PUT and DELETE from a disallowed or missing Origin', async () => {
    expect((await put(env, ID_A, 1, 'eA', EVIL)).status).toBe(403)
    const noOrigin = await call(env, 'PUT', `/rooms/${ID_A}`, { Authorization: `Bearer ${TOKEN}` }, '{"seq":1,"box":"eA"}')
    expect(noOrigin.status).toBe(403)
    const del = await call(env, 'DELETE', `/rooms/${ID_A}`, { Origin: EVIL, Authorization: `Bearer ${TOKEN}` })
    expect(del.status).toBe(403)
    expect(forwarded).toEqual([])
  })

  it('adds CORS and no-store headers for allowed origins only', async () => {
    const ok = await put(env, ID_A, 1, 'eA')
    expect(ok.status).toBe(200)
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(APP)
    const foreign = await call(env, 'GET', `/rooms/${ID_A}`, { Origin: EVIL })
    expect(foreign.status).toBe(200)
    expect(foreign.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(foreign.headers.get('Cache-Control')).toBe('no-store')
  })

  it('accepts WebSocket upgrades from allowed origins and refuses foreign ones', async () => {
    const ws = { Upgrade: 'websocket' }
    expect(await (await call(env, 'GET', `/rooms/${ID_A}/live`, { ...ws, Origin: APP })).text()).toBe('upgraded')
    expect((await call(env, 'GET', `/rooms/${ID_A}/live`, { ...ws, Origin: EVIL })).status).toBe(403)
    expect((await call(env, 'GET', `/rooms/${ID_A}/live`, { Origin: APP })).status).toBe(426)
    expect(forwarded).toEqual([`GET ${ID_A}`])
  })

  it('validates room ids and routes only /rooms/:id and /rooms/:id/live', async () => {
    for (const id of ['short', 'a'.repeat(23), 'aaaaaaaaaaaaaaaaaaaaa=', 'aaaaaaaaaaaaaaaaaaaa.a']) {
      expect((await call(env, 'GET', `/rooms/${id}`, { Origin: APP })).status).toBe(400)
    }
    expect((await call(env, 'GET', '/', { Origin: APP })).status).toBe(404)
    expect((await call(env, 'GET', `/rooms/${ID_A}/other`, { Origin: APP })).status).toBe(404)
    expect((await call(env, 'POST', `/rooms/${ID_A}`, { Origin: APP })).status).toBe(405)
    expect(forwarded).toEqual([])
  })

  it('keeps two rooms apart', async () => {
    expect((await put(env, ID_A, 5, 'cm9vbUE')).status).toBe(200)
    expect((await call(env, 'GET', `/rooms/${ID_B}`, { Origin: APP })).status).toBe(404)
    expect((await put(env, ID_B, 1, 'cm9vbUI')).status).toBe(200) // seq 1 is fine in a fresh room
    expect(await (await call(env, 'GET', `/rooms/${ID_A}`)).json()).toEqual({ seq: 5, box: 'cm9vbUE' })
    expect(await (await call(env, 'GET', `/rooms/${ID_B}`)).json()).toEqual({ seq: 1, box: 'cm9vbUI' })
    const del = await call(env, 'DELETE', `/rooms/${ID_A}`, { Origin: APP, Authorization: `Bearer ${TOKEN}` })
    expect(del.status).toBe(204)
    expect((await call(env, 'GET', `/rooms/${ID_A}`)).status).toBe(410)
    expect((await call(env, 'GET', `/rooms/${ID_B}`)).status).toBe(200)
  })
})
