import { base, minute, series } from './series'

export default {
  contractions: series([0, 4, 8, 12, 16, 30, 34, 38, 42, 46, 50, 54, 58]),
  events: [],
  dueDate: '2027-02-22',
  now: base + 59 * minute,
  expected: {
    phase: 'pre',
    missed: true,
    action: 'none',
    meets: false,
    reasons: [],
  },
}
