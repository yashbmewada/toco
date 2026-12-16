import type { Clock, Contraction } from './model'
import type { TocoStore } from './store'

export function needsCheck(row: Contraction, clock: Clock) {
  return row.end === null && clock.now() - row.start >= 120_000
}

export function createTimer(store: Pick<TocoStore, 'mutate'>, clock: Clock) {
  return {
    start() {
      const start = clock.now()
      return store.mutate((state) => {
        if (state.contractions.some((row) => row.end === null)) return
        if (state.contractions.some((row) => row.end! > start))
          throw new Error('Check the previous end time.')
        state.contractions.push({
          id: crypto.randomUUID(),
          start,
          end: null,
          edited: false,
        })
      })
    },
    stop(id: string) {
      const end = clock.now()
      return store.mutate((state) => {
        const row = state.contractions.find(
          (c) => c.id === id && c.end === null,
        )
        if (!row) return
        if (end < row.start)
          throw new Error('Check the start time and the phone clock.')
        row.end = end
      })
    },
    confirmLong(id: string) {
      return store.mutate((state) => {
        const row = state.contractions.find((c) => c.id === id)
        if (row && needsCheck(row, clock)) row.confirmedLong = true
      })
    },
    undo(id: string) {
      return store.mutate((state) => {
        state.contractions = state.contractions.filter(
          (c) => c.id !== id || c.end !== null,
        )
      })
    },
    edit(original: Contraction, start: number, end: number | null) {
      const { id } = original
      const now = clock.now()
      return store.mutate((state) => {
        const row = state.contractions.find((c) => c.id === id)
        if (!row) throw new Error('This contraction was removed.')
        if (row.start !== original.start || row.end !== original.end)
          throw new Error('This contraction changed. Reopen it in History.')
        if (
          !Number.isSafeInteger(start) ||
          start > now ||
          (end !== null &&
            (!Number.isSafeInteger(end) || end < start || end > now))
        )
          throw new Error('Check the start and end times.')
        if (
          state.contractions.some(
            (c) =>
              c.id !== id &&
              start < (c.end ?? Infinity) &&
              c.start < (end ?? Infinity),
          )
        )
          throw new Error('These times overlap another contraction.')
        if (row.start !== start || end !== null) delete row.confirmedLong
        Object.assign(row, { start, end, edited: true })
      })
    },
    remove(id: string) {
      return store.mutate((state) => {
        state.contractions = state.contractions.filter((c) => c.id !== id)
      })
    },
  }
}
