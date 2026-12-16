import { base, minute, series, spaced } from './series'

export default {
  contractions: series(spaced(23, 2.5), 60),
  events: [],
  dueDate: '2027-02-22',
  now: base + 56 * minute,
  expected: { phase: 'close', action: 'go', meets: true, reasons: [] },
}
