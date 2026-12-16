import type { Clock, Contraction, LaborEvent, Settings } from './model'

const minute = 60_000
type Rule = Settings['rule']
export type Phase = 'pre' | 'early' | 'short' | 'active' | 'close' | 'preterm'
export const phaseName: Record<Phase, string> = {
  pre: 'Pre-labor pattern',
  early: 'Early labor pattern',
  short: 'Regular contractions',
  active: 'Active labor pattern',
  close: 'Very close pattern',
  preterm: 'Under 37 weeks',
}
export function gestationalDays(due: string, now: number) {
  if (!due) return null
  const today = new Date(now)
  const date = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  return 280 + Math.round((date - Date.parse(due + 'T00:00:00Z')) / 86400000)
}
function median(values: number[]) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return (
    (sorted[Math.floor((sorted.length - 1) / 2)] +
      sorted[Math.floor(sorted.length / 2)]) /
    2
  )
}
function pattern(rows: Contraction[], now: number, rule: Rule) {
  const window = rows.filter(
    (c) => c.start >= now - rule.sustain * minute && c.start <= now,
  )
  const gaps = window.slice(1).map((c, i) => c.start - window[i].start)
  const gap = median(gaps)
  const length = median(
    window.flatMap((c) =>
      c.end === null || c.end > now ? [] : [c.end - c.start],
    ),
  )
  const mean = gaps.reduce((sum, g) => sum + g, 0) / gaps.length
  const variance =
    gaps.reduce((sum, g) => sum + (g - mean) ** 2, 0) / gaps.length
  const regular =
    window.length >= 6 &&
    window[0].start <= now - (rule.sustain - 5) * minute &&
    gap !== null &&
    gap > 0 &&
    Math.sqrt(variance) <= mean * 0.25 &&
    gaps.every((g) => g <= 1.5 * gap)
  const minimum = rule.duration === 1 ? 45000 : rule.duration * minute
  const meets =
    regular &&
    gap! <= rule.interval * minute &&
    length !== null &&
    length >= minimum
  const close =
    gap !== null && gap <= 2.5 * minute && length !== null && length >= minute
  const phase: Phase = close
    ? 'close'
    : meets
      ? 'active'
      : !regular
        ? 'pre'
        : gap! > rule.interval * minute
          ? 'early'
          : 'short'
  return {
    gap,
    length,
    regular,
    meets,
    phase,
    missed: gap !== null && gaps.some((g) => g > 2 * gap),
  }
}
// A window can qualify or expire between taps. Revisit only instants at which
// its membership, available lengths, or minimum span can change.
function transitions(rows: Contraction[], rule: Rule, now: number) {
  const times = new Set<number>()
  for (const c of rows) {
    for (const at of [
      c.start,
      c.end,
      c.start + (rule.sustain - 5) * minute,
      c.start + rule.sustain * minute + 1,
    ]) {
      if (at !== null && at <= now) times.add(at)
    }
  }
  return [...times].sort((a, b) => a - b)
}

export function phaseChanges(
  contractions: Contraction[],
  settings: Pick<Settings, 'rule' | 'dueDate'>,
  clock: Clock,
) {
  const now = clock.now()
  const rows = contractions
    .filter((c) => c.start <= now)
    .sort((a, b) => a.start - b.start)
  const history: { at: number; phase: Phase }[] = []
  if (!rows.length) return history
  const term = new Date(settings.dueDate + 'T00:00:00')
  term.setDate(term.getDate() - 21)
  const times = transitions(rows, settings.rule, now)
  if (term.getTime() >= rows[0].start && term.getTime() <= now)
    times.push(term.getTime())
  for (const at of times.sort((a, b) => a - b)) {
    if (at < rows[0].start) continue
    const days = gestationalDays(settings.dueDate, at)
    const phase =
      days !== null && days < 259
        ? 'preterm'
        : pattern(rows, at, settings.rule).phase
    if (history.at(-1)?.phase !== phase) history.push({ at, phase })
  }
  return history
}

const emergency = new Set<LaborEvent['type']>([
  'heavyBleeding',
  'urgeToPush',
  'babyComing',
  'chestPain',
  'troubleBreathing',
])
const flags = new Set<LaborEvent['type']>([
  'waters',
  'bleeding',
  'lessMovement',
  'fever',
  'severeHeadache',
  'visionChanges',
  'constantPain',
  'veryUnwell',
])
export function evaluate(
  contractions: Contraction[],
  events: LaborEvent[],
  settings: Pick<Settings, 'rule' | 'dueDate'>,
  clock: Clock,
) {
  const now = clock.now()
  const rows = contractions
    .filter((c) => c.start <= now)
    .sort((a, b) => a.start - b.start)
  const current = pattern(rows, now, settings.rule)
  const days = gestationalDays(settings.dueDate, now)
  const preterm = days !== null && days < 259
  const phase: Phase = preterm ? 'preterm' : current.phase
  const checkOpen = rows.some(
    (c) => c.end === null && now - c.start >= 2 * minute,
  )
  const reasons: string[] = []
  let urgentWaters = false,
    immediate = false
  for (const event of events.filter((e) => e.at <= now)) {
    if (emergency.has(event.type)) immediate = true
    if (emergency.has(event.type) || flags.has(event.type))
      reasons.push(event.type)
    if (
      event.type === 'waters' &&
      (event.waterSmell ||
        ['green', 'brown', 'bloody'].includes(event.waterColor ?? ''))
    )
      urgentWaters = true
  }
  if (
    rows.some((c) =>
      c.end === null
        ? c.confirmedLong && now - c.start > 2 * minute
        : c.end <= now && c.end - c.start > 2 * minute,
    )
  )
    reasons.push('longContraction')
  if (rows.some((c, i) => i >= 5 && c.start - rows[i - 5].start <= 10 * minute))
    reasons.push('sixStarts')
  if (
    preterm &&
    pattern(rows, now, { interval: 4, duration: 1, sustain: 60 }).regular
  )
    reasons.push('preterm')
  const action = immediate
    ? 'emergency'
    : urgentWaters
      ? 'go'
      : reasons.length
        ? 'call'
        : phase === 'close'
          ? 'go'
          : 'none'
  const changes = transitions(rows, settings.rule, now)
  const loggingGaps = rows.flatMap((c, i) => {
    const start = c.end ?? c.start,
      end = rows[i + 1]?.start ?? now
    if (end - start < 45 * minute) return []
    const wasRegular = [
      c.start,
      ...changes.filter((at) => at > c.start && at < end),
    ].some((at) => pattern(rows, at, settings.rule).regular)
    return wasRegular ? [{ start, end }] : []
  })
  const longSession = rows.length > 0 && now - rows[0].start >= 720 * minute
  const everMet =
    longSession && changes.some((at) => pattern(rows, at, settings.rule).meets)
  return {
    ...current,
    onset: rows[0]?.start ?? null,
    phase,
    meets: !preterm && current.meets,
    action,
    reasons,
    checkOpen,
    loggingGaps,
    loggingGap: loggingGaps.length > 0,
    suggestDoula: !preterm && longSession && !everMet,
  }
}
export type Verdict = ReturnType<typeof evaluate>
