import { render } from 'preact'
import { useState, useEffect } from 'preact/hooks'
import { decode, type Snapshot } from './codec'
import { evaluate, phaseName } from './rules'
import { Charts } from './ui/Charts'
import { time } from './ui/History'
import { eventText } from './guidance'
import { readLive } from './sync'
import { systemClock } from './model'
import './style.css'

function View() {
  const [data, setData] = useState<Snapshot>()
  const [error, setError] = useState('')
  const [params] = useState(() => new URLSearchParams(location.hash.slice(1)))
  const live = Boolean(params.get('s') && params.get('k'))
  const [checked, setChecked] = useState<number | 'failed'>()
  const [now, setNow] = useState(systemClock.now())
  useEffect(() => {
    const url = params.get('s'),
      key = params.get('k')
    let active = true,
      busy = false
    async function poll() {
      if (!active || busy || document.hidden || !url || !key) return
      busy = true
      try {
        const next = await readLive(url, key)
        if (active) {
          setData((old) => (old && old.at > next.at ? old : next))
          setChecked(systemClock.now())
        }
      } catch {
        if (active) setChecked('failed')
      } finally {
        busy = false
      }
    }
    decode(params.get('d') || '')
      .then((saved) =>
        setData((old) => (old && old.at > saved.at ? old : saved)),
      )
      .catch(() => setError('This link is incomplete. Ask for a new link.'))
      .finally(poll)
    if (!url || !key) return
    const timer = setInterval(poll, 5000)
    const ticker = setInterval(() => setNow(systemClock.now()), 1000)
    const visible = () => {
      if (!document.hidden) void poll()
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      active = false
      clearInterval(timer)
      clearInterval(ticker)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])
  if (!data) return <p>{error || 'Opening the log…'}</p>
  const v = evaluate(data.contractions, data.events, data.settings, {
    now: () => data.at,
  })
  const { rule, firstName } = data.settings
  return (
    <div class="shell">
      <header>
        <h1>Toco</h1>
        <small>
          {typeof checked === 'number' ? (
            <>
              Live, Sheet checked{' '}
              {Math.max(0, Math.floor((now - checked) / 1000))} s ago
              <br />
              Log as of {new Date(data.at).toLocaleDateString()} at{' '}
              {time(data.at)}
            </>
          ) : (
            <>
              {checked === 'failed'
                ? 'Could not reach the Sheet. Retrying every 5 seconds.'
                : live
                  ? 'Checking for updates…'
                  : 'Snapshot only'}
              <br />
              Showing the history as of {time(data.at)} on{' '}
              {new Date(data.at).toLocaleDateString()}
            </>
          )}
        </small>
      </header>
      <section
        class={
          'status ' + (v.action !== 'none' ? 'urgent' : v.meets ? 'met' : '')
        }
      >
        <p>{firstName}'s contractions</p>
        <h2>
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
