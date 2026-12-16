import { useMemo, useRef, useState } from 'preact/hooks'
import {
  hourChart,
  trendChart,
  nightChart,
  patternBar,
  chartPoints,
} from '../chart'
import { type Snapshot } from '../codec'
import { eventText } from '../guidance'
import { Recent, elapsed, time } from './History'
import { phaseName } from '../rules'

export function Hour({ data }: { data: Snapshot }) {
  return (
    <section>
      <h3>Last hour</h3>
      <div
        class="chart"
        dangerouslySetInnerHTML={{ __html: hourChart(data) }}
      />
      <p>
        Width shows how long each contraction lasted. A question mark marks a
        possible missed tap.
      </p>
    </section>
  )
}
function Trend({ data }: { data: Snapshot }) {
  const chart = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState('')
  const index = useRef(-1)
  const html = useMemo(() => trendChart(data), [data])
  function select(position: number, relative = false) {
    const root = chart.current
    if (!root) return
    const points = Array.from(
      root.querySelectorAll<SVGElement>('[data-tip][data-x]'),
    )
    if (!points.length) return
    if (relative)
      index.current = Math.max(
        0,
        Math.min(points.length - 1, index.current + position),
      )
    else {
      const svg = root.querySelector('svg')!
      const x = new DOMPoint(position, 0).matrixTransform(
        svg.getScreenCTM()!.inverse(),
      ).x
      index.current = points.reduce(
        (best, p, i) =>
          Math.abs(Number(p.dataset.x) - x) <
          Math.abs(Number(points[best].dataset.x) - x)
            ? i
            : best,
        0,
      )
    }
    const point = points[index.current]
    setTip(point.dataset.tip || '')
    const cursor = root.querySelector('[data-cursor]')
    for (const attr of ['x1', 'x2'])
      cursor?.setAttribute(attr, point.dataset.x!)
    cursor?.setAttribute('opacity', '1')
  }
  return (
    <>
      <div
        ref={chart}
        class="chart"
        tabIndex={0}
        aria-label="Trends. Use left and right arrows for details."
        onKeyDown={(e) => {
          if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
            e.preventDefault()
            select(e.key === 'ArrowRight' ? 1 : -1, true)
          }
        }}
        onPointerMove={(e) => select(e.clientX)}
        onClick={(e) => select(e.clientX)}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      <p aria-live="polite">{tip}</p>
    </>
  )
}
export function Charts({ data }: { data: Snapshot }) {
  return (
    <>
      <h3>Tonight</h3>
      <div
        class="chart"
        dangerouslySetInnerHTML={{ __html: patternBar(data) }}
      />
      <Hour data={data} />
      <Recent
        rows={data.contractions}
        interval={data.settings.rule.interval}
        now={data.at}
      />
      <details>
        <summary>Trends</summary>
        <Trend data={data} />
      </details>
      <details>
        <summary>Whole night in 30-minute rows</summary>
        <div
          class="chart"
          dangerouslySetInnerHTML={{ __html: nightChart(data) }}
        />
      </details>
      <details>
        <summary>All contractions and events</summary>
        {data.events.map((e) => (
          <p>
            {time(e.at)} {eventText(e)}
          </p>
        ))}
        <div class="scroll">
          <table>
            <thead>
              <tr>
                {['Started', 'Gap', 'Length', 'Felt', 'Pattern'].map((t) => (
                  <th>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {chartPoints(data)
                .reverse()
                .map(({ c, gap, phase, missed }) => (
                  <tr>
                    <td>{time(c.start)}</td>
                    <td>
                      {gap === null ? 'N/A' : elapsed(gap)}
                      {missed ? '?' : ''}
                    </td>
                    <td>
                      {c.end === null ? 'Running' : elapsed(c.end - c.start)}
                    </td>
                    <td>{c.rating || 'N/A'}</td>
                    <td>{phaseName[phase]}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  )
}
