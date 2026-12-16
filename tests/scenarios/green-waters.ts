import { base, minute, series } from './series'

export default {
  contractions: series([]),
  events: [
    { id: 'e1', type: 'waters', at: base, detail: '', waterColor: 'green' },
  ],
  dueDate: '2027-02-22',
  now: base + 1 * minute,
  expected: { phase: 'pre', action: 'go', meets: false, reasons: ['waters'] },
}
