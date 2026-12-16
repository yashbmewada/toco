import { it, expect } from 'vitest'
import { callScript, guidance, breathing } from '../src/guidance'
import { evaluate } from '../src/rules'
import active from './scenarios/rule-met'
import waters from './scenarios/green-waters'
const settings = {
  firstName: 'Anika',
  partnerName: 'Dev',
  doulaName: 'Maya',
  rule: { interval: 4, duration: 1, sustain: 60 },
  dueDate: active.dueDate,
}
it.each(['hospital', 'doula'] as const)(
  'fills the %s script from the actual log',
  (target) => {
    for (const s of [active, waters]) {
      const clock = { now: () => s.now }
      const result = evaluate(s.contractions, s.events as any, settings, clock)
      const script = callScript(
        target,
        settings as any,
        result,
        s.events as any,
        clock,
      )
      for (const value of ['Dev', 'Anika', '38 weeks', 'first baby'])
        expect(script).toContain(value)
      if (target === 'doula') expect(script).toContain('Maya')
      if (s === waters) expect(script).toMatch(/green/i)
      else expect(script).toMatch(/45 seconds/)
    }
  },
)
it.each(['pre', 'early', 'short', 'active', 'close', 'preterm'] as const)(
  'provides a say and do line for %s',
  (phase) => {
    expect(guidance(phase, 'Anika').say.length).toBeGreaterThan(0)
    expect(guidance(phase, 'Anika').do).toContain('Anika')
    expect(
      breathing[guidance(phase, 'Anika').breath].counts.length,
    ).toBeGreaterThan(1)
  },
)
