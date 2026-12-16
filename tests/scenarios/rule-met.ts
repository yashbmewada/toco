import { base, minute, series, spaced } from './series'

export default {
  contractions: series(spaced(15, 4), 45),
  events: [],
  dueDate: '2027-02-22',
  now: base + 57 * minute,
  expected: { phase: 'active', meets: true, action: 'none', reasons: [] },
}
