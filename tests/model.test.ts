import { expect, it } from 'vitest'
import { initialState, newId } from '../src/model'
import { exportCsv, importCsv } from '../src/csv'

it('starts with private, independent settings and a 4-1-1 rule', () => {
  const state = initialState()
  expect(state.settings.rule).toEqual({ interval: 4, duration: 1, sustain: 60 })
  state.settings.firstName = 'Anika'
  expect(initialState().settings.firstName).toBe('')
  expect(newId()).not.toBe(newId())
})

it('round-trips settings, events, contractions and persistence with CSV punctuation', () => {
  const state = initialState()
  Object.assign(state.settings, {
    firstName: 'Anika', partnerName: 'Dev', dueDate: '2027-02-22', travel: '30plus',
    rule: { interval: 5, duration: 1.5, sustain: 50 }, ldNumber: '5550100',
    doulaName: 'Maya', doulaNumber: '5550199', emergencyNumber: '112',
    scriptUrl: 'https://example.org/', readKey: 'read', writeKey: 'write', pacer: false, setupComplete: true
  })
  state.persistence = 'denied'
  state.contractions.push({ id: '1', start: 12345, end: 54321, edited: true, rating: 'very strong' },
    { id: '2', start: 67890, end: null, edited: false, confirmedLong: true })
  state.events.push({ id: '3', at: 30000, type: 'waters', detail: 'Line one, "quoted"\r\nsecond 🌿', waterColor: 'brown', waterSmell: false })
  expect(importCsv(exportCsv(state))).toEqual(state)
})

it('rejects incomplete files, duplicate records and invalid contraction timestamps', () => {
  const state = initialState()
  state.contractions.push({ id: '1', start: 12345, end: null, edited: false })
  const csv = exportCsv(state)
  expect(() => importCsv('')).toThrow()
  expect(() => importCsv(csv.replace('12345', 'oops'))).toThrow()
  state.contractions.push(state.contractions[0])
  expect(() => importCsv(exportCsv(state))).toThrow()
})
