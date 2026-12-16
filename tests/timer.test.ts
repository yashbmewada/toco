import { it, expect } from 'vitest'
import { createTimer, needsCheck } from '../src/timer'

function setup() {
  let now = 1000
  const state = { contractions: [] as any[] }
  const store = {
    mutate: async (f: any) => {
      f(state)
      return structuredClone(state)
    },
  }
  const clock = { now: () => now }
  return {
    timer: createTimer(store as any, clock),
    restart: () => createTimer(store as any, clock),
    state,
    clock,
    at: (t: number) => {
      now = t
    },
  }
}
it('saves one start for repeated taps and stops after relaunch', async () => {
  const s = setup()
  await Promise.all([s.timer.start(), s.timer.start()])
  expect(s.state.contractions).toHaveLength(1)
  s.at(121000)
  expect(needsCheck(s.state.contractions[0], s.clock)).toBe(true)
  s.at(201000)
  await s.restart().stop(s.state.contractions[0].id)
  expect(s.state.contractions[0]).toMatchObject({ start: 1000, end: 201000 })
})
it('undoes the open start, edits endpoints, rejects overlap and deletes', async () => {
  const s = setup()
  await s.timer.start()
  await s.timer.undo(s.state.contractions[0].id)
  expect(s.state.contractions).toHaveLength(0)
  await s.timer.start()
  const id = s.state.contractions[0].id
  s.at(2000)
  await s.timer.stop(id)
  await s.timer.edit(s.state.contractions[0], 1200, 1900)
  expect(s.state.contractions[0]).toMatchObject({
    start: 1200,
    end: 1900,
    edited: true,
  })
  await expect(
    s.timer.edit(s.state.contractions[0], 1900, 1800),
  ).rejects.toThrow()
  s.at(3000)
  await s.timer.start()
  await s.timer.stop(id)
  expect(s.state.contractions[1].end).toBeNull()
  s.at(4000)
  await expect(
    s.timer.edit(s.state.contractions[0], 1200, 3001),
  ).rejects.toThrow()
  await s.timer.remove(id)
  expect(s.state.contractions).toHaveLength(1)
})
it('persists the long-contraction confirmation on the current open row', async () => {
  const s = setup()
  await s.timer.start()
  const id = s.state.contractions[0].id
  s.at(121000)
  await s.timer.confirmLong(id)
  expect(s.state.contractions[0].confirmedLong).toBe(true)
})
it('rejects a stale form after another tab stops the timer', async () => {
  const s = setup()
  const original = (await s.timer.start()).contractions[0]
  s.at(5000)
  await s.restart().stop(original.id)
  await expect(s.timer.edit(original, original.start, null)).rejects.toThrow(
    /changed/,
  )
  expect(s.state.contractions[0].end).toBe(5000)
})
