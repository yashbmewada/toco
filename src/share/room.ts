import { decode, fromBase64url, toBase64url, type Snapshot } from '../codec'
import type { Share } from '../model'

export interface Room {
  id: string
  key: string
}
export type BoxStatus = 'live' | 'hospital'
export interface Payload {
  v: 1
  seq: number
  sent: number
  status: BoxStatus
  d: string
}
export interface Opened {
  seq: number
  sent: number
  status: BoxStatus
  snapshot: Snapshot
}

export const roomIdPattern = /^[A-Za-z0-9_-]{22}$/
export const secretPattern = /^[A-Za-z0-9_-]{43}$/

function random(size: number) {
  return toBase64url(crypto.getRandomValues(new Uint8Array(size)))
}

export function createRoom(started = Date.now()): Share {
  return { id: random(16), token: random(32), key: random(32), started }
}

function additionalData(id: string) {
  return new TextEncoder().encode('toco:' + id)
}

const keys = new Map<string, Promise<CryptoKey>>()

/** Imports a room key once. Keyed by id and key, so a wrong key never reuses a right one. */
function importKey(room: Room) {
  if (!roomIdPattern.test(room.id) || !secretPattern.test(room.key))
    return Promise.reject(Error('Invalid room'))
  const name = room.id + '.' + room.key
  let key = keys.get(name)
  if (!key) {
    key = crypto.subtle.importKey(
      'raw',
      fromBase64url(room.key),
      'AES-GCM',
      false,
      ['encrypt', 'decrypt'],
    )
    key.catch(() => keys.delete(name))
    keys.set(name, key)
  }
  return key
}

export async function seal(room: Room, payload: Payload): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: additionalData(room.id) },
    await importKey(room),
    new TextEncoder().encode(JSON.stringify(payload)),
  )
  const box = new Uint8Array(12 + sealed.byteLength)
  box.set(iv)
  box.set(new Uint8Array(sealed), 12)
  return toBase64url(box)
}

/** Decrypts and checks a box. Throws on a wrong key, another room's box, tampering or bad content. */
export async function openBox(
  id: string,
  key: string,
  box: string,
): Promise<Opened> {
  try {
    const bytes = fromBase64url(box)
    if (bytes.length < 12 + 16) throw Error()
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: additionalData(id) },
      await importKey({ id, key }),
      bytes.slice(12),
    )
    const payload: Payload = JSON.parse(new TextDecoder().decode(plain))
    if (
      payload.v !== 1 ||
      !Number.isSafeInteger(payload.seq) ||
      payload.seq <= 0 ||
      !Number.isSafeInteger(payload.sent) ||
      payload.sent < 0 ||
      (payload.status !== 'live' && payload.status !== 'hospital') ||
      typeof payload.d !== 'string'
    )
      throw Error()
    return {
      seq: payload.seq,
      sent: payload.sent,
      status: payload.status,
      snapshot: await decode(payload.d),
    }
  } catch {
    throw Error('This update could not be read.')
  }
}

/**
 * `base` is the viewer page address, for example new URL('view.html', location.href).href.
 * Without a room the link is a snapshot that never updates.
 */
export function viewerLink(
  base: string,
  room: Room | undefined,
  snapshot: string,
): string {
  const params = new URLSearchParams(
    room ? { r: room.id + '.' + room.key, d: snapshot } : { d: snapshot },
  )
  return base.split('#')[0] + '#' + params.toString()
}

/** Reads `#r=<id>.<key>&d=<snapshot>`. Either part may be missing; an invalid room part is dropped. */
export function parseViewerLink(hash: string): { room?: Room; d?: string } {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const result: { room?: Room; d?: string } = {}
  const [id, key, extra] = (params.get('r') ?? '').split('.')
  if (extra === undefined && roomIdPattern.test(id) && secretPattern.test(key ?? ''))
    result.room = { id, key }
  const d = params.get('d')
  if (d) result.d = d
  return result
}
