import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('ships an accessible iPhone viewport and home-screen icon', () => {
  const shell = readFileSync('index.html', 'utf8')
  expect(shell).toContain('width=device-width, initial-scale=1, viewport-fit=cover')
  expect(shell).toContain('rel="apple-touch-icon"')
})

it('keeps pinch zoom enabled and supplies a 180-pixel PNG for iOS', () => {
  const shell=readFileSync('index.html','utf8')
  expect(shell).not.toMatch(/(?:user-scalable\s*=\s*no|maximum-scale\s*=\s*1)/)
  const icon=shell.match(/<link rel="apple-touch-icon" href="([^"]+)"/)?.[1]
  expect(icon).toBeTruthy()
  const png=readFileSync('public/'+icon)
  expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([180,180])
})
