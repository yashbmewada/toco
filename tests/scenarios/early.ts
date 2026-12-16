import { base, minute, series, spaced } from './series'

export default {
  contractions: series(spaced(9, 7)),
  events: [],
  dueDate: '2027-02-22',
  now: base + 57 * minute,
  expected: { phase: 'early', action: 'none', meets: false, reasons: [] },
}
