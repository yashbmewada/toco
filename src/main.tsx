import { render } from 'preact'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  systemClock,
  type AppState,
  type LaborEvent,
  type Contraction,
} from './model'
import { createStore } from './store'
import { createTimer } from './timer'
import { pace } from './pacer'
import { evaluate, phaseName, type Phase } from './rules'
import { breathing, callScript, guidance, eventLabels } from './guidance'
import { Preferences, standalone } from './ui/Settings'
import {
  EditTime,
  EventForm,
  History,
  Recent,
  elapsed,
  time,
} from './ui/History'
import { maintainWakeLock, watchUpdates } from './device'
import { startSync } from './sync'
import { Share } from './ui/Share'
import { Hour } from './ui/Charts'
import { snapshot } from './codec'
import './style.css'

const store = createStore(),
  clock = systemClock,
  timer = createTimer(store, clock)
type Screen =
  | 'home'
  | 'share'
  | 'chart'
  | 'settings'
  | 'history'
  | 'tips'
  | 'event'
  | 'edit'
  | 'calls'
  | 'hospital'
  | 'doula'
function RunningTime({
  start,
  phase,
  pacer,
}: {
  start: number
  phase: Phase
  pacer: boolean
}) {
  const [now, set] = useState(clock.now())
  useEffect(() => {
    let frame = 0
    function paint() {
      set(clock.now())
      frame = requestAnimationFrame(paint)
    }
    paint()
    return () => cancelAnimationFrame(frame)
  }, [start])
  const breath = pace(phase, now - start)
  return (
    <>
      <div role="timer" class="timer">
        {elapsed(now - start)}
      </div>
      {pacer && (
        <div class="pacer" role="group" aria-label="Breathing pacer">
          <div
            class="pebble"
            aria-hidden="true"
            style={{
              transform: 'scale(' + (0.5 + breath.progress * 0.5) + ')',
            }}
          />
          <b>
            {breath.cue} {breath.count}
          </b>
        </div>
      )}
    </>
  )
}
function App() {
  const [state, setState] = useState<AppState | null>(null),
    [screen, go] = useState<Screen>('home')
  const [error, setError] = useState(''),
    [now, setNow] = useState(clock.now())
  const [selected, setSelected] = useState<Contraction>(),
    [event, setEvent] = useState<LaborEvent>()
  const [editingForgotten, correct] = useState(false)
  const jumpToSharing = useRef(false)
  useEffect(() => {
    if (screen === 'settings' && jumpToSharing.current) {
      jumpToSharing.current = false
      const section = document.getElementById('live-sharing')
      section?.focus()
      section?.scrollIntoView({ block: 'start' })
      return
    }
    window.scrollTo(0, 0)
  }, [screen, state?.settings.setupComplete])
  const [syncStatus, setSyncStatus] = useState('')
  useEffect(() => startSync(store, setSyncStatus), [])
  const pending = useRef(false)
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined)
  const [updateReady, setUpdateReady] = useState(false),
    [wakeHint, setWakeHint] = useState(false)
  useEffect(() => {
    if (import.meta.env.PROD)
      watchUpdates(setUpdateReady)
        .then((r) => (registration.current = r))
        .catch(() => {})
  }, [])
  const refresh = useCallback(() => {
    setNow(clock.now())
    store
      .read()
      .then(setState)
      .catch((e) => setError(String(e)))
  }, [])
  useEffect(() => {
    refresh()
    if (standalone())
      store
        .requestPersistence()
        .then(refresh)
        .catch(() => {})
    const visible = () => {
      if (!document.hidden) refresh()
    }
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('pageshow', refresh)
    const tick = setInterval(() => setNow(clock.now()), 1000)
    return () => {
      clearInterval(tick)
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('pageshow', refresh)
    }
  }, [refresh])
  const open = state?.contractions.find((c) => c.end === null)
  useEffect(() => {
    if (!open) {
      setWakeHint(false)
      return
    }
    const oldIOS =
      standalone() && /OS 18_[0-3](?:_| )/.test(navigator.userAgent)
    return maintainWakeLock(
      document,
      () => navigator.wakeLock.request('screen'),
      (failed) => setWakeHint(failed || oldIOS),
    )
  }, [open?.id])
  async function applyUpdate() {
    if (pending.current || !registration.current?.waiting) return
    pending.current = true
    try {
      const latest = await store.read()
      if (latest.contractions.some((c) => c.end === null)) {
        setState(latest)
        pending.current = false
        return
      }
      const worker = registration.current?.waiting
      if (!worker) {
        pending.current = false
        return
      }
      worker.addEventListener('statechange', () => {
        if (worker.state === 'activated') location.reload()
      })
      worker.postMessage({ type: 'SKIP_WAITING' })
    } catch (e) {
      pending.current = false
      setError(String(e))
    }
  }
  const verdict = useMemo(
    () =>
      state &&
      evaluate(state.contractions, state.events, state.settings, {
        now: () => now,
      }),
    [state, now],
  )
  async function save(action: Promise<AppState>, next: Screen = 'home') {
    const result = await action
    setState(result)
    setNow(clock.now())
    go(next)
    setError('')
  }
  async function tap(action: () => Promise<AppState>) {
    if (pending.current) return
    pending.current = true
    try {
      await save(action())
    } catch (e) {
      setError(String(e))
    } finally {
      pending.current = false
    }
  }
  const back = () => {
    if (screen === 'edit' || (screen === 'event' && event))
      go(editingForgotten ? 'home' : 'history')
    else go('home')
    correct(false)
    setError('')
  }
  if (!state || !verdict)
    return (
      <>
        <h1>Toco</h1>
        <p role="status">{error || 'Opening your log…'}</p>
        {error && <button onClick={refresh}>Try again</button>}
      </>
    )
  const s = state.settings,
    setup = !s.setupComplete && !open
  const line = guidance(verdict.phase, s.firstName || 'your partner')
  const action = verdict.action
  const tel = (n: string) => 'tel:' + n.replace(/[^+0-9*#,;]/g, '')
  const hospitalButton = (
    <button class="hospital" onClick={() => go('hospital')}>
      Call labor and delivery
    </button>
  )
  const doulaButton = (
    <button onClick={() => go('doula')}>Call {s.doulaName}</button>
  )
  const callButtons = !s.setupComplete ? (
    <p>Contact numbers are unavailable. Use your phone to call directly.</p>
  ) : (
    <div class="calls">
      {hospitalButton}
      {doulaButton}
    </div>
  )
  const urgent = action !== 'none'
  const shortPattern = !urgent && verdict.phase === 'short'
  const label =
    action === 'emergency'
      ? 'Call ' + s.emergencyNumber
      : action === 'go'
        ? 'Go in now'
        : action === 'call'
          ? 'Call labor and delivery now'
          : phaseName[verdict.phase]
  const ruleLabel = [
    s.rule.interval,
    s.rule.duration,
    s.rule.sustain / 60,
  ].join('-')
  return (
    <div class="shell">
      <header class={screen === 'home' && !setup ? 'timer-header' : ''}>
        {screen === 'home' || setup ? (
          <h1>Toco</h1>
        ) : (
          <button aria-label="Back" onClick={back}>
            ‹ Back
          </button>
        )}
        {s.setupComplete &&
          screen === 'home' &&
          action !== 'emergency' &&
          hospitalButton}
      </header>
      {(setup || screen === 'settings') && (
        <>
          {!setup && <h2>Settings</h2>}
          <Preferences
            state={state}
            setup={setup}
            syncStatus={syncStatus}
            save={(settings) =>
              save(
                store.mutate((x) => {
                  x.settings = settings
                }),
              )
            }
            restore={(backup) =>
              save(
                store.mutate((x) =>
                  Object.assign(x, backup, {
                    persistence: x.persistence,
                    settings: {
                      ...backup.settings,
                      scriptUrl: '',
                      readKey: '',
                      writeKey: '',
                    },
                  }),
                ),
              )
            }
            updateReady={updateReady}
            update={applyUpdate}
          />
        </>
      )}
      {!setup && screen === 'home' && (
        <>
          {(!open || urgent || verdict.meets) && (
            <section
              class={
                'status ' + (urgent ? 'urgent' : verdict.meets ? 'met' : '')
              }
            >
              <div class="pebble" />
              {!urgent && <small>Current timing pattern</small>}
              <h2>{label}</h2>
              {urgent && verdict.phase === 'close' && (
                <p>{phaseName[verdict.phase]}</p>
              )}
              {!urgent &&
                verdict.phase === 'pre' &&
                state.contractions.length > 0 && (
                  <p>
                    Looking for a regular pattern over {s.rule.sustain} minutes.
                  </p>
                )}
              {verdict.meets && <p>Meets {ruleLabel}</p>}
              {verdict.phase === 'preterm' && (
                <p>If labor may be starting, call labor and delivery now.</p>
              )}
              {verdict.reasons.map((r) => (
                <p>
                  {eventLabels[r as LaborEvent['type']] ??
                    (
                      {
                        sixStarts: 'Six or more starts within ten minutes.',
                        longContraction:
                          'A contraction lasted longer than two minutes.',
                        preterm: 'Regular contractions before 37 weeks.',
                      } as Record<string, string>
                    )[r]}
                </p>
              ))}
              {!urgent && !state.contractions.length && (
                <p>Tap Start when the next contraction begins.</p>
              )}
              {verdict.gap !== null && verdict.length !== null && (
                <p>
                  About {Number((verdict.gap / 60000).toFixed(1))} minutes
                  apart, lasting {Math.round(verdict.length / 1000)} seconds.
                  {shortPattern &&
                    ` That's shorter than your ${ruleLabel} rule calls for.`}
                </p>
              )}
              {shortPattern && (
                <p>If you're unsure or worried, call labor and delivery.</p>
              )}
              {s.travel === '30plus' && (
                <p>
                  You're 30 minutes or more away. Ask your provider whether to
                  leave earlier.
                </p>
              )}
              {action === 'emergency' ? (
                <a class="primary" href={tel(s.emergencyNumber)}>
                  Call {s.emergencyNumber}
                </a>
              ) : (
                (urgent || verdict.meets) &&
                (s.setupComplete ? (
                  <div class="calls">{doulaButton}</div>
                ) : (
                  callButtons
                ))
              )}
            </section>
          )}
          {open ? (
            <>
              <section class="status running">
                <div class="pebble" />
                {!urgent && !verdict.meets && (
                  <h2>{phaseName[verdict.phase]}</h2>
                )}
                <span>Contraction started at {time(open.start)}</span>
                <RunningTime
                  start={open.start}
                  phase={verdict.phase}
                  pacer={s.pacer}
                />
                <p>
                  Say: "{line.say} {breathing[line.breath].instructions}"
                </p>
              </section>
              {wakeHint && (
                <p>
                  To keep the screen on, raise Auto-Lock in iPhone Settings
                  under Display &amp; Brightness.
                </p>
              )}
              {verdict.checkOpen && !open.confirmedLong && (
                <article>
                  <h3>Still contracting, or did you forget to tap?</h3>
                  <button onClick={() => tap(() => timer.confirmLong(open.id))}>
                    Still contracting
                  </button>
                  <button
                    onClick={() => {
                      setSelected(open)
                      correct(true)
                      go('edit')
                    }}
                  >
                    Edit end time
                  </button>
                </article>
              )}
              <button
                class="primary stop"
                onClick={(e) => {
                  if (e.detail < 2) void tap(() => timer.stop(open.id))
                }}
              >
                Stop contraction
              </button>
              <button
                class="quiet"
                onClick={() => tap(() => timer.undo(open.id))}
              >
                Undo start
              </button>
            </>
          ) : (
            <>
              <Recent
                rows={state.contractions}
                now={now}
                interval={s.rule.interval}
              />
              {verdict.missed && <p>Missed one? Check the times in History.</p>}
              {verdict.loggingGap && (
                <p>Gap in logging. The log is incomplete for that time.</p>
              )}
              {verdict.suggestDoula && (
                <p>
                  You've logged twelve hours. Consider calling {s.doulaName}.
                </p>
              )}
              <button class="tip" onClick={() => go('tips')}>
                Do: {line.do}
              </button>
              <button
                class="primary"
                onClick={(e) => {
                  if (e.detail < 2) void tap(() => timer.start())
                }}
              >
                Start contraction
              </button>
            </>
          )}
          <nav>
            <button onClick={() => go('chart')}>Chart</button>
            <button onClick={() => go('share')}>Share</button>
            <button onClick={() => go('calls')}>All contacts</button>
            <button
              onClick={() => {
                setEvent(undefined)
                go('event')
              }}
            >
              Log an event
            </button>
            <button onClick={() => go('history')}>History</button>
            <button onClick={() => go('tips')}>Partner tips</button>
            <button onClick={() => go('settings')}>Settings</button>
          </nav>
        </>
      )}
      {screen === 'share' && (
        <Share
          state={state}
          clock={clock}
          syncStatus={syncStatus}
          connect={() => {
            jumpToSharing.current = true
            go('settings')
          }}
        />
      )}
      {screen === 'chart' && <Hour data={snapshot(state, clock)} />}
      {screen === 'calls' && (
        <>
          <h2>People to call</h2>
          {callButtons}
          <a href={tel(s.emergencyNumber)}>Call {s.emergencyNumber}</a>
        </>
      )}
      {(screen === 'hospital' || screen === 'doula') && (
        <>
          <h2>What to say</h2>
          <a
            class="primary"
            href={tel(screen === 'hospital' ? s.ldNumber : s.doulaNumber)}
          >
            Call {screen === 'hospital' ? 'labor and delivery' : s.doulaName}
          </a>
          <article>
            {callScript(screen, s, verdict, state.events, { now: () => now })
              .split('\n')
              .map((l) => (
                <p>{l}</p>
              ))}
          </article>
        </>
      )}
      {screen === 'tips' && (
        <>
          <h2>Partner tips</h2>
          {(['pre', 'active', 'close', 'preterm'] as const).map((p) => {
            const g = guidance(p, s.firstName)
            return (
              <article>
                <h3>{phaseName[p]}</h3>
                <p>Say: "{g.say}"</p>
                <p>Do: {g.do}</p>
              </article>
            )
          })}
          <h3>Breathing patterns</h3>
          {Object.values(breathing).map((b) => (
            <p>
              <b>{b.name}. </b>
              {b.instructions}
            </p>
          ))}
          <h3>When to call</h3>
          <p>
            Follow your provider's instructions. Call labor and delivery if
            you're worried, your waters break, you have bleeding, or your baby
            is moving less.
          </p>
          {callButtons}
        </>
      )}
      {screen === 'history' && (
        <>
          <h2>History</h2>
          <History
            state={state}
            clock={clock}
            edit={(c) => {
              setSelected(c)
              correct(false)
              go('edit')
            }}
            onEvent={(e) => {
              setEvent(e)
              go('event')
            }}
          />
        </>
      )}
      {screen === 'edit' && selected && (
        <>
          <h2>Edit contraction</h2>
          <EditTime
            row={selected}
            save={(a, b) =>
              save(
                timer.edit(selected, a, b),
                editingForgotten ? 'home' : 'history',
              )
            }
            remove={() => save(timer.remove(selected.id), 'history')}
          />
        </>
      )}
      {screen === 'event' && (
        <>
          <h2>{event ? 'Edit event' : 'Log an event'}</h2>
          <EventForm
            event={event}
            clock={clock}
            save={(e) =>
              save(
                store.mutate((x) => {
                  const i = x.events.findIndex((v) => v.id === e.id)
                  if (i < 0) x.events.push(e)
                  else x.events[i] = e
                }),
              )
            }
          />
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
render(<App />, document.getElementById('app')!)
