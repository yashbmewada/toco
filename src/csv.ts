import { cleanSettings, eventTypes, initialState, type AppState, type Contraction, type LaborEvent, type Settings } from './model'

const columns = ['record', 'id', 'start', 'end', 'edited', 'rating', 'confirmedLong', 'type', 'at', 'detail', 'waterColor', 'waterSmell', 'value'] as const
type Fields = Partial<Record<typeof columns[number], string | number | boolean | null>>

function row(fields: Fields) {
  return columns.map(key => {
    let value = String(fields[key] ?? '')
    // Keep user-entered text literal when the backup is opened in a spreadsheet.
    if (/^['=+@\-\t\r\n]/.test(value)) value = "'" + value
    return '"' + value.replaceAll('"', '""') + '"'
  }).join(',')
}

export function exportCsv(state: AppState): string {
  return [
    columns.join(','),
    row({ record: 'settings', value: JSON.stringify(cleanSettings(state.settings)) }),
    row({ record: 'persistence', value: state.persistence }),
    ...state.contractions.map(item => row({ record: 'contraction', ...item })),
    ...state.events.map(item => row({ record: 'event', ...item }))
  ].join('\r\n') + '\r\n'
}

function invalid(): never { throw new Error('This file is not a valid Toco backup.') }

function parse(text: string): string[][] {
  text = text.replace(/^\uFEFF/, '')
  // Consume an entire field and delimiter, including newlines inside quoted fields.
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\n|$)/gy
  const rows: string[][] = []
  let cells: string[] = []
  while (field.lastIndex < text.length) {
    const match = field.exec(text)
    if (!match || !match[0].length) invalid()
    const value = match[1]?.replaceAll('""', '"') ?? match[2]
    cells.push(value.replace(/^'(?=['=+@\-\t\r\n])/, ''))
    if (match[3] !== ',') {
      rows.push(cells)
      cells = []
    }
  }
  if (cells.length) invalid()
  return rows
}

function timestamp(value: string): number {
  const result = Number(value)
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(result) || result > 8640000000000000) invalid()
  return result
}

function boolean(value: string): boolean {
  if (value !== 'true' && value !== 'false') invalid()
  return value === 'true'
}

function choice<T extends string>(value: string, options: readonly T[]): T {
  const match = options.find(option => option === value)
  return match ?? invalid()
}

function settings(value: string): Settings {
  const parsed = JSON.parse(value)
  const defaults = initialState().settings
  if (!parsed || Object.keys(defaults).some(key =>
    typeof parsed[key] !== typeof defaults[key as keyof Settings])) invalid()
  if (parsed.chartMinutes !== undefined && ![4, 5, 6].includes(parsed.chartMinutes)) invalid()
  choice(parsed.travel, ['under30', '30plus'])
  if (!parsed.rule || ['interval', 'duration', 'sustain'].some(key =>
    !Number.isFinite(parsed.rule[key]) || parsed.rule[key] <= 0)) invalid()
  if (parsed.dueDate) {
    const date = new Date(parsed.dueDate + 'T00:00:00Z')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(parsed.dueDate) || !Number.isFinite(date.valueOf())
      || date.toISOString().slice(0, 10) !== parsed.dueDate) invalid()
  }
  // Older backups also held settings for the retired sharing method. Unknown keys are dropped.
  return cleanSettings(parsed)
}

export function importCsv(text: string): AppState {
  const [header, ...rows] = parse(text)
  if (header?.join(',') !== columns.join(',') || header.length !== columns.length) invalid()
  const state = initialState()
  const ids = new Set<string>()
  let hasSettings = false
  let hasPersistence = false
  for (const cells of rows) {
    if (cells.length !== columns.length) invalid()
    const [kind, id, start, end, edited, rating, confirmed, type, at, detail, color, smell, value] = cells
    switch (kind) {
      case 'settings':
        if (hasSettings) invalid()
        state.settings = settings(value)
        hasSettings = true
        break
      case 'persistence':
        if (hasPersistence) invalid()
        state.persistence = choice(value, ['unknown', 'granted', 'denied', 'unavailable'] as const)
        hasPersistence = true
        break
      case 'contraction': {
        if (!id || ids.has(id)) invalid()
        ids.add(id)
        const item: Contraction = { id, start: timestamp(start), end: end ? timestamp(end) : null, edited: boolean(edited) }
        if (item.end !== null && item.end < item.start) invalid()
        if (rating) item.rating = choice(rating, ['mild', 'strong', 'very strong'] as const)
        if (confirmed) item.confirmedLong = boolean(confirmed)
        state.contractions.push(item)
        break
      }
      case 'event': {
        if (!id || ids.has(id)) invalid()
        ids.add(id)
        const event: LaborEvent = { id, type: choice(type, eventTypes), at: timestamp(at), detail }
        if (color) event.waterColor = choice(color, ['clear', 'green', 'brown', 'bloody'] as const)
        if (smell) event.waterSmell = boolean(smell)
        state.events.push(event)
        break
      }
      default: invalid()
    }
  }
  if (!hasSettings || !hasPersistence || state.contractions.filter(item => item.end === null).length > 1) invalid()
  return state
}
