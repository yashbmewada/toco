export interface Clock {
  now(): number
}
export const systemClock: Clock = { now: () => Date.now() }
export const newId = () => crypto.randomUUID()

export interface Contraction {
  id: string
  start: number
  end: number | null
  edited: boolean
  rating?: 'mild' | 'strong' | 'very strong'
  confirmedLong?: boolean
}
export const eventTypes = [
  'waters',
  'bleeding',
  'lessMovement',
  'leftHospital',
  'arrived',
  'note',
  'born',
  'fever',
  'severeHeadache',
  'visionChanges',
  'constantPain',
  'veryUnwell',
  'heavyBleeding',
  'urgeToPush',
  'babyComing',
  'chestPain',
  'troubleBreathing',
] as const
export type EventType = (typeof eventTypes)[number]
export interface LaborEvent {
  id: string
  type: EventType
  at: number
  detail: string
  waterColor?: 'clear' | 'green' | 'brown' | 'bloody'
  waterSmell?: boolean
}
export interface Settings {
  firstName: string
  partnerName: string
  dueDate: string
  travel: 'under30' | '30plus'
  rule: { interval: number; duration: number; sustain: number }
  ldNumber: string
  doulaName: string
  doulaNumber: string
  emergencyNumber: string
  scriptUrl: string
  writeKey: string
  readKey: string
  chartMinutes?: 4 | 5 | 6
  pacer: boolean
  setupComplete: boolean
}
export function chartSpacing(settings: Pick<Settings, 'chartMinutes' | 'rule'>) {
  const value = settings.chartMinutes ?? settings.rule.interval
  return value === 5 || value === 6 ? value : 4
}
export interface AppState {
  settings: Settings
  contractions: Contraction[]
  events: LaborEvent[]
  persistence: 'unknown' | 'granted' | 'denied' | 'unavailable'
}
export function initialState(): AppState {
  return {
    contractions: [],
    events: [],
    persistence: 'unknown',
    settings: {
      firstName: '',
      partnerName: '',
      dueDate: '',
      travel: 'under30',
      rule: { interval: 4, duration: 1, sustain: 60 },
      ldNumber: '',
      doulaName: '',
      doulaNumber: '',
      emergencyNumber: '911',
      scriptUrl: '',
      writeKey: '',
      readKey: '',
      pacer: true,
      setupComplete: false,
    },
  }
}
