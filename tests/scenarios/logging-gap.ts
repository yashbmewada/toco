import { base, minute, series, spaced } from './series'

export default {
  contractions: series([...spaced(15, 4), 146]),
  events: [],
  dueDate: '2027-02-22',
  now: base + 147 * minute,
  expected: {
    phase: 'pre',
    loggingGap: true,
    action: 'none',
    meets: false,
    reasons: [],
  },
}
