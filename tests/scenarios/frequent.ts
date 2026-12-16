import { base, minute, series, spaced } from './series'

export default {
  contractions: series(spaced(6, 2)),
  events: [],
  dueDate: '2027-02-22',
  now: base + 11 * minute,
  expected: {
    phase: 'pre',
    action: 'call',
    meets: false,
    reasons: ['sixStarts'],
  },
}
