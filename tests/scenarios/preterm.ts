import { base, minute, series, spaced } from './series'

export default {
  contractions: series(spaced(8, 8)),
  events: [],
  dueDate: '2027-03-10',
  now: base + 57 * minute,
  expected: {
    phase: 'preterm',
    action: 'call',
    meets: false,
    reasons: ['preterm'],
  },
}
