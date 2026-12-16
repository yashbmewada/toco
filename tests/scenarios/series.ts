export const minute = 60_000
export const base = new Date(2027, 1, 10, 12).getTime()
export function series(starts: number[], seconds = 48) {
  return starts.map((offset, i) => ({
    id: 'c' + i,
    start: base + offset * minute,
    end: base + offset * minute + seconds * 1000,
    edited: false,
  }))
}
export const spaced = (count: number, gap: number) =>
  Array.from({ length: count }, (_, i) => i * gap)
