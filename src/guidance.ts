import type { Clock, LaborEvent, Settings } from './model'
import { gestationalDays, phaseName, type Phase, type Verdict } from './rules'

export const eventLabels = {
  waters: 'Waters broke',
  bleeding: 'Bleeding',
  lessMovement: 'Baby moving less',
  leftHospital: 'Left for hospital',
  arrived: 'Arrived at hospital',
  note: 'Note',
  born: 'Baby born',
  fever: 'Fever of 38 C / 100.4 F or higher',
  severeHeadache: 'Severe headache',
  visionChanges: 'Vision changes',
  constantPain: 'Constant pain that differs from contractions',
  veryUnwell: 'Feeling very unwell',
  heavyBleeding: 'Heavy bleeding',
  urgeToPush: 'Urge to push',
  babyComing: 'Baby coming now',
  chestPain: 'Chest pain',
  troubleBreathing: 'Trouble breathing',
} satisfies Record<LaborEvent['type'], string>
export function eventText(event: LaborEvent) {
  return [
    eventLabels[event.type],
    event.waterColor && event.waterColor + ' fluid',
    event.waterSmell && 'unusual smell',
    event.detail,
  ]
    .filter(Boolean)
    .join(', ')
}
export const breathing = {
  slow: {
    name: 'Slow breaths',
    instructions: 'Breathe in for 4 counts, then out for 6.',
    counts: [4, 6],
  },
  light: {
    name: 'Light breaths',
    instructions: 'Keep your shoulders loose. In for 1 count, out for 1.',
    counts: [1, 1],
  },
  patterned: {
    name: 'Hee, hee, hoo',
    instructions:
      'Take an easy breath in. Breathe out in three sounds: hee, hee, hoo.',
    counts: [1, 1, 1, 2],
  },
}
/**
 * Trimmed names for display. `name` falls back to 'your partner'. A blank partner or doula
 * name is '', so each screen picks its own fallback.
 */
export function displayNames(
  settings: Pick<Settings, 'firstName'> &
    Partial<Pick<Settings, 'partnerName' | 'doulaName'>>,
) {
  return {
    name: settings.firstName.trim() || 'your partner',
    partner: settings.partnerName?.trim() ?? '',
    doula: settings.doulaName?.trim() ?? '',
  }
}
export function guidance(phase: Phase, name: string) {
  if (phase === 'close')
    return {
      say: "I'm here. One breath at a time.",
      do:
        'Follow ' +
        name +
        "'s lead. Drop the pattern if it feels uncomfortable.",
      breath: 'patterned' as const,
    }
  if (phase === 'active')
    return {
      say: 'Breathe with me. In, out. In, out.',
      do: 'Ask ' + name + ' if a hand on the lower back would help.',
      breath: 'light' as const,
    }
  if (phase === 'preterm')
    return {
      say: "I'm here with you.",
      do:
        'Help ' +
        name +
        ' contact labor and delivery if labor may be starting.',
      breath: 'slow' as const,
    }
  return {
    say: "Take your time. I'm right here.",
    do: 'Offer ' + name + ' a sip of water between contractions.',
    breath: 'slow' as const,
  }
}
export function callScript(
  target: 'hospital' | 'doula',
  settings: Settings,
  result: Verdict,
  events: LaborEvent[],
  clock: Clock,
) {
  const { firstName } = settings
  const { partner, doula } = displayNames(settings)
  const days = gestationalDays(settings.dueDate, clock.now())
  const lines = [
    (target === 'doula' && doula ? 'Hi ' + doula : 'Hi') +
      (partner
        ? ', this is ' + partner + ', calling about '
        : ", I'm calling about ") +
      firstName +
      '.',
    days === null
      ? ''
      : firstName +
        ' is ' +
        Math.floor(days / 7) +
        ' weeks and ' +
        (days % 7) +
        ' days pregnant.',
    "It's " + firstName + "'s first baby.",
    result.phase === 'preterm'
      ? 'We are calling about possible preterm labor.'
      : 'The timer shows: ' + phaseName[result.phase] + '.',
    result.onset === null
      ? ''
      : 'We started logging at ' +
        new Date(result.onset).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
        }) +
        '.',
    settings.travel === '30plus'
      ? 'We are 30 minutes or more from the hospital.'
      : 'We are under 30 minutes from the hospital.',
    result.gap === null
      ? ''
      : 'Starts are about ' +
        Number((result.gap / 60000).toFixed(1)) +
        ' minutes apart.',
    result.length === null
      ? ''
      : 'The median length is ' +
        Math.round(result.length / 1000) +
        ' seconds.',
    result.meets ? 'The pattern meets our timing rule.' : '',
    ...result.reasons
      .filter((r) => r === 'sixStarts' || r === 'longContraction')
      .map((r) =>
        r === 'sixStarts'
          ? 'We logged six or more starts within ten minutes.'
          : 'A contraction lasted over two minutes.',
      ),
    ...events
      .filter((e) => e.at <= clock.now())
      .sort((a, b) => a.at - b.at)
      .filter((e) => result.reasons.includes(e.type) || e.type === 'note')
      .map(
        (e) =>
          eventText(e) +
          ' at ' +
          new Date(e.at).toLocaleTimeString([], {
            hour: 'numeric',
            minute: '2-digit',
          }) +
          '.',
      ),
    target === 'doula'
      ? 'Can you help us with the next step?'
      : 'What would you like us to do now?',
  ]
  return lines.filter(Boolean).join('\n')
}
