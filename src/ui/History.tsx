import { useState } from 'preact/hooks'
import type { AppState, Contraction, LaborEvent, Clock } from '../model'
import { eventLabels, eventText } from '../guidance'
import { phaseChanges, phaseName } from '../rules'

export function elapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}
export const time = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
/** Local time to the second, so iOS shows no milliseconds field. */
function inputTime(ms: number) {
  const d = new Date(ms)
  return new Date(ms - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
}
export function EventForm({
  event,
  clock,
  save,
  remove,
}: {
  event?: LaborEvent
  clock: Clock
  save: (e: LaborEvent) => Promise<void>
  remove?: () => Promise<void>
}) {
  const [draft, set] = useState<LaborEvent>(
    () =>
      event ?? {
        id: crypto.randomUUID(),
        type: 'note',
        detail: '',
        at: clock.now(),
      },
  )
  const [error, setError] = useState(''),
    [confirm, ask] = useState(false)
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          if (!Number.isSafeInteger(draft.at) || draft.at > clock.now())
            throw Error('Choose a time up to now.')
          await save({
            ...draft,
            waterColor: draft.type === 'waters' ? draft.waterColor : undefined,
            waterSmell: draft.type === 'waters' ? draft.waterSmell : undefined,
          })
        } catch (err) {
          setError(String(err))
        }
      }}
    >
      <label>
        Event
        <select
          value={draft.type}
          onChange={(e) =>
            set({ ...draft, type: e.currentTarget.value as LaborEvent['type'] })
          }
        >
          {Object.entries(eventLabels).map(([value, label]) => (
            <option value={value}>{label}</option>
          ))}
        </select>
      </label>
      <label>
        Time
        <input
          required
          type="datetime-local"
          step="1"
          value={Number.isFinite(draft.at) ? inputTime(draft.at) : ''}
          onChange={(e) =>
            set({ ...draft, at: new Date(e.currentTarget.value).getTime() })
          }
        />
      </label>
      {draft.type === 'waters' && (
        <>
          <label>
            Fluid color
            <select
              value={draft.waterColor ?? ''}
              onChange={(e) =>
                set({
                  ...draft,
                  waterColor:
                    (e.currentTarget.value as LaborEvent['waterColor']) ||
                    undefined,
                })
              }
            >
              <option value="">Unsure</option>
              {['clear', 'green', 'brown', 'bloody'].map((v) => (
                <option value={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.waterSmell ?? false}
              onChange={(e) =>
                set({ ...draft, waterSmell: e.currentTarget.checked })
              }
            />{' '}
            Unusual smell
          </label>
        </>
      )}
      <label>
        Details
        <textarea
          value={draft.detail}
          onInput={(e) => set({ ...draft, detail: e.currentTarget.value })}
        />
      </label>
      <button class="primary">Save event</button>
      {remove && (
        <button
          type="button"
          onClick={() =>
            confirm ? remove().catch((e) => setError(String(e))) : ask(true)
          }
        >
          {confirm ? 'Confirm delete' : 'Delete event'}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  )
}
export function EditTime({
  row,
  save,
  remove,
}: {
  row: Contraction
  save: (start: number, end: number | null) => Promise<void>
  remove: () => Promise<void>
}) {
  const [start, setStart] = useState(inputTime(row.start)),
    [end, setEnd] = useState(row.end === null ? '' : inputTime(row.end))
  const [error, setError] = useState(''),
    [confirm, ask] = useState(false)
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault()
        try {
          // An untouched field keeps the tapped time, milliseconds included.
          const read = (value: string, was: number | null) =>
            was !== null && value === inputTime(was)
              ? was
              : new Date(value).getTime()
          await save(read(start, row.start), end ? read(end, row.end) : null)
        } catch (err) {
          setError(String(err))
        }
      }}
    >
      <label>
        Start time
        <input
          type="datetime-local"
          required
          step="1"
          value={start}
          onInput={(e) => setStart(e.currentTarget.value)}
        />
      </label>
      <label>
        End time
        <input
          type="datetime-local"
          required={row.end !== null}
          step="1"
          value={end}
          onInput={(e) => setEnd(e.currentTarget.value)}
        />
      </label>
      <button class="primary">Save changes</button>
      <button
        type="button"
        onClick={() =>
          confirm ? remove().catch((e) => setError(String(e))) : ask(true)
        }
      >
        {confirm ? 'Confirm delete' : 'Delete contraction'}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  )
}

export function History({
  state,
  clock,
  edit,
  onEvent,
}: {
  state: AppState
  clock: Clock
  edit: (c: Contraction) => void
  onEvent: (e: LaborEvent) => void
}) {
  const chronological = [...state.contractions].sort(
    (a, b) => a.start - b.start,
  )
  const phases = phaseChanges(chronological, state.settings, clock)
  const items = [
    ...phases.map((p) => ({
      at: p.at,
      id: 'phase-' + p.at,
      body: (
        <p>
          {phaseName[p.phase]} since {time(p.at)}
        </p>
      ),
    })),
    ...chronological.map((c) => ({
      at: c.start,
      id: c.id,
      body: (
        <>
          <div class="row">
            <b>{time(c.start)}</b>
            <span>{c.end === null ? 'Running' : elapsed(c.end - c.start)}</span>
            <button onClick={() => edit(c)}>Edit contraction</button>
          </div>
        </>
      ),
    })),
    ...state.events.map((e) => ({
      at: e.at,
      id: e.id,
      body: (
        <>
          <b>{time(e.at)}</b>
          <p>{eventText(e)}</p>
          <button onClick={() => onEvent(e)}>Edit event</button>
        </>
      ),
    })),
  ].sort((a, b) => b.at - a.at)
  return (
    <>
      {!items.length && <p>Your first entry will appear here.</p>}
      {items.map((item) => (
        <article key={item.id}>
          <small>{new Date(item.at).toLocaleDateString()}</small>
          {item.body}
        </article>
      ))}
    </>
  )
}
export function Recent({
  rows,
  now,
  interval,
}: {
  rows: Contraction[]
  now: number
  interval: number
}) {
  const sorted = [...rows].sort((a, b) => b.start - a.start)
  if (!rows.length) return null
  return (
    <table>
      <caption>
        Last {Math.min(4, rows.length)}{' '}
        {rows.length === 1 ? 'contraction' : 'contractions'}, newest first.
        {rows.length > 1 &&
          ' The line on each gap bar marks ' +
            interval +
            (interval === 1 ? ' minute.' : ' minutes.')}
      </caption>
      <thead>
        <tr>
          <th>Started</th>
          <th>Length</th>
          <th>Gap</th>
        </tr>
      </thead>
      <tbody>
        {sorted.slice(0, 4).map((c, i) => {
          const gap = sorted[i + 1] ? c.start - sorted[i + 1].start : null
          return (
            <tr key={c.id}>
              <td>{time(c.start)}</td>
              <td>{elapsed((c.end ?? now) - c.start)}</td>
              <td>
                {gap === null ? 'N/A' : elapsed(gap)}{' '}
                {gap !== null && (
                  <span class="gapbar" aria-hidden="true">
                    <i
                      style={{
                        width:
                          Math.min(100, (gap / (interval * 150000)) * 100) +
                          '%',
                      }}
                    />
                  </span>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
