import { it, expect } from 'vitest'
import active from './scenarios/rule-met'
import { reportText, reportSvg } from '../src/report'
import { initialState } from '../src/model'
it('reports the golden 4-1-1 hour and escapes text for SVG', () => {
  const data = {
    ...active,
    at: active.now,
    settings: {
      ...initialState().settings,
      firstName: 'A < B',
      dueDate: active.dueDate,
    },
  }
  const text = reportText(data, 'https://example.org/')
  for (const phrase of [
    '🟨 Meets your 4-1-1 rule',
    '15 contractions',
    '4 min',
    '45 s',
    'https://example.org/',
  ])
    expect(text).toContain(phrase)
  expect(reportSvg(data)).toContain('A &lt; B')
})

it('keeps the configured emergency number private in both reports', () => {
  const data = {
    ...active,
    at: active.now,
    settings: {
      ...initialState().settings,
      emergencyNumber: '112',
      dueDate: active.dueDate,
    },
    events: [{ id: '1', at: active.now, type: 'heavyBleeding' as const }],
  }
  for (const report of [reportText(data, ''), reportSvg(data)]) {
    expect(report).toContain('Call emergency services now')
    expect(report).not.toMatch(/Call (911|112)/)
  }
})
