import { expect, test } from 'vitest'
import { initialState } from '../src/model'
import {
  chartPoints,
  hourChart,
  nightChart,
  patternBar,
  reportRows,
  trendChart,
} from '../src/chart'

const m = 60000
function fixture(starts: number[], now = 60) {
  const state = initialState()
  starts.forEach((t, i) =>
    state.contractions.push({
      id: String(i),
      start: t * m,
      end: (t + 1) * m,
      edited: false,
    }),
  )
  return { ...state, at: now * m }
}
function humps(svg: string) {
  return Array.from(svg.matchAll(/class="hump" d="([^"]+)"/g), (match) =>
    [...match[1].matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map(([, x, y]) => [
      Number(x),
      Number(y),
    ]),
  )
}
test.each([4, 5, 6] as const)(
  'one-minute boxes with bold lines every %i minutes across rows',
  (interval) => {
    const data = fixture([0])
    data.settings.chartMinutes = interval
    const hour = hourChart(data)
    expect(hour.match(/class="grid"/g)).toHaveLength(63)
    expect(hour).toContain('1 min per box')
    for (const [svg, span] of [
      [hour, 20],
      [nightChart(data), 30],
      [reportRows(data).svg, 30],
    ] as const) {
      const grid = [
        ...svg.matchAll(
          /class="grid" data-minute="(\d+)" data-bold="(true|false)"/g,
        ),
      ]
      expect(grid.length).toBeGreaterThanOrEqual(span + 1)
      grid.forEach(([, offset, bold], index) => {
        const minute = index - Math.floor(index / (span + 1))
        expect(Number(offset)).toBe(minute)
        expect(bold).toBe(String(minute % interval === 0))
      })
    }
    expect(trendChart(data)).toContain('>4 min<')
  },
)
test('fixed-height bodies track exact taps, independently of duration and rating', () => {
  const data = fixture([1, 5])
  data.contractions[0].rating = 'very strong'
  data.contractions[1].end = 5.5 * m
  for (const [svg, h] of [
    [hourChart(data), 14],
    [nightChart(data), 11],
    [reportRows(data).svg, 6.5],
  ] as const) {
    const shapes = humps(svg)
    expect(shapes).toHaveLength(2)
    shapes.forEach((shape, i) => {
      expect(shape.at(-1)![0] - shape[0][0]).toBeCloseTo((i ? 0.5 : 1) * 10.4)
      expect(shape[0][1] - Math.min(...shape.map(([, y]) => y))).toBeCloseTo(h)
    })
  }
})
test('row folds clip a single hump without restarting its curve', () => {
  const [left, right] = humps(hourChart(fixture([19.5])))
  expect(left.at(-1)![0] - left[0][0]).toBeCloseTo(5.2)
  expect(right.at(-1)![0] - right[0][0]).toBeCloseTo(5.2)
  expect(left[0][1] - left.at(-1)![1]).toBe(14)
  expect(right.at(-1)![1] - right[0][1]).toBe(14)
})
test('open edge stops exactly at now without a closing stroke, future taps hidden', () => {
  const data = fixture([59.5, 61])
  data.contractions[0].end = null
  const svg = hourChart(data)
  expect(humps(svg)).toHaveLength(0)
  expect(svg).toContain('d="M244.8 98V84H250"')
  expect(trendChart(data)).toContain('in progress')
})
test('logging gaps have no baseline or joining trend and reset rolling statistics', () => {
  const data = fixture(
    [...Array.from({ length: 16 }, (_, i) => i * 4), 151, 155],
    156,
  )
  expect(chartPoints(data)[15].logging).toBe(true)
  expect(nightChart(data)).toContain('No taps for 1 h 30 min')
  expect(hourChart(data).match(/class="rest"/g)).toHaveLength(1)
  const trend = trendChart(data)
  expect(trend.match(/class="median"/g)).toHaveLength(2)
  expect(trend.match(/class="gap-dot"/g)).toHaveLength(16)
})
test('missed taps have a dotted rest, ring, and no gap dot', () => {
  const data = fixture([0, 4, 8, 12, 16, 20, 29])
  expect(hourChart(data)).toContain('>?<')
  expect(trendChart(data).match(/class="gap-dot"/g)).toHaveLength(5)
  expect(trendChart(data)).toContain('possible missed tap')
})
test('rule wash follows verdict and switches off preterm', () => {
  const data = fixture(
    Array.from({ length: 16 }, (_, i) => i * 4),
    61,
  )
  expect(hourChart(data)).toContain('class="wash"')
  expect(patternBar(data)).toContain('4-1-1')
  data.settings.dueDate = '1970-04-01'
  expect(hourChart(data)).not.toContain('class="wash"')
})
test('escaping protects SVG attributes and event titles, even for an empty session', () => {
  const data = fixture([])
  data.events.push({
    id: 'x',
    type: 'note',
    at: m,
    detail: '</title><script>"&',
  })
  for (const chart of [hourChart, nightChart, trendChart, patternBar]) {
    expect(chart(data)).toContain('aria-label=')
    expect(chart(data)).not.toMatch(/NaN|Infinity|<script>/)
  }
  expect(hourChart(data)).toContain('&lt;script&gt;')
})
test('report ends with newest twelve hours', () => {
  const rows = reportRows(fixture([0, 840], 841))
  expect(rows.height).toBeCloseTo(273.6)
  expect(rows.start).toBe(121 * m)
  expect(humps(rows.svg)).toHaveLength(1)
})
test('timestamps beyond snapshot do not disclose a future end or rating', () => {
  const data = fixture([59.5])
  data.contractions[0].rating = 'strong'
  expect(hourChart(data)).toContain('class="open"')
  expect(trendChart(data)).not.toContain('strong')
})
test('alert markers have a label and notes stay in titles', () => {
  const data = fixture([0, 20])
  data.events.push(
    { id: 'w', type: 'waters', at: 6 * m, detail: '' },
    { id: 'n', type: 'note', at: 7 * m, detail: 'Hi' },
  )
  for (const chart of [hourChart, trendChart, nightChart]) {
    const svg = chart(data)
    expect(svg).toContain('>Waters broke ')
    expect(svg).toContain('<title>Note, Hi</title>')
  }
})
test('gold wash cannot span a break into later rows', () => {
  const data = fixture(
    [...Array.from({ length: 16 }, (_, i) => i * 4), 151, 155],
    156,
  )
  expect(nightChart(data)).not.toContain('width="-')
})
