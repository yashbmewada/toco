import { minute, relayUrl, request } from './relay'
import { openBox, type Opened } from './room'

export type FollowStatus =
  | 'live'
  | 'waiting'
  | 'offline'
  | 'gone'
  | 'stopped'
  | 'unreadable'

export interface SocketLike {
  onopen: ((event: Event) => void) | null
  onmessage: ((event: MessageEvent) => void) | null
  onclose: ((event: CloseEvent) => void) | null
  onerror: ((event: Event) => void) | null
  send(text: string): void
  close(): void
}

export interface VisibilitySource {
  readonly hidden: boolean
  addEventListener(type: 'visibilitychange', listener: () => void): void
  removeEventListener(type: 'visibilitychange', listener: () => void): void
}

export interface FollowOptions {
  base?: string
  fetcher?: typeof fetch
  WebSocket?: new (url: string) => SocketLike
  document?: VisibilitySource
  now?: () => number
}

/**
 * Follows a shared room for a viewer. onState gets each newer readable box. onStatus reports
 * 'live' (connected), 'waiting' (nothing shared yet), 'offline' (relay unreachable),
 * 'gone' (the family stopped sharing), 'stopped' (final hospital update received) and
 * 'unreadable' (boxes arrive but this link cannot open them).
 * After 'stopped' the socket closes and a GET checks every 10 min while visible for 2 h, so a
 * newer live box (the family deleted the hospital event) reports 'live' and following resumes.
 * Returns a function that stops following.
 */
export function followRoom(
  id: string,
  key: string,
  onState: (opened: Opened) => void,
  onStatus: (status: FollowStatus) => void,
  options: FollowOptions = {},
): () => void {
  const base = options.base ?? relayUrl
  const fetcher = options.fetcher ?? ((...args) => fetch(...args))
  const Socket = options.WebSocket ?? globalThis.WebSocket
  const doc =
    options.document ?? (typeof document === 'undefined' ? undefined : document)
  const now = options.now ?? Date.now
  if (!base) return () => {}

  let seq = 0,
    changed = now(),
    stopped = false,
    delay = 5000,
    last: FollowStatus | undefined
  // The open socket and what it has shown so far.
  let socket: SocketLike | undefined,
    up = false,
    heard = false,
    openedAt = 0,
    greeted = false,
    pushed = false
  /** When the last GET started or the socket last delivered a box. */
  let lastTry = -Infinity
  /** Set while a hospital box ended live following: slow checks run until then. */
  let hospitalUntil = 0
  /** When the scheduled reconnect runs. 0 when none is scheduled. */
  let reconnectAt = 0
  /** True when the last socket opened, so the next one will likely bring the current box. */
  let opens = false
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let poll: ReturnType<typeof setTimeout> | undefined
  let probe: ReturnType<typeof setTimeout> | undefined
  let polling = 0 // The running poll loop. 0 when none runs.
  let loops = 0
  let ping: ReturnType<typeof setInterval> | undefined
  const visible = () => !doc?.hidden
  const report = (status: FollowStatus) => {
    if (!stopped && status !== last) onStatus((last = status))
  }

  async function receive(message: unknown) {
    if (stopped || !message || typeof message !== 'object') return
    const data = message as { gone?: unknown; seq?: unknown; box?: unknown }
    if (data.gone === true) return gone()
    if (typeof data.box !== 'string') return
    // The relay's plaintext seq says when the box holds nothing newer, so skip decrypting it.
    if (seq && typeof data.seq === 'number' && data.seq <= seq)
      return report(hospitalUntil ? 'stopped' : 'live')
    let opened: Opened
    try {
      opened = await openBox(id, key, data.box)
    } catch {
      if (!seq) report('unreadable')
      return
    }
    if (stopped) return
    if (opened.seq > seq) {
      seq = opened.seq
      changed = now()
      onState(opened)
      if (opened.status === 'hospital') return leftForHospital()
      if (hospitalUntil) {
        hospitalUntil = 0
        stopPolling()
        delay = 5000
        connect()
      }
    }
    report(hospitalUntil ? 'stopped' : 'live')
  }

  function leftForHospital() {
    hospitalUntil = now() + 2 * 60 * minute
    sleep()
    report('stopped')
    startPolling()
  }

  function closeSocket() {
    const ws = socket
    socket = undefined
    up = false
    clearInterval(ping)
    clearTimeout(probe)
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
      try {
        ws.close()
      } catch {
        /* Already closed. */
      }
    }
  }

  function down() {
    // A socket that lasted or carried a push shows the link works, so retry soon.
    const healthy = up && (pushed || now() - openedAt >= 30_000)
    opens = up
    closeSocket()
    if (stopped || hospitalUntil || !visible()) return
    if (healthy) delay = 5000
    clearTimeout(reconnect)
    reconnect = setTimeout(connect, delay)
    reconnectAt = now() + delay
    delay = Math.min(delay * 2, 60_000)
    startPolling()
  }

  function connect() {
    if (stopped || socket || hospitalUntil || !visible()) return
    clearTimeout(reconnect)
    reconnectAt = 0
    let ws: SocketLike
    try {
      ws = new Socket(base.replace(/^http/, 'ws') + '/rooms/' + id + '/live')
    } catch {
      down()
      return
    }
    socket = ws
    ws.onopen = () => {
      up = true
      heard = true
      openedAt = now()
      greeted = pushed = false
      stopPolling()
      // An empty room sends nothing on connect.
      setTimeout(() => {
        if (socket !== ws) return
        greeted = true
        if (!seq) report('waiting')
      }, 3000)
      // A ping is answered by the relay without waking the room. Silence means a dead socket.
      ping = setInterval(() => {
        if (!heard) return down()
        heard = false
        ws.send('ping')
      }, 30_000)
    }
    ws.onmessage = (event) => {
      heard = true
      if (event.data === 'pong') return
      lastTry = now()
      // The first box is the greeting. A later one is a push.
      if (greeted) pushed = true
      greeted = true
      try {
        void receive(JSON.parse(String(event.data)))
      } catch {
        /* Ignore anything that is not JSON. */
      }
    }
    ws.onclose = ws.onerror = () => down()
  }

  /** GET every 30 s while the socket is down, 120 s once quiet for 10 min, 10 min after a hospital box. */
  function pollWait() {
    if (hospitalUntil) return 10 * minute
    return now() - changed >= 10 * minute ? 120_000 : 30_000
  }

  function startPolling() {
    if (polling || stopped || !visible()) return
    schedule((polling = ++loops))
  }

  function schedule(loop: number) {
    poll = setTimeout(() => get(loop), Math.max(0, lastTry + pollWait() - now()))
  }

  function stopPolling() {
    polling = 0
    clearTimeout(poll)
  }

  async function get(loop: number) {
    if (loop !== polling) return
    if (hospitalUntil && now() >= hospitalUntil) return finish()
    // A socket about to connect brings the current box, so this GET would repeat it.
    // If that connect fails, down() polls again.
    if (opens && reconnectAt && reconnectAt - now() <= 10_000) return stopPolling()
    // After a hospital box only a newer box or a deleted room changes what the viewer sees.
    const quiet = (status: FollowStatus) => {
      if (!hospitalUntil) report(status)
    }
    lastTry = now()
    try {
      const response = await request(fetcher, base + '/rooms/' + id)
      if (response.status === 410) return gone()
      if (response.status === 404) quiet('waiting')
      else if (response.ok) await receive(await response.json())
      else quiet('offline')
    } catch {
      quiet('offline')
    }
    if (loop !== polling) return
    if (stopped || (up && !hospitalUntil) || !visible()) return stopPolling()
    schedule(loop)
  }

  function sleep() {
    closeSocket()
    clearTimeout(reconnect)
    reconnectAt = 0
    stopPolling()
  }

  /** Pings an open socket and drops it unless something arrives within 10 s. */
  function check(ws: SocketLike) {
    heard = false
    try {
      ws.send('ping')
    } catch {
      return down()
    }
    clearTimeout(probe)
    probe = setTimeout(() => {
      if (socket === ws && !heard) down()
    }, 10_000)
  }

  const onVisibility = () => {
    if (!visible()) return sleep()
    if (hospitalUntil) {
      if (now() >= hospitalUntil) finish()
      else startPolling()
      return
    }
    delay = 5000
    if (socket && up) check(socket)
    else connect()
  }

  function finish() {
    stopped = true
    sleep()
    doc?.removeEventListener('visibilitychange', onVisibility)
  }

  function gone() {
    report('gone')
    finish()
  }

  doc?.addEventListener('visibilitychange', onVisibility)
  connect()
  return finish
}
