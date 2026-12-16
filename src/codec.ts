import {
  eventTypes,
  type AppState,
  type Clock,
  type Contraction,
  type LaborEvent,
  type Settings,
} from './model'
export interface Snapshot {
  at: number
  settings: Pick<Settings, 'firstName' | 'rule' | 'dueDate' | 'chartMinutes'> & {
    /** Lets viewers say whose phone sent the log. Omitted when blank. */
    partnerName?: string
  }
  contractions: Contraction[]
  events: LaborEvent[]
}
export function toBase64url(bytes: Uint8Array): string {
  let raw = ''
  for (const b of bytes) raw += String.fromCharCode(b)
  return btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
export function fromBase64url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1)
    throw Error('Invalid base64url')
  const raw = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}
export function snapshot(state: AppState, clock: Clock): Snapshot {
  const { firstName, dueDate, rule } = state.settings
  const partnerName = state.settings.partnerName.trim()
  return {
    at: clock.now(),
    settings: {
      firstName,
      ...(partnerName ? { partnerName } : {}),
      chartMinutes: state.settings.chartMinutes,
      dueDate,
      rule: {
        interval: rule.interval,
        duration: rule.duration,
        sustain: rule.sustain,
      },
    },
    contractions: [...state.contractions]
      .sort((a, b) => a.start - b.start)
      .map((c, i) => ({ ...c, id: String(i) })),
    events: state.events.map((e, i) => ({ ...e, id: 'e' + i })),
  }
}
const ratings = [undefined, 'mild', 'strong', 'very strong'] as const
export async function encode(data: Snapshot) {
  const bytes: number[] = [1]
  function put(n: number) {
    if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid time')
    while (n >= 128) {
      bytes.push(128 + (n % 128))
      n = Math.floor(n / 128)
    }
    bytes.push(n)
  }
  const { contractions, ...meta } = data
  const header = new TextEncoder().encode(JSON.stringify(meta))
  put(header.length)
  for (const b of header) bytes.push(b)
  let last = 0
  for (const c of contractions) {
    const delta = c.start - last
    const length = c.end === null ? 0 : c.end - c.start
    const ms = delta % 1000 !== 0 || length % 1000 !== 0
    const scale = ms ? 1 : 1000
    put((delta / scale) * 2 + Number(ms))
    put(
      (length / scale) * 32 +
        ratings.indexOf(c.rating) +
        (c.edited ? 4 : 0) +
        (c.end === null ? 8 : 0) +
        (c.confirmedLong ? 16 : 0),
    )
    last = c.start
  }
  const stream = new Blob([Uint8Array.from(bytes)])
    .stream()
    .pipeThrough(new CompressionStream('deflate-raw'))
  return toBase64url(new Uint8Array(await new Response(stream).arrayBuffer()))
}
function invalid(): never {
  throw Error('Invalid Toco snapshot')
}
export function validate(data: Snapshot): Snapshot {
  const { at, settings, events, contractions } = data
  const timestamp = (t: number) =>
    Number.isSafeInteger(t) && t >= 0 && t <= 8640000000000000
  if (
    !timestamp(at) ||
    (settings.chartMinutes !== undefined &&
      ![4, 5, 6].includes(settings.chartMinutes)) ||
    typeof settings.firstName !== 'string' ||
    (settings.partnerName !== undefined &&
      typeof settings.partnerName !== 'string') ||
    typeof settings.dueDate !== 'string' ||
    !Array.isArray(events) ||
    !Array.isArray(contractions)
  )
    invalid()
  const { interval, duration, sustain } = settings.rule
  if (![interval, duration, sustain].every((v) => Number.isFinite(v) && v > 0))
    invalid()
  if (
    events.some(
      (e) =>
        !timestamp(e.at) ||
        !eventTypes.includes(e.type) ||
        typeof e.detail !== 'string' ||
        (e.waterColor !== undefined &&
          !['clear', 'green', 'brown', 'bloody'].includes(e.waterColor)),
    )
  )
    invalid()
  if (
    contractions.some(
      (c) =>
        !timestamp(c.start) ||
        (c.end !== null && (!timestamp(c.end) || c.end < c.start)) ||
        !ratings.includes(c.rating),
    )
  )
    invalid()
  return data
}
export async function decode(fragment: string): Promise<Snapshot> {
  const reader = new Blob([fromBase64url(fragment)])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader()
  const bytes: number[] = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (bytes.length + value.length > 1000000) {
      void reader.cancel()
      invalid()
    }
    for (const b of value) bytes.push(b)
  }
  let cursor = 0
  function get() {
    let n = 0
    for (let factor = 1; factor <= Number.MAX_SAFE_INTEGER; factor *= 128) {
      const b = bytes[cursor++]
      if (b === undefined) invalid()
      n += (b % 128) * factor
      if (b < 128) return n
    }
    return invalid()
  }
  if (get() !== 1) invalid()
  const size = get()
  if (size > bytes.length - cursor) invalid()
  const meta = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(bytes.slice(cursor, cursor + size)),
    ),
  )
  cursor += size
  const contractions: Contraction[] = []
  let start = 0
  while (cursor < bytes.length) {
    const delta = get(),
      packed = get(),
      scale = delta % 2 ? 1 : 1000
    start += Math.floor(delta / 2) * scale
    const end = packed & 8 ? null : start + Math.floor(packed / 32) * scale
    contractions.push({
      id: String(contractions.length),
      start,
      end,
      edited: Boolean(packed & 4),
      rating: ratings[packed % 4],
      confirmedLong: packed & 16 ? true : undefined,
    })
  }
  return validate({ ...meta, contractions })
}
