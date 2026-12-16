import { render } from 'preact'
import { useState, useEffect, useMemo } from 'preact/hooks'
import { decode, type Snapshot } from './codec'
import { evaluate, phaseName } from './rules'
import { Charts } from './ui/Charts'
import { time } from './ui/History'
import { displayNames, eventText } from './guidance'
import { followRoom, type FollowStatus } from './share/follow'
import { relayUrl } from './share/relay'
import { parseViewerLink } from './share/room'
import { isHospitalEvent, systemClock } from './model'
import './style.css'

const minute = 60_000
const incomplete = 'This link is incomplete. Ask for a new link.'

function ago(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60 ? seconds + ' s' : Math.floor(seconds / 60) + ' min'
}

/** When the family left: the first left-for-hospital event, else the first arrival or birth. */
function hospitalTime(data: Snapshot) {
  return [...data.events]
    .filter(isHospitalEvent)
    .sort(
      (a, b) =>
        Number(b.type === 'leftHospital') - Number(a.type === 'leftHospital') ||
        a.at - b.at,
    )[0]?.at
}

/** The line under the title: what the viewer is looking at and how fresh it is. */
function statusLine({
  data,
  sent,
  status,
  online,
  following,
  error,
  now,
  leftAt,
}: {
  data?: Snapshot
  sent?: number
  status?: FollowStatus
  online: boolean
  following: boolean
  error: string
  now: number
  leftAt?: number
}): string {
  const partner = data && displayNames(data.settings).partner
  const phone = (partner ? partner + "'s" : "the family's") + ' phone'
  if (!data) {
    if (status === 'gone') return 'The family stopped sharing this log.'
    if (status === 'unreadable')
      return "This link can't open the log. Ask for a new link."
    if (status === 'waiting')
      return 'Waiting for the first update from ' + phone + '.'
    if (status === 'offline' || !online)
      return "You're offline. The log appears when you're back online."
    return error && !following ? error : 'Opening the log…'
  }
  const asOf = sent ?? data.at
  const age = now - asOf
  if (!following)
    return (
      'Sent by ' +
      (partner || 'the family') +
      ' at ' +
      time(data.at) +
      '. Ask for a new one to see later contractions.'
    )
  if (status === 'stopped')
    return 'Left for the hospital at ' + time(leftAt ?? asOf) + '.'
  if (status === 'gone')
    return (
      (partner || 'The family') +
      ' stopped sharing this log. Showing it as of ' +
      time(asOf) +
      '.'
    )
  if (status === 'offline' || !online)
    return "You're offline. Showing the log as of " + time(asOf) + '.'
  if (status === 'unreadable')
    return (
      "This link can't open the updates. Ask for a new link. Showing the log as of " +
      time(asOf) +
      '.'
    )
  if (status === 'waiting' && sent === undefined)
    return 'Waiting for the first update from ' + phone + '.'
  if (sent === undefined) return 'Checking for updates.'
  if (age >= 7 * minute)
    return (
      'Last heard from ' +
      phone +
      ' ' +
      Math.floor(age / minute) +
      ' min ago. The log may be behind.'
    )
  return 'Live. Updated ' + ago(age) + ' ago.'
}

function View() {
  const [link] = useState(() => parseViewerLink(location.hash))
  const following = Boolean(link.room && relayUrl)
  const [data, setData] = useState<Snapshot>()
  /** The phone's clock when it sent the newest box. */
  const [sent, setSent] = useState<number>()
  const [status, setStatus] = useState<FollowStatus>()
  const [error, setError] = useState('')
  const [now, setNow] = useState(systemClock.now())
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const keep = (next: Snapshot) =>
      setData((old) => (old && old.at > next.at ? old : next))
    if (link.d)
      decode(link.d)
        .then(keep)
        .catch(() => setError(incomplete))
    else if (!following) setError(incomplete)
    // Live ages count seconds. A snapshot only needs the minute. Nothing ticks while hidden.
    let ticker: ReturnType<typeof setInterval> | undefined
    const tick = () => {
      clearInterval(ticker)
      if (document.hidden) return
      setNow(systemClock.now())
      ticker = setInterval(
        () => setNow(systemClock.now()),
        following ? 1000 : minute,
      )
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    const network = () => setOnline(navigator.onLine)
    window.addEventListener('online', network)
    window.addEventListener('offline', network)
    const stop = link.room
      ? followRoom(
          link.room.id,
          link.room.key,
          (opened) => {
            keep(opened.snapshot)
            setSent(opened.sent)
          },
          setStatus,
        )
      : () => {}
    return () => {
      stop()
      clearInterval(ticker)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('online', network)
      window.removeEventListener('offline', network)
    }
  }, [])
  const firstName = data?.settings.firstName
  useEffect(() => {
    if (firstName) document.title = 'Toco: following ' + firstName
  }, [firstName])
  const v = useMemo(
    () =>
      data &&
      evaluate(data.contractions, data.events, data.settings, {
        now: () => data.at,
      }),
    [data],
  )
  const leftAt = useMemo(() => data && hospitalTime(data), [data])
  const line = statusLine({
    data,
    sent,
    status,
    online,
    following,
    error,
    now,
    leftAt,
  })
  if (!data || !v)
    return (
      <div class="shell">
        <header>
          <h1>Toco</h1>
        </header>
        <p role="status">{line}</p>
      </div>
    )
  const asOf = sent ?? data.at
  const prefix = now - asOf >= 10 * minute ? 'As of ' + time(asOf) + ': ' : ''
  const { rule } = data.settings
  return (
    <div class="shell">
      <header>
        <h1>Toco</h1>
        <small>{line}</small>
      </header>
      <section
        class={
          'status ' + (v.action !== 'none' ? 'urgent' : v.meets ? 'met' : '')
        }
      >
        <p>{firstName}'s contractions</p>
        <h2>
          {prefix}
          {v.action === 'emergency'
            ? 'Call emergency services now'
            : v.action === 'call'
              ? 'Call labor and delivery now'
              : v.action === 'go'
                ? 'Go in now'
                : phaseName[v.phase]}
        </h2>
        {v.action !== 'none' && v.phase === 'close' && (
          <p>{phaseName[v.phase]}</p>
        )}
        {v.meets && (
          <p>
            Meets {[rule.interval, rule.duration, rule.sustain / 60].join('-')}
          </p>
        )}
        {v.gap !== null && v.length !== null && (
          <p>
            About {Number((v.gap / 60000).toFixed(1))} minutes apart, lasting{' '}
            {Math.round(v.length / 1000)} seconds.
          </p>
        )}
        {data.events
          .filter((e) => v.reasons.includes(e.type))
          .map((e) => (
            <p>
              {eventText(e)} at {time(e.at)}
            </p>
          ))}
      </section>
      <Charts data={data} />
    </div>
  )
}
render(<View />, document.getElementById('app')!)
