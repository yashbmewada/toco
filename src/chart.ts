import type { Snapshot as Data } from './codec'
import { chartSpacing, type Contraction, type LaborEvent } from './model'
import { evaluate, phaseName } from './rules'
import { eventText, eventLabels } from './guidance'

const m = 60_000
const ink = 'var(--ink,#1d2a23)',
  muted = 'var(--chart-muted,#55665c)',
  gold = 'var(--chart-gold,#996000)',
  alert = 'var(--chart-alert,#b13128)'
const n = (v: number) => +v.toFixed(5)
function esc(value: string) {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
function clock(at: number, short = false) {
  const d = new Date(at)
  return (
    (d.getHours() % 12 || 12) +
    ':' +
    String(d.getMinutes()).padStart(2, '0') +
    (short ? '' : d.getHours() < 12 ? ' am' : ' pm')
  )
}
function duration(ms: number) {
  const s = Math.round(ms / 5000) * 5
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}
function noTaps(ms: number) {
  const mins = Math.round(ms / m)
  return (
    'No taps for ' +
    (mins >= 60 ? Math.floor(mins / 60) + ' h ' : '') +
    (mins % 60 ? (mins % 60) + ' min' : '')
  )
}
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  return (
    (sorted[Math.floor((values.length - 1) / 2)] +
      sorted[Math.floor(values.length / 2)]) /
    2
  )
}
function ruleName({ settings: { rule } }: Data) {
  return [rule.interval, rule.duration, n(rule.sustain / 60)].join('-')
}
export function chartPoints({ contractions, settings, at }: Data) {
  const rows = contractions
    .filter((c) => c.start <= at)
    .map((c) =>
      c.end !== null && c.end > at ? { ...c, end: null, rating: undefined } : c,
    )
    .sort((a, b) => a.start - b.start)
  const gaps: number[] = []
  let priorBreak = false
  return rows.map((c, i) => {
    const window = rows
      .slice(0, i + 1)
      .filter((row) => row.start >= c.start - settings.rule.sustain * m)
    const { meets, regular, phase } = evaluate(window, [], settings, {
      now: () => c.start,
    })
    const gap = i && !priorBreak ? c.start - rows[i - 1].start : null
    const missed = gap !== null && gaps.length > 0 && gap > 2 * median(gaps)
    if (gap !== null && !missed) gaps.push(gap)
    const until = rows[i + 1]?.start ?? at
    const logging = c.end !== null && until - c.end >= 45 * m
    priorBreak = logging
    if (logging) gaps.length = 0
    return {
      c,
      phase,
      regular,
      meets,
      gap,
      missed,
      logging,
      until,
      judged: window.length >= 6 && phase !== 'preterm',
    }
  })
}
type Point = ReturnType<typeof chartPoints>[number]
function summary(data: Data, points: Point[], title: string) {
  const rows = points.filter(
    (p) => title !== 'Last hour' || p.c.start >= data.at - 60 * m,
  )
  const gaps = rows
    .slice(1)
    .flatMap((p) => (p.gap && !p.missed ? [p.gap / m] : []))
  const state = evaluate(
    points.map((p) => p.c),
    [],
    data.settings,
    { now: () => data.at },
  )
  return [
    title +
      ', ' +
      rows.length +
      ' contraction' +
      (rows.length === 1 ? '' : 's'),
    gaps.length
      ? Math.floor(Math.min(...gaps) * 2) / 2 +
        ' to ' +
        Math.ceil(Math.max(...gaps) * 2) / 2 +
        ' minutes apart'
      : '',
    rows.some((p) => p.c.end === null) ? 'One in progress' : '',
    state.length === null
      ? ''
      : 'About ' +
        Math.round(state.length / 5000) * 5 +
        ' seconds each in the current window',
    ...data.events
      .filter(
        (e) =>
          e.at <= data.at &&
          (title !== 'Last hour' || e.at >= data.at - 60 * m) &&
          e.type !== 'note',
      )
      .map((e) => eventLabels[e.type] + ' at ' + clock(e.at)),
    state.meets ? 'Meets ' + ruleName(data) : phaseName[state.phase],
    ...points
      .filter(
        (p) =>
          p.logging && (title !== 'Last hour' || p.until > data.at - 60 * m),
      )
      .map((p) => noTaps(p.until - p.c.end!)),
    'Times from taps, not a monitor',
  ]
    .filter(Boolean)
    .join('. ')
}
function text(
  x: number,
  y: number,
  value: string,
  anchor = 'middle',
  size = 10,
  color = ink,
) {
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" style="font-family:Gabarito,system-ui,sans-serif;font-size:${size}px;fill:${color}">${esc(value)}</text>`
}
function box(
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  extra = '',
) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}" ${extra}/>`
}
function path(d: string, color: string, width = 1, extra = '') {
  return `<path d="${d}" stroke="${color}" stroke-width="${width}" fill="none" ${extra}/>`
}
function frame(
  id: string,
  w: number,
  h: number,
  label: string,
  content: string,
) {
  const dimensions =
    id === 'report' ? `width="${w}" height="${h}"` : 'width="100%"'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" ${dimensions} role="img" aria-label="${esc(label)}"><defs><pattern id="toco-${id}" patternUnits="userSpaceOnUse" width="5" height="5">${path('M0 5L5 0', muted, 1, 'opacity=".45"')}</pattern></defs>${content}</svg>`
}
function marker(
  e: LaborEvent,
  x: number,
  y: number,
  h: number,
  right: number,
  settings: Data['settings'],
  compact = false,
) {
  const flag =
    evaluate([], [e], settings, { now: () => e.at }).action !== 'none'
  const label =
    (e.type === 'fever'
      ? 'Fever'
      : e.type === 'constantPain'
        ? 'Constant pain'
        : eventLabels[e.type]) +
    ' ' +
    clock(e.at)
  const anchor = x > right / 2 ? 'end' : 'start'
  return (
    '<g><title>' +
    esc(eventText(e)) +
    '</title>' +
    path(`M${x} ${y}v${h}`, flag ? alert : muted, flag ? 2 : 1) +
    (flag
      ? `<path fill="${alert}" d="M${x} ${y}l4 4-4 4-4-4Z"/>` +
        (compact
          ? ''
          : text(x + (anchor === 'end' ? -6 : 6), y + 8, label, anchor, 9))
      : '') +
    '</g>'
  )
}

// Sample in contraction time so a row break clips the body without restarting it.
function hump(
  c: Contraction,
  x: (time: number) => number,
  start: number,
  end: number,
  y: number,
  h: number,
  color: string,
) {
  const left = x(start),
    right = x(end)
  const style = `fill="${start === c.start && end === c.end ? color : 'none'}" fill-opacity=".22" stroke="${color}" stroke-width="1.75"`
  if (c.end === null) {
    const d =
      (c.start === start ? `M${left} ${y}V${y - h}` : `M${left} ${y - h}`) +
      `H${right}`
    return (
      box(left, y - h, right - left, h, color, 'opacity=".22"') +
      path(d, color, 1.75, 'class="open"')
    )
  }
  const samples = Array.from(
    { length: 21 },
    (_, i) => start + ((end - start) * i) / 20,
  )
  const peak = (c.start + c.end) / 2
  if (peak > start && peak < end) samples.push(peak)
  const d = samples
    .sort((a, b) => a - b)
    .map((at, i) => {
      const p = (at - c.start) / (c.end! - c.start)
      return (
        (i ? 'L' : 'M') + x(at) + ' ' + n(y - h * Math.sin(Math.PI * p) ** 0.55)
      )
    })
    .join('')
  return (
    `<path class="hump" d="${d}" ${style}/>` +
    (start !== c.start || end !== c.end
      ? `<path d="${d}V${y}H${left}Z" fill="${color}" opacity=".22"/>`
      : '')
  )
}

function drawRows(data: Data, kind: 'hour' | 'night' | 'report') {
  const points = chartPoints(data),
    { at } = data
  const hour = kind === 'hour',
    compact = kind === 'report'
  const first = Math.min(
    points[0]?.c.start ?? at,
    ...data.events.map((e) => e.at),
  )
  // Cap empty paper for stale imports and untrusted snapshot dates.
  const aligned = Math.floor(first / (30 * m)) * 30 * m
  const clipped = !hour && !compact && at - aligned > 7 * 24 * 60 * m
  const start = hour
    ? at - 60 * m
    : compact
      ? Math.max(aligned, at - 720 * m)
      : clipped
        ? at - 7 * 24 * 60 * m
        : aligned
  const span = (hour ? 20 : 30) * m
  const rows = Math.max(1, Math.ceil((at - start) / span))
  const step = hour ? 36 : compact ? 11.4 : 24
  const top = hour || compact ? 0 : clipped ? 36 : 18
  const height = n(top + rows * step + (hour ? 18 : 0))
  const width = hour ? 254 : 360
  const left = 42,
    right = hour ? 250 : 354
  const interval = chartSpacing(data.settings)
  const latest = [...points].reverse().find((p) => p.c.end !== null)
  const met =
    hour &&
    evaluate(data.contractions, [], data.settings, { now: () => at }).meets
  let out = met ? box(left, 0, 208, 108, gold, 'class="wash" opacity=".1"') : ''
  if (clipped)
    out += text(
      180,
      10,
      'Last seven days shown. See the table for earlier taps.',
    )
  let labelled: Point | undefined
  for (let i = 0; i < rows; i++) {
    const a = start + i * span,
      b = a + span
    const y = n(top + i * step),
      base = n(y + (hour ? 26 : compact ? 9 : 20))
    const x = (t: number) => n(left + ((t - a) / m) * 10.4)
    const label = clock(a, hour)
      .replace(':00 ', ' ')
      .replace(/([ap])m$/, '$1')
    out += text(left - 5, base, label, 'end', hour ? 10 : 9, muted)
    for (let j = 0; j <= span / m; j++) {
      const minute = i * (span / m) + j
      const bold = minute % interval === 0
      const xx = x(a + j * m)
      out += path(
        `M${xx} ${y + 1}v${step - 2}`,
        muted,
        bold ? 1.25 : 0.5,
        `class="grid" data-minute="${minute}" data-bold="${bold}" opacity="${bold ? '.68' : '.25'}"`,
      )
      if (!i && !hour && !compact && bold && xx < right)
        out += text(xx, top - 7, j ? '+' + j : '0 min', 'middle', 9, muted)
    }
    for (const [index, p] of points.entries()) {
      const { c, until, logging } = p
      if (c.start >= b || until <= a) continue
      const color = (hour ? met : p.meets) ? gold : ink
      const end = c.end ?? at
      const l = Math.max(a, c.start),
        r = Math.min(end, b, at)
      if (!hour && p.meets && (!logging || end > a))
        out += box(
          x(l),
          y,
          x(Math.min(logging ? end : until, b)) - x(l),
          step,
          gold,
          'opacity=".1"',
        )
      if (r > l) {
        out += hump(c, x, l, r, base, hour ? 14 : compact ? 6.5 : 11, color)
        if (hour && latest === p && r === end)
          out += text(
            Math.min(right - 10, (x(l) + x(r)) / 2),
            base - 16,
            duration(end - c.start),
            'middle',
            9,
            muted,
          )
      }
      const from = x(Math.max(a, end)),
        to = x(Math.min(b, until))
      if (to <= from) continue
      if (logging) {
        out += box(from, y, to - from, step, `url(#toco-${kind})`)
        if (labelled !== p && to - from >= 118 && !compact) {
          out += text(
            (from + to) / 2,
            y + step / 2 + 3,
            noTaps(until - end),
            'middle',
            10,
          )
          labelled = p
        }
      } else {
        const next = points[index + 1]
        out += path(
          `M${from} ${base}H${to}`,
          color,
          1.75,
          'class="rest"' + (next?.missed ? ' stroke-dasharray="1 3"' : ''),
        )
        const mid = (end + until) / 2
        if (mid >= a && mid < b) {
          if (next?.missed) out += text(x(mid), base - 2, '?', 'middle', 9)
          else if (hour && next && next === latest)
            out += text(
              Math.min(right - 20, Math.max(left + 20, x(mid))),
              base + 9,
              'rest ' + duration(until - end),
              'middle',
              8,
              muted,
            )
        }
      }
    }
    for (const e of data.events)
      if (e.at >= a && e.at <= at && (e.at < b || i === rows - 1))
        out += marker(e, x(e.at), y, step, right, data.settings, compact)
    if (i === rows - 1) out += path(`M${x(at)} ${y}v${step}`, muted)
  }
  if (hour)
    out += text(
      left,
      122,
      `1 min per box, bold every ${interval} min`,
      'start',
      10,
      muted,
    )
  return {
    svg: frame(
      kind,
      width,
      height,
      summary(data, points, hour ? 'Last hour' : 'Night in 30-minute rows'),
      out,
    ),
    height,
    start,
  }
}
export const hourChart = (data: Data) => drawRows(data, 'hour').svg
export const nightChart = (data: Data) => drawRows(data, 'night').svg
export const reportRows = (data: Data) => drawRows(data, 'report')

function lane(
  points: Point[],
  x: (t: number) => number,
  y: number,
  data: Data,
  id: string,
) {
  let out = ''
  let run: { left: number; right: number; state: string } | undefined
  const runs = []
  for (const p of points) {
    const state = p.meets
      ? 'met'
      : !p.judged
        ? ''
        : p.regular
          ? 'regular'
          : 'irregular'
    const left = x(p.c.start),
      right = x(p.logging ? p.c.end! : p.until)
    if (run && run.state === state && run.right === left) run.right = right
    else {
      run = { state, left, right }
      runs.push(run)
    }
    if (p.logging)
      out += box(right, y, x(p.until) - right, 10, `url(#toco-${id})`)
  }
  for (const { left, right, state } of runs) {
    const w = right - left
    if (state === 'met') {
      if (id === 'trend')
        out += box(left, y + 10, w, 256, gold, 'opacity=".08"')
      out += box(left, y, w, 10, gold)
      if (w >= ruleName(data).length * 5)
        out += text(
          (left + right) / 2,
          y + 8,
          ruleName(data),
          'middle',
          9,
          'var(--paper,#fffefa)',
        )
    } else if (state === 'regular')
      out += box(left, y, w, 10, 'none', `stroke="${ink}" stroke-width="1.5"`)
    else if (state) out += path(`M${left} ${y + 5}H${right}`, muted, 2)
  }
  return out
}
export function patternBar(data: Data) {
  const points = chartPoints(data),
    start = points[0]?.c.start ?? data.at
  const x = (t: number) =>
    2 + (356 * (t - start)) / Math.max(1, data.at - start)
  return frame(
    'pattern',
    360,
    32,
    summary(data, points, 'Pattern'),
    lane(points, x, 2, data, 'pattern') +
      text(2, 27, clock(start), 'start') +
      text(358, 27, clock(data.at), 'end'),
  )
}

function rolling(
  points: Point[],
  x: (t: number) => number,
  y: (v: number) => number,
  gap: boolean,
) {
  let out = ''
  let values: number[] = []
  let line: string[] = [],
    high: string[] = [],
    low: string[] = []
  function flush() {
    if (line.length > 1) {
      if (gap)
        out += `<path d="M${high.join('L')}L${low.reverse().join('L')}Z" fill="${ink}" opacity=".13"/>`
      out += path('M' + line.join('L'), ink, 2, 'class="median"')
    }
    values = []
    line = []
    high = []
    low = []
  }
  for (const p of points) {
    const value = gap
      ? p.gap === null || p.missed || p.gap >= 45 * m
        ? null
        : p.gap / m
      : p.c.end === null
        ? null
        : (p.c.end - p.c.start) / 1000
    if (value !== null) {
      values.push(value)
      if (values.length > 6) values.shift()
      if (values.length === 6) {
        const xx = x(p.c.start) + ' '
        line.push(xx + y(median(values)))
        high.push(xx + y(Math.max(...values)))
        low.push(xx + y(Math.min(...values)))
      }
    }
    if (p.logging) flush()
  }
  flush()
  return out
}
export function trendChart(data: Data) {
  const points = chartPoints(data)
  const start = Math.min(
    points[0]?.c.start ?? data.at,
    ...data.events.map((e) => e.at),
  )
  const span = Math.max(1, data.at - start)
  const x = (t: number) => n(42 + (310 * (t - start)) / span)
  const gapY = (v: number) => n(137 - 4 * Math.min(20, v))
  const lenY = (v: number) => n(247 - (80 * Math.min(120, v)) / 120)
  const { interval, duration: minutes } = data.settings.rule
  let out = lane(points, x, 20, data, 'trend')
  out += text(42, 47, 'Minutes between starts', 'start', 11)
  out += text(42, 157, 'Seconds each lasted', 'start', 11)
  out += text(42, 265, "Parent's rating", 'start', 11)
  function reference(y: number, label: string, dashed = false) {
    return (
      text(37, y + 3, label, 'end', 9, muted) +
      path(
        'M42 ' + y + 'H352',
        muted,
        dashed ? 1.5 : 0.6,
        dashed ? 'stroke-dasharray="4 4"' : 'opacity=".3"',
      )
    )
  }
  out +=
    reference(137, '0') +
    reference(57, '20') +
    reference(gapY(interval), interval + ' min', true)
  out += reference(247, '0') + reference(167, '120 s', true)
  if (minutes < 2)
    out += reference(lenY(minutes * 60), n(minutes * 60) + ' s', true)
  out += rolling(points, x, gapY, true) + rolling(points, x, lenY, false)
  for (const p of points) {
    const { c, gap, missed } = p
    const xx = x(c.start),
      seconds = ((c.end ?? data.at) - c.start) / 1000
    const tip = [
      clock(c.start),
      c.end === null ? 'in progress' : duration(seconds * 1000) + ' long',
      gap === null ? '' : duration(gap) + ' apart',
      missed ? 'possible missed tap' : '',
      c.rating || 'unrated',
      phaseName[p.phase],
    ]
      .filter(Boolean)
      .join(', ')
    out += `<g data-x="${xx}" data-tip="${esc(tip)}"><title>${esc(tip)}</title>`
    if (gap !== null && gap < 45 * m) {
      const yy = gapY(gap / m)
      if (missed)
        out +=
          `<circle cx="${xx}" cy="${yy}" r="3.5" fill="none" stroke="${ink}" stroke-width="1.5"/>` +
          text(xx, yy - 5, '?')
      else
        out += `<circle class="gap-dot" cx="${xx}" cy="${yy}" r="2" fill="${muted}"/>`
      if (gap > 20 * m) out += path(`M${xx - 3} 57l3-3 3 3`, ink)
    }
    out +=
      c.end === null
        ? `<circle cx="${x(data.at)}" cy="${lenY(seconds)}" r="3.5" stroke="${ink}" fill="none"/>`
        : `<circle cx="${xx}" cy="${lenY(seconds)}" r="2" fill="${seconds > 120 ? alert : muted}"/>`
    out += c.rating
      ? path(
          `M${xx} 286v-${c.rating === 'mild' ? 6 : c.rating === 'strong' ? 12 : 18}`,
          ink,
          1.25,
        )
      : `<circle cx="${xx}" cy="285" r="1.5" fill="${muted}"/>`
    out += '</g>'
  }
  for (const e of data.events)
    if (e.at <= data.at) out += marker(e, x(e.at), 4, 282, 352, data.settings)
  for (let i = 0; i <= 4; i++)
    out += text(
      42 + (310 * i) / 4,
      301,
      clock(start + (i * span) / 4),
      i === 4 ? 'end' : i === 0 ? 'start' : 'middle',
      9,
      muted,
    )
  out +=
    path('M' + x(data.at) + ' 16V286', muted) +
    text(352, 12, 'now ' + clock(data.at), 'end')
  out += `<line data-cursor="" y1="20" y2="286" opacity="0" stroke="${ink}"/>`
  return frame('trend', 360, 306, summary(data, points, 'Trends'), out)
}
