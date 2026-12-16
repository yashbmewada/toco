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
/** Events that mean the family left for or reached the hospital. */
export const hospitalTypes: readonly EventType[] = ['leftHospital', 'arrived', 'born']
export const isHospitalEvent = (event: Pick<LaborEvent, 'type'>) =>
  hospitalTypes.includes(event.type)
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
  chartMinutes?: 4 | 5 | 6
  pacer: boolean
  setupComplete: boolean
}
/**
 * Keeps only the settings Toco knows, dropping keys left by older versions,
 * such as the retired sharing method's. Sharing secrets live outside Settings.
 */
export function cleanSettings(source: Settings): Settings {
  const keys = [...Object.keys(initialState().settings), 'chartMinutes']
  const result: Record<string, unknown> = {}
  for (const key of keys) {
    const value = source[key as keyof Settings]
    if (value !== undefined) result[key] = value
  }
  const { interval, duration, sustain } = source.rule
  result.rule = { interval, duration, sustain }
  return result as unknown as Settings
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
  /** The live room this phone writes to. Never exported. */
  share?: Share
  /** Rooms the family stopped sharing, kept until the relay confirms the delete. */
  retired?: { id: string; token: string }[]
}
export interface Share {
  id: string
  token: string
  key: string
  started: number
  ended?: number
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
      pacer: true,
      setupComplete: false,
    },
  }
}
