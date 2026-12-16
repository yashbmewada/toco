import type { RoomSocket, RoomStorage } from '../src/room'

export class FakeStorage implements RoomStorage {
  data = new Map<string, unknown>()
  alarmAt: number | null = null
  writes = 0
  alarmWrites = 0
  async get<T>(key: string) {
    return structuredClone(this.data.get(key)) as T | undefined
  }
  async put<T>(key: string, value: T) {
    this.writes++
    this.data.set(key, structuredClone(value))
  }
  async deleteAll() {
    this.data.clear()
    this.alarmAt = null
  }
  async getAlarm() {
    return this.alarmAt
  }
  async setAlarm(at: number) {
    this.alarmWrites++
    this.alarmAt = at
  }
}

export class FakeSocket implements RoomSocket {
  sent: string[] = []
  closed: number | null = null
  send(m: string) {
    if (this.closed !== null) throw new Error('closed')
    this.sent.push(m)
  }
  close(code = 1000) {
    this.closed = code
  }
  get messages() {
    return this.sent.map((m) => JSON.parse(m))
  }
}

export const TOKEN = 'A'.repeat(43)
