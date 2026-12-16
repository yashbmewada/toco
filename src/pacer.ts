import { breathing, guidance } from './guidance'
import type { Phase } from './rules'

export function pace(phase: Phase, elapsedMs: number) {
  const pattern = guidance(phase, '').breath
  const counts = breathing[pattern].counts
  const period = counts.reduce((a, b) => a + b, 0)
  const offset = (Math.max(0, elapsedMs) % (period * 1000)) / 1000
  let step = 0,
    within = offset
  while (step < counts.length - 1 && within >= counts[step]) {
    within -= counts[step++]
  }
  const cue =
    pattern === 'patterned'
      ? ['In', 'Hee', 'Hee', 'Hoo'][step]
      : step === 0
        ? 'In'
        : 'Out'
  const progress =
    step === 0 ? offset / counts[0] : (period - offset) / (period - counts[0])
  return { cue, count: Math.floor(within) + 1, progress }
}
