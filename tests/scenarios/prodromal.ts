import { base, minute, series } from './series'

export default {
  contractions: series([
    -300, -283, -270, -212, -200, -165, -156, -103, -87, -63, 0, 3, 16, 18, 34,
    40, 56,
  ]),
  events: [],
  dueDate: '2027-02-22',
  now: base + 57 * minute,
  expected: { phase: 'pre', action: 'none', meets: false, reasons: [] },
}
