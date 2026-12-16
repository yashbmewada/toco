import { render } from 'preact'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  isHospitalEvent,
  systemClock,
  type AppState,
  type LaborEvent,
  type Contraction,
} from './model'
import { createStore, retireShare } from './store'
import { createTimer } from './timer'
import { pace } from './pacer'
import { evaluate, phaseName, type Phase } from './rules'
import {
  breathing,
  callScript,
  displayNames,
  guidance,
  eventLabels,
} from './guidance'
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
import { startSync, type SyncStatus } from './share/send'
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
  /** Where back, save and delete lead from the edit and event screens. */
  const [returnTo, setReturnTo] = useState<Screen>('home')
  // A one-time line for the home screen, cleared on the next screen change.
  const [homeNotice, setHomeNotice] = useState('')
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [screen, state?.settings.setupComplete])
  const [syncStatus, setSyncStatus] = useState<SyncStatus>()
  const [sentAt, setSentAt] = useState<number>()
  useEffect(
    () =>
      startSync(store, (status) => {
        setSyncStatus(status)
        if (status === 'sent' || status === 'final') setSentAt(clock.now())
      }),
    [],
  )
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
    // Sync also changes the log, for example when sharing ends at the hospital.
    // The store sends the new state with the event, so no read is needed.
    const changed = (e: Event) => {
      const next = (e as CustomEvent<AppState | undefined>).detail
      if (!next) return refresh()
      setNow(clock.now())
      setState(next)
    }
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('pageshow', refresh)
    window.addEventListener('toco-change', changed)
    const tick = setInterval(() => setNow(clock.now()), 1000)
    return () => {
      clearInterval(tick)
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('pageshow', refresh)
      window.removeEventListener('toco-change', changed)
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
    show(next)
    setError('')
  }
  function show(next: Screen) {
    setHomeNotice('')
    go(next)
  }
  const mutate = async (change: (state: AppState) => void) => {
    const result = await store.mutate(change)
    setState(result)
    return result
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
    show(screen === 'edit' || screen === 'event' ? returnTo : 'home')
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
    share = state.share,
    setup = !s.setupComplete && !open
  const names = displayNames(s)
  const line = guidance(verdict.phase, names.name)
  const action = verdict.action
  const tel = (n: string) => 'tel:' + n.replace(/[^+0-9*#,;]/g, '')
  const hospitalButton = (
    <button class="hospital" onClick={() => show('hospital')}>
      Call labor and delivery
    </button>
  )
  // The doula is optional. Without a number there is no one to call.
  const hasDoula = Boolean(s.doulaNumber.trim())
  const doulaButton = hasDoula && (
    <button onClick={() => show('doula')}>
      Call {names.doula || 'your doula'}
    </button>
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
  // On call and go cards the hospital button leads the card, so the header drops its copy.
  const hospitalFirst = s.setupComplete && (action === 'call' || action === 'go')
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
          !hospitalFirst &&
          hospitalButton}
      </header>
      {(setup || screen === 'settings') && (
        <>
          {!setup && <h2>Settings</h2>}
          <Preferences
            state={state}
            setup={setup}
            save={(settings, stay) =>
              save(
                store.mutate((x) => {
                  x.settings = settings
                }),
                stay ? 'settings' : 'home',
              )
            }
            restore={(backup) =>
              save(
                store.mutate((x) => {
                  retireShare(x)
                  Object.assign(x, backup, { persistence: x.persistence })
                }),
              )
            }
            clear={() =>
              save(
                store.mutate((x) => {
                  retireShare(x)
                  x.contractions = []
                  x.events = []
                }),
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
              <h2 aria-live="polite">{label}</h2>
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
              {verdict.reasons.map((r) => {
                const logged = state.events
                  .filter((e) => e.type === r)
                  .sort((a, b) => b.at - a.at)[0]
                return (
                  <>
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
                    {logged && (
                      <button
                        class="quiet"
                        onClick={() => {
                          setEvent(logged)
                          // Back and delete return home, where the alert was.
                          setReturnTo('home')
                          show('event')
                        }}
                      >
                        Logged by mistake? Edit or delete
                      </button>
                    )}
                  </>
                )
              })}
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
              ) : hospitalFirst ? (
                <div class="calls">
                  <button class="primary" onClick={() => show('hospital')}>
                    Call labor and delivery
                  </button>
                  {doulaButton}
                </div>
              ) : (
                (urgent || verdict.meets) &&
                (s.setupComplete ? (
                  doulaButton && <div class="calls">{doulaButton}</div>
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
                      setReturnTo('home')
                      show('edit')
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
              {verdict.missed &&
                (urgent || verdict.meets ? (
                  <p>Missed one? Check the times in History.</p>
                ) : (
                  <p>
                    Missed one? This may meet {ruleLabel}. Check the times in
                    History.
                  </p>
                ))}
              {verdict.loggingGap && (
                <p>Gap in logging. The log is incomplete for that time.</p>
              )}
              {verdict.suggestDoula && hasDoula && (
                <p>
                  You've logged twelve hours. Consider calling{' '}
                  {names.doula || 'your doula'}.
                </p>
              )}
              <button class="tip" onClick={() => show('tips')}>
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
          {homeNotice && <p role="status">{homeNotice}</p>}
          <nav>
            <button onClick={() => show('chart')}>Chart</button>
            <button onClick={() => show('share')}>Share</button>
            <button onClick={() => show('calls')}>All contacts</button>
            <button
              onClick={() => {
                setEvent(undefined)
                setReturnTo('home')
                show('event')
              }}
            >
              Log an event
            </button>
            <button onClick={() => show('history')}>History</button>
            <button onClick={() => show('tips')}>Partner tips</button>
            <button onClick={() => show('settings')}>Settings</button>
          </nav>
        </>
      )}
      {screen === 'share' && (
        <Share
          state={state}
          clock={clock}
          syncStatus={syncStatus}
          sentAt={sentAt}
          mutate={mutate}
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
            Call{' '}
            {screen === 'hospital'
              ? 'labor and delivery'
              : names.doula || 'your doula'}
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
              setReturnTo('history')
              show('edit')
            }}
            onEvent={(e) => {
              setEvent(e)
              setReturnTo('history')
              show('event')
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
              save(timer.edit(selected, a, b), returnTo)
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
            save={async (e) => {
              await save(
                store.mutate((x) => {
                  const i = x.events.findIndex((v) => v.id === e.id)
                  if (i < 0) x.events.push(e)
                  else x.events[i] = e
                }),
              )
              // Sync sends the final update itself. This only says so once.
              // Like wentToHospital, only an event at or after sharing started counts.
              if (
                !event &&
                share &&
                !share.ended &&
                isHospitalEvent(e) &&
                e.at >= share.started
              )
                setHomeNotice('Sharing will send a last update and stop.')
            }}
            remove={
              event &&
              (() =>
                save(
                  store.mutate((x) => {
                    x.events = x.events.filter((v) => v.id !== event.id)
                  }),
                  returnTo,
                ))
            }
          />
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
render(<App />, document.getElementById('app')!)
