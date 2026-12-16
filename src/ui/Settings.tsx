import scriptUrl from '../../apps-script/Code.gs?url'
import { scriptAddress } from '../sync'
import { useRef, useState } from 'preact/hooks'
import { type AppState, type Settings, chartSpacing } from '../model'
import { exportCsv, importCsv } from '../csv'

export const standalone = () =>
  matchMedia('(display-mode: standalone)').matches ||
  Boolean((navigator as Navigator & { standalone?: boolean }).standalone)

export function Preferences({
  state,
  setup,
  save,
  restore,
  syncStatus,
  updateReady,
  update,
}: {
  state: AppState
  setup: boolean
  save: (s: Settings) => Promise<void>
  restore: (s: AppState) => Promise<void>
  syncStatus: string
  updateReady: boolean
  update: () => void
}) {
  const [s, set] = useState<Settings>(() => structuredClone(state.settings))
  const [step, advance] = useState(1)
  const [custom, setCustom] = useState(
    ![3, 4, 5].includes(s.rule.interval) ||
      s.rule.duration !== 1 ||
      s.rule.sustain !== 60,
  )
  const [error, setError] = useState('')
  const fileRequest = useRef(0)
  const [backup, setBackup] = useState<AppState | null>(null)
  const field = (
    key:
      | 'firstName'
      | 'partnerName'
      | 'dueDate'
      | 'ldNumber'
      | 'doulaName'
      | 'doulaNumber'
      | 'emergencyNumber',
    label: string,
    type: 'text' | 'tel' | 'date' = 'text',
  ) => (
    <label>
      {label}
      <input
        required
        list={undefined}
        type={type}
        pattern={
          type === 'tel' ? '(?=.*[0-9])[0-9+\\(\\) .,#*;\\-]+' : undefined
        }
        value={s[key]}
        onInput={(e) => set({ ...s, [key]: e.currentTarget.value })}
      />
    </label>
  )
  async function download() {
    const file = new File([exportCsv(state)], 'toco-backup.csv', {
      type: 'text/csv',
    })
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] })
        return
      }
      const url = URL.createObjectURL(file),
        link = document.createElement('a')
      link.href = url
      link.download = file.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setError(String(e))
    }
  }
  if (setup && step === 1) {
    const install =
      /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone()
    return (
      <section class="setup">
        <small>Step 1 of 4</small>
        <div class="pebble" />
        <h2>Welcome. This keeps time with you tonight.</h2>
        <p>
          Time each contraction and see when the pattern meets your family's
          rule.
        </p>
        {install ? (
          <article>
            <h3>Add Toco to your Home Screen</h3>
            <ol>
              <li>Open this page in Safari and tap Share.</li>
              <li>Tap Add to Home Screen, then Add.</li>
              <li>Open Toco from your Home Screen to start setup.</li>
            </ol>
          </article>
        ) : (
          <button class="primary" onClick={() => advance(2)}>
            Start setup
          </button>
        )}
      </section>
    )
  }
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        if (setup && step < 4) {
          advance(step + 1)
          window.scrollTo(0, 0)
        } else if (s.writeKey && !scriptAddress(s.scriptUrl)) {
          setError('Paste the deployed Apps Script URL ending in /exec.')
          return
        } else
          try {
            await save({ ...s, setupComplete: true })
          } catch (err) {
            setError(String(err))
          }
      }}
    >
      {setup && <small>Step {step} of 4</small>}
      {(!setup || step === 2) && (
        <fieldset>
          <legend>A little about this pregnancy.</legend>
          {field('firstName', 'First name of the person giving birth')}
          {field('dueDate', 'Due date', 'date')}
          <label>
            Travel time to hospital
            <select
              value={s.travel}
              onChange={(e) =>
                set({
                  ...s,
                  travel: e.currentTarget.value as Settings['travel'],
                })
              }
            >
              <option value="under30">Under 30 minutes</option>
              <option value="30plus">30 minutes or more</option>
            </select>
          </label>
          <label>
            When to call
            <select
              value={custom ? 'custom' : s.rule.interval}
              onChange={(e) => {
                const v = e.currentTarget.value
                setCustom(v === 'custom')
                if (v !== 'custom')
                  set({
                    ...s,
                    rule: { interval: Number(v), duration: 1, sustain: 60 },
                  })
              }}
            >
              {[4, 5, 3].map((v) => (
                <option value={v}>{v}-1-1</option>
              ))}
              <option value="custom">Custom rule</option>
            </select>
          </label>
          {custom &&
            (['interval', 'duration', 'sustain'] as const).map((key, i) => (
              <label>
                {
                  [
                    'Minutes between starts',
                    'Length in minutes',
                    'Window in minutes',
                  ][i]
                }
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  required
                  value={s.rule[key]}
                  onInput={(e) =>
                    set({
                      ...s,
                      rule: { ...s.rule, [key]: Number(e.currentTarget.value) },
                    })
                  }
                />
              </label>
            ))}
          <label>
            Bold chart lines
            <select
              value={s.chartMinutes ?? 'auto'}
              onChange={(e) => {
                const value = e.currentTarget.value
                set({
                  ...s,
                  chartMinutes:
                    value === 'auto' ? undefined : (Number(value) as 4 | 5 | 6),
                })
              }}
            >
              <option value="auto">
                Automatic (every {chartSpacing({ rule: s.rule })} minutes)
              </option>
              {[4, 5, 6].map((value) => (
                <option value={value}>Every {value} minutes</option>
              ))}
            </select>
          </label>
          <small>
            Each box is one minute. Chart spacing does not change when to call.
          </small>
          <p>
            Starts {s.rule.interval} minutes apart or less, lasting{' '}
            {s.rule.duration === 1
              ? 'about 1 minute'
              : s.rule.duration + ' minutes'}
            , for {s.rule.sustain} minutes. Use the rule your provider gave you.
          </p>
        </fieldset>
      )}
      {(!setup || step === 3) && (
        <fieldset>
          <legend>Who you'll call when it's time.</legend>
          {field('partnerName', 'Your first name')}
          {field('ldNumber', 'Labor and delivery number', 'tel')}
          {field('doulaName', "Doula's first name")}
          {field('doulaNumber', "Doula's number", 'tel')}
          {!setup && (
            <label>
              <input
                type="checkbox"
                checked={s.pacer}
                onChange={(e) => set({ ...s, pacer: e.currentTarget.checked })}
              />{' '}
              Breathing pacer
            </label>
          )}
          {!setup && field('emergencyNumber', 'Emergency number', 'tel')}
        </fieldset>
      )}
      {(!setup || step === 4) && (
        <fieldset id="live-sharing" tabIndex={-1}>
          <legend>Live sharing</legend>
          {!s.writeKey ? (
            <>
              <p>
                Live sharing is off. Your log stays on this device unless you
                share a copy.
              </p>
              <p>
                Connect your own Google Sheet to let {s.doulaName} read your
                timing, first name, due date, events and notes. The link checks
                for changes every 5 seconds.
              </p>
              <button
                type="button"
                onClick={() =>
                  set({
                    ...s,
                    readKey: 'r-' + crypto.randomUUID(),
                    writeKey: 'w-' + crypto.randomUUID(),
                  })
                }
              >
                Set up live sharing
              </button>
            </>
          ) : (
            <>
              {state.settings.scriptUrl && (
                <p role="status">{syncStatus || 'Live sharing enabled.'}</p>
              )}
              <ol>
                <li>
                  Make a private Google Sheet. Open Extensions, then Apps
                  Script.
                </li>
                <li>
                  Paste the{' '}
                  <a href={scriptUrl} download="Code.gs.txt">
                    Toco script
                  </a>
                  , save and run setup.
                </li>
                <li>
                  In Project Settings, add these Script Properties. Keep the
                  write key private.
                </li>
              </ol>
              <label>
                READ_KEY
                <input
                  readOnly
                  onFocus={(e) => e.currentTarget.select()}
                  value={s.readKey}
                />
              </label>
              <label>
                WRITE_KEY
                <input
                  readOnly
                  onFocus={(e) => e.currentTarget.select()}
                  value={s.writeKey}
                />
              </label>
              <p>
                Deploy as a web app. Execute as yourself and allow Anyone. Paste
                the deployment URL below to sync the whole log.
              </p>
              <label>
                Apps Script URL
                <input
                  type="url"
                  required
                  value={s.scriptUrl}
                  onInput={(e) =>
                    set({ ...s, scriptUrl: e.currentTarget.value.trim() })
                  }
                />
              </label>
              <button
                type="button"
                onClick={() => {
                  set({ ...s, scriptUrl: '', readKey: '', writeKey: '' })
                  setError('')
                }}
              >
                {setup ? 'Skip live sharing' : 'Disconnect on save'}
              </button>
            </>
          )}
        </fieldset>
      )}
      <button class="primary">
        {setup ? (step < 4 ? 'Next' : 'Finish setup') : 'Save settings'}
      </button>
      {!setup && (
        <article>
          <h3>Storage and updates</h3>
          <p>Persistent storage: {state.persistence}.</p>
          <button type="button" onClick={download}>
            Save a CSV copy
          </button>
          <label>
            Import a CSV copy
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={async (e) => {
                const request = ++fileRequest.current
                setBackup(null)
                setError('')
                const file = e.currentTarget.files?.[0]
                if (file)
                  try {
                    const parsed = importCsv(await file.text())
                    if (request === fileRequest.current) setBackup(parsed)
                  } catch (err) {
                    if (request === fileRequest.current) setError(String(err))
                  }
              }}
            />
          </label>
          {backup && (
            <div>
              <p>
                Import disconnects live sharing. Replace this phone's log with{' '}
                {backup.contractions.length} contractions and{' '}
                {backup.events.length} events?
              </p>
              <button
                type="button"
                onClick={() =>
                  restore(backup).catch((e) => setError(String(e)))
                }
              >
                Replace log
              </button>
              <button type="button" onClick={() => setBackup(null)}>
                Cancel import
              </button>
            </div>
          )}
          {updateReady && (
            <>
              <p>Update ready</p>
              <button
                type="button"
                disabled={state.contractions.some((c) => c.end === null)}
                onClick={update}
              >
                Update
              </button>
            </>
          )}
        </article>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  )
}
