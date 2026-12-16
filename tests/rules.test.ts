import { expect, it } from 'vitest'
import { evaluate } from '../src/rules'
import { base, minute, series, spaced } from './scenarios/series'
const rule = { interval: 4, duration: 1, sustain: 60 }
const cases = import.meta.glob('./scenarios/*.ts', {
  eager: true,
  import: 'default',
})
for (const [file, scenario] of Object.entries(cases)) {
  if (file.endsWith('/series.ts')) continue
  it(file, () => {
    const { contractions, events, now, dueDate, expected } = scenario as any
    expect(
      evaluate(contractions, events, { rule, dueDate }, { now: () => now }),
    ).toMatchObject(expected)
  })
}
const check = (starts: number[], length = 45, at = 59, overrides = {}) =>
  evaluate(
    series(starts, length),
    [],
    { rule: { ...rule, ...overrides }, dueDate: '2027-02-22' },
    { now: () => base + at * minute },
  )

it('includes exactly 4 minutes and 45 seconds, and honors custom duration', () => {
  expect(check(spaced(15, 4)).meets).toBe(true)
  expect(check(spaced(15, 4), 44.999).phase).toBe('short')
  expect(check(spaced(15, 4.001)).phase).toBe('early')
  expect(check(spaced(15, 4), 89, 59, { duration: 1.5 }).meets).toBe(false)
  expect(check(spaced(15, 4), 90, 59, { duration: 1.5 }).meets).toBe(true)
})
it('includes population CV exactly 0.25 and excludes just above', () => {
  const starts = [0, 7.5, 20, 27.5, 40, 47.5, 60]
  expect(check(starts, 45, 60).regular).toBe(true)
  expect(check([0, 7.49, 20, 27.49, 40, 47.49, 60], 45, 60).regular).toBe(false)
})
it('requires six starts, a 55-minute reach and no gap above 1.5 times median', () => {
  expect(check([0, 14, 28, 42, 56]).regular).toBe(false)
  expect(check([5, 15, 25, 35, 45, 55], 45, 60).regular).toBe(true)
  expect(check([5.01, 15, 25, 35, 45, 55], 45, 60).regular).toBe(false)
  expect(check([0, 10, 20, 30, 40, 55], 45, 56).regular).toBe(true)
  expect(check([0, 10, 20, 30, 40, 55.01], 45, 56).regular).toBe(false)
})

it.each([
  'bleeding',
  'lessMovement',
  'fever',
  'severeHeadache',
  'visionChanges',
  'constantPain',
  'veryUnwell',
  'waters',
])('calls for %s', (type) => {
  expect(
    evaluate(
      [],
      [{ id: 'e', at: base, type, detail: '' }],
      { rule, dueDate: '' },
      { now: () => base },
    ).action,
  ).toBe('call')
})
it.each([
  'heavyBleeding',
  'urgeToPush',
  'babyComing',
  'chestPain',
  'troubleBreathing',
])('prioritizes emergency %s above waters', (type) => {
  expect(
    evaluate(
      [],
      [
        { id: 'w', at: base, type: 'waters', detail: '', waterColor: 'brown' },
        { id: 'e', at: base, type, detail: '' },
      ],
      { rule, dueDate: '' },
      { now: () => base },
    ).action,
  ).toBe('emergency')
})
it('switches to term logic at local midnight on 37+0', () => {
  const now = new Date(2027, 1, 1).getTime()
  for (const [time, phase] of [
    [now - 1, 'preterm'],
    [now, 'pre'],
  ] as const)
    expect(
      evaluate([], [], { rule, dueDate: '2027-02-22' }, { now: () => time })
        .phase,
    ).toBe(phase)
})
it('suggests the doula after twelve hours unless the rule was already met', () => {
  expect(check([0, 720], 45, 720).suggestDoula).toBe(true)
  expect(check([0, 719], 45, 719).suggestDoula).toBe(false)
  expect(check([...spaced(15, 4), 720], 45, 721).suggestDoula).toBe(false)
})
it('checks at two minutes and flags completed contractions strictly over two minutes', () => {
  expect(check([0], 120, 3).action).toBe('none')
  expect(check([0], 120.001, 3).action).toBe('call')
})
it('separates logging gaps from normal gaps at exactly 45 minutes after a stop', () => {
  expect(check(spaced(15, 4), 60, 102).loggingGap).toBe(true)
  expect(check(spaced(15, 4), 60, 101.99).loggingGap).toBe(false)
})

it('remembers a regular pattern that first qualified between taps', () => {
  const starts = spaced(14, 4)
  expect(check(starts, 60, 55).meets).toBe(true)
  expect(check(starts, 60, 98).loggingGap).toBe(true)
  expect(check(starts, 60, 720).suggestDoula).toBe(false)
})

it('starts a phase at the instant a window qualifies between taps', async () => {
  const { phaseChanges } = await import('../src/rules')
  const rows = series(spaced(14, 4), 60)
  expect(
    phaseChanges(
      rows,
      { dueDate: '2027-02-22', rule },
      { now: () => base + 56 * minute },
    ),
  ).toContainEqual({ at: base + 55 * minute, phase: 'active' })
})
it('uses local pregnancy dates and ignores term settings before 37 weeks', () => {
  const rows = series(spaced(9, 7))
  const then = { now: () => base + 57 * minute }
  expect(
    evaluate(
      rows,
      [],
      {
        dueDate: '2027-03-10',
        rule: { interval: 1, duration: 9, sustain: 10 },
      },
      then,
    ),
  ).toMatchObject({ action: 'call', meets: false, phase: 'preterm' })
})
it.each(['green', 'brown', 'bloody'])('escalates %s waters', (waterColor) => {
  expect(
    evaluate(
      [],
      [{ id: 'e', at: base, type: 'waters', detail: '', waterColor }],
      { dueDate: '', rule },
      { now: () => base },
    ).action,
  ).toBe('go')
})
it('escalates smelly clear waters', () => {
  expect(
    evaluate(
      [],
      [
        {
          id: 'e',
          at: base,
          type: 'waters',
          detail: '',
          waterSmell: true,
          waterColor: 'clear',
        },
      ],
      { dueDate: '', rule },
      { now: () => base },
    ).action,
  ).toBe('go')
})
it('distinguishes missed taps at exactly twice the median from longer gaps', () => {
  expect(check([0, 4, 8, 12, 16, 24]).missed).toBe(false)
  expect(check([0, 4, 8, 12, 16, 24.001]).missed).toBe(true)
})

it('retains the call reason for a confirmed ongoing long contraction', () => {
  const row = { ...series([0])[0], end: null, confirmedLong: true }
  expect(
    evaluate([row], [], { dueDate: '', rule }, { now: () => base + 120001 }),
  ).toMatchObject({ action: 'call', reasons: ['longContraction'] })
})
