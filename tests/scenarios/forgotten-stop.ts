import { base, minute, series } from './series'

export default {
  contractions: [{ ...series([0])[0], end: null }],
  events: [],
  dueDate: '2027-02-22',
  now: base + 2 * minute,
  expected: {
    phase: 'pre',
    checkOpen: true,
    action: 'none',
    meets: false,
    reasons: [],
  },
}
