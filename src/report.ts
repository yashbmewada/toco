import { chartSpacing } from './model'
import type { Snapshot } from './codec'
import { chartPoints, reportRows } from './chart'
import { evaluate, phaseChanges, phaseName } from './rules'
import { eventText } from './guidance'
const minute = 60000
const time = (t: number) =>
  new Date(t)
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    .toLowerCase()
const minutes = (n: number) =>
  String(Math.round(n / 30000) / 2).replace('.5', '½')
const seconds = (n: number) => String(Math.round(n / 5000) * 5)
function summary(data: Snapshot) {
  const { at, contractions, events, settings } = data
  const clock = { now: () => at }
  const v = evaluate(contractions, events, settings, clock)
  const { interval, duration, sustain } = settings.rule
  const rule = [interval, duration, sustain / 60].join('-')
  const changes = phaseChanges(contractions, settings, clock)
  const since = changes.at(-1)?.at
  const verdict = v.meets ? 'Meets your ' + rule + ' rule' : phaseName[v.phase]
  const flags = events
    .filter((e) => v.reasons.includes(e.type))
    .map((e) => eventText(e) + ' at ' + time(e.at))
  if (v.reasons.includes('longContraction'))
    flags.push('Contraction over 2 minutes')
  if (v.reasons.includes('sixStarts'))
    flags.push('Six or more starts in ten minutes')
  if (v.reasons.includes('preterm'))
    flags.push('Regular contractions before 37 weeks')
  if (v.action !== 'none')
    flags.unshift(
      v.action === 'emergency'
        ? 'Call emergency services now'
        : v.action === 'go'
          ? 'Go in now'
          : 'Call labor and delivery now',
    )
  const rows = chartPoints(data).filter((p) => p.c.start >= at - 60 * minute)
  const gaps = rows
    .slice(1)
    .flatMap((p) =>
      p.gap !== null && !p.missed && p.gap < 45 * minute ? [p.gap] : [],
    )
  const lengths = rows.flatMap((p) =>
    p.c.end === null ? [] : [p.c.end - p.c.start],
  )
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length
  const spread =
    Math.sqrt(gaps.reduce((sum, g) => sum + (g - mean) ** 2, 0) / gaps.length) /
    mean
  function stat(values: number[], format: (v: number) => string, unit: string) {
    if (!values.length) return ['N/A', '']
    const sorted = [...values].sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    const median =
      sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    return [
      format(median) + ' ' + unit,
      format(sorted[0]) + ' to ' + format(sorted.at(-1)!),
    ]
  }
  const tiles = [
    [
      'Contractions',
      String(rows.length),
      rows.some((p) => p.c.end === null) ? '1 in progress' : '',
    ],
    ['Gap median', ...stat(gaps, minutes, 'min')],
    ['Length median', ...stat(lengths, seconds, 's')],
    [
      'Steadiness',
      rows.length < 6 ? 'N/A' : v.regular ? 'Steady' : 'Uneven',
      Number.isFinite(spread) ? 'Spread ' + Math.round(spread * 100) + '%' : '',
    ],
  ]
  return { flags, verdict, tiles, v, since, rule }
}
export function reportText(data: Snapshot, link: string) {
  const { flags, verdict, tiles, v, since, rule } = summary(data)
  const { interval, duration, sustain } = data.settings.rule
  return [
    'Contraction report, ' + time(data.at),
    ...flags.map((f) => '🟥 ' + f),
    (v.meets ? '🟨 ' : '⬜ ') +
      verdict +
      (since !== undefined ? ' since ' + time(since) : ''),
    '(' +
      rule +
      ': ' +
      interval +
      ' minutes apart or less, ' +
      (duration === 1 ? 'about 1 minute' : duration + ' minutes') +
      ' long, for ' +
      sustain +
      ' minutes)',
    '',
    'Last hour: ' +
      tiles[0][1] +
      ' contractions' +
      (tiles[0][2] ? ', ' + tiles[0][2] : ''),
    ...tiles
      .slice(1)
      .map(
        ([key, value, range]) =>
          key + ': ' + value + (range ? ' (' + range + ')' : ''),
      ),
    '',
    'Night: ' +
      data.contractions.length +
      ' contractions' +
      (v.onset !== null ? ' since ' + time(v.onset) : '') +
      '.',
    ...v.loggingGaps.map(
      (g) => 'No taps from ' + time(g.start) + ' to ' + time(g.end) + '.',
    ),
    'Times are from taps.',
    'See the log: ' + link,
  ].join('\n')
}
function text(x: number, y: number, str: string, size = 30, weight = 400) {
  const safe = str
    .replace(/[\x00-\x1f]/g, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
  return (
    '<text x="' +
    x +
    '" y="' +
    y +
    '" style="font:' +
    weight +
    ' ' +
    size +
    'px system-ui,sans-serif;fill:#1d2a23">' +
    safe +
    '</text>'
  )
}
export function reportSvg(data: Snapshot) {
  const { flags, verdict, tiles, v, since } = summary(data)
  const rows = reportRows(data)
  const previous = data.contractions.filter((c) => c.start < rows.start)
  const title = flags[0] || verdict
  let body =
    text(
      42,
      65,
      data.settings.firstName.slice(0, 24) + "'s contractions",
      44,
      700,
    ) +
    text(
      42,
      116,
      new Date(data.at).toLocaleDateString() + ' at ' + time(data.at),
      32,
    )
  body +=
    '<rect x="32" y="146" width="1016" height="142" rx="32" fill="' +
    (flags.length ? '#f5d9cf' : v.meets ? '#f4c25b' : '#cfdcc6') +
    '"/>'
  body +=
    text(62, 207, title, 44, 700) +
    text(
      62,
      258,
      flags.length
        ? verdict
        : since !== undefined
          ? 'Since ' + time(since)
          : 'Times from taps',
      31,
    )
  flags
    .slice(1, 3)
    .forEach(
      (flag, i) => (body += text(42, 331 + i * 37, flag.slice(0, 51), 29)),
    )
  body += text(42, 414, 'Last hour', 32, 700)
  tiles.forEach(([label, value, detail], i) => {
    const x = 36 + 254 * i
    body +=
      '<rect x="' +
      x +
      '" y="430" width="240" height="132" rx="18" fill="#fffefa"/>'
    body +=
      text(x + 12, 464, label, 26) +
      text(x + 12, 507, value, 34, 700) +
      text(x + 12, 544, detail, 25)
  })
  body += text(
    42,
    606,
    `The night     1 min per box, bold every ${chartSpacing(data.settings)} min`,
    30,
    600,
  )
  body += '<g transform="translate(0 624) scale(3)">' + rows.svg + '</g>'
  body += text(
    42,
    1476,
    previous.length
      ? 'Plus ' + previous.length + ' earlier contractions in the link.'
      : 'Gold: rule met. Stripes: no taps. Diamonds: alerts.',
    26,
  )
  const points = chartPoints(data).slice(-10).reverse()
  ;[
    ['Last 10', 'Gap', 'Lasted', 'Felt'],
    ...points.map(({ c, gap }) => [
      time(c.start),
      gap === null || gap >= 45 * minute ? 'N/A' : minutes(gap) + ' min',
      c.end === null ? 'Running' : seconds(c.end - c.start) + ' s',
      c.rating || 'N/A',
    ]),
  ].forEach((row, i) =>
    row.forEach(
      (val, j) =>
        (body += text(42 + j * 250, 1522 + i * 31, val, 28, i ? 400 : 700)),
    ),
  )
  body += text(
    42,
    1886,
    'Gaps are start to start. Lengths rounded to 5 seconds. See link for full log.',
    25,
  )
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920"><rect width="1080" height="1920" fill="#f1f3ee"/>' +
    body +
    '</svg>'
  )
}
export async function reportFile(data: Snapshot) {
  const image = new Image()
  const url = URL.createObjectURL(
    new Blob([reportSvg(data)], { type: 'image/svg+xml' }),
  )
  try {
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 1080
    canvas.height = 1920
    canvas.getContext('2d')!.drawImage(image, 0, 0)
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(Error('PNG failed'))),
        'image/png',
      ),
    )
    return new File([blob], 'toco.png', { type: 'image/png' })
  } finally {
    URL.revokeObjectURL(url)
  }
}
