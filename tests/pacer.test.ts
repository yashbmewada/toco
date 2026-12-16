import { it, expect } from 'vitest'
import { pace } from '../src/pacer'
it.each(['pre', 'preterm', 'short', 'early'] as const)(
  'paces slow breaths in %s',
  (phase) => {
    expect(pace(phase, 3999).cue).toBe('In')
    expect(pace(phase, 4000).cue).toBe('Out')
    expect(pace(phase, 9999).count).toBe(6)
    expect(pace(phase, 10000).cue).toBe('In')
  },
)
it('paces light breaths for the active pattern', () => {
  expect([0, 1000, 2000].map((t) => pace('active', t).cue)).toEqual([
    'In',
    'Out',
    'In',
  ])
})
it('paces patterned breathing for very close starts', () => {
  expect(
    [0, 1000, 2000, 3000, 4000, 5000].map((t) => pace('close', t).cue),
  ).toEqual(['In', 'Hee', 'Hee', 'Hoo', 'Hoo', 'In'])
})
