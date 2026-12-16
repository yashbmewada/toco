import { sheet } from '../sheet'
import { test, expect, type Page } from '@playwright/test'
import { setup } from './setup'
test.use({ serviceWorkers: 'block' })
async function openShare(page: Page) {
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  return page
    .getByRole('link', { name: 'Open doula view' })
    .getAttribute('href', { timeout: 2500 })
}
test('explains a snapshot and jumps directly to Google Sheets setup', async ({
  page,
}) => {
  await setup(page)
  await openShare(page)
  await expect(page.getByText(/does not update/)).toBeVisible()
  await page.getByRole('button', { name: 'Connect Google Sheets' }).click()
  await expect(
    page.getByRole('group', { name: 'Live sharing' }),
  ).toBeInViewport()
  await expect(
    page.getByRole('button', { name: 'Set up live sharing' }),
  ).toBeInViewport()
})

test('opens a frozen read-only snapshot matching the phone', async ({
  page,
  context,
}) => {
  await setup(page)
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await page.getByRole('button', { name: 'Stop contraction' }).click()
  const row = await page.locator('tbody tr').first().innerText()
  const url = await openShare(page)
  const view = await context.newPage()
  await view.goto(url!)
  await expect(view.getByText(/Snapshot only/)).toBeVisible()
  await expect(
    view.getByRole('heading', { name: 'Pre-labor pattern' }),
  ).toBeVisible()
  await expect
    .poll(() => view.locator('tbody tr').first().innerText())
    .toBe(row)
  await expect(view.locator('svg').first()).toBeVisible()
  await expect(
    view.getByRole('button', { name: 'Start contraction' }),
  ).toHaveCount(0)
})

test('retries the offline log, refreshes the doula page and reports stale reads', async ({
  page,
  context,
  browser,
}) => {
  let backend: ReturnType<typeof sheet>
  let fail = false
  const endpoint = 'https://script.google.com/macros/s/demo/exec'
  const doula = await browser.newContext({ serviceWorkers: 'block' })
  for (const device of [context, doula])
    await device.route(endpoint + '**', async (route) => {
      const request = route.request()
      if (request.method() === 'POST') {
        return route.fulfill({ json: backend.post(request.postData()!) })
      }
      if (fail) return route.abort()
      return route.fulfill({
        json: backend.read(new URL(request.url()).searchParams.get('k') || ''),
      })
    })
  await setup(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Set up live sharing' }).click()
  const read = await page.getByLabel('READ_KEY').inputValue()
  backend = sheet(read, await page.getByLabel('WRITE_KEY').inputValue())
  await page.getByLabel('Apps Script URL').fill(endpoint)
  await page.getByRole('button', { name: 'Save settings' }).click()
  await expect.poll(() => backend.read(read).settings?.firstName).toBe('Anika')
  const url = await openShare(page)
  await expect(page.getByText('All changes sent.')).toBeVisible()
  const params = new URLSearchParams(new URL(url!).hash.slice(1))
  expect([...params.keys()].sort()).toEqual(['d', 'k', 's'])
  expect(params.get('k')).toMatch(/^r-/)
  expect(params.get('s')).toBe(endpoint)
  const view = await doula.newPage()
  await view.clock.install()
  await view.goto(url!)
  await expect(view.getByText(/Sheet checked/)).toBeVisible()
  await expect(view.getByText(/Log as of/)).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await expect(page.getByRole('timer')).toBeVisible()
  expect(backend.read(read).contractions).toHaveLength(0)
  await context.setOffline(false)
  await expect.poll(() => backend.read(read).contractions.length).toBe(1)
  await view.clock.fastForward(5000)
  await expect(view.locator('tbody tr').first()).toBeVisible()
  await page.clock.setFixedTime(new Date('2027-02-12T12:01:48'))
  await page.getByRole('button', { name: 'Stop contraction' }).click()
  await expect.poll(() => backend.read(read).contractions[0]?.end).toBeTruthy()
  await view.clock.fastForward(5000)
  await expect(view.locator('tbody tr').first()).toContainText('0:48')
  fail = true
  await view.clock.fastForward(5000)
  await expect(view.getByText(/Showing the history as of/)).toBeVisible()
  await expect(view.getByText(/Could not reach the Sheet/)).toBeVisible()
  await expect(view.getByText(/Sheet checked/)).toHaveCount(0)
  fail = false
  await view.clock.fastForward(5000)
  await expect(view.getByText(/Sheet checked/)).toBeVisible()
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await page.getByRole('button', { name: 'Edit contraction' }).click()
  await page.getByLabel('End time').fill('2027-02-12T12:01:30')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect
    .poll(() => backend.read(read).contractions[0]?.end)
    .toBe(backend.read(read).contractions[0].start + 30000)
  await view.clock.fastForward(5000)
  await expect(view.locator('tbody tr').first()).toContainText('0:30')
  await page.getByRole('button', { name: 'Edit contraction' }).click()
  await page.getByRole('button', { name: 'Delete contraction' }).click()
  await page.getByRole('button', { name: 'Confirm delete' }).click()
  await expect.poll(() => backend.read(read).contractions.length).toBe(0)
  await view.clock.fastForward(5000)
  await expect(view.locator('tbody tr')).toHaveCount(0)
  await doula.close()
})

import { execFileSync } from 'node:child_process'
test('renders a portrait PNG and QR for the same read-only link', async ({
  page,
}, info) => {
  test.setTimeout(60000)
  await setup(page)
  const link = await openShare(page)
  await page.getByRole('button', { name: 'Show QR code' }).click()
  const qr = page.getByRole('img', { name: 'Doula link QR code' })
  await expect(qr).toBeVisible()
  const path = info.outputPath('code.png')
  await qr.screenshot({ path })
  if (process.platform === 'darwin') {
    const value = execFileSync(
      'swift',
      [
        '-e',
        `
 import CoreImage
 let image = CIImage(contentsOf: URL(fileURLWithPath:CommandLine.arguments[1]))!
 let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy:CIDetectorAccuracyHigh])!
 let code = detector.features(in:image).first as? CIQRCodeFeature
 print(code?.messageString ?? "")
 `,
        path,
      ],
      { encoding: 'utf8' },
    )
    expect(value.trim()).toBe(link)
  }
  const png = page.getByRole('img', { name: 'Contraction report' })
  await expect
    .poll(() =>
      png.evaluate((img: HTMLImageElement) => [
        img.naturalWidth,
        img.naturalHeight,
      ]),
    )
    .toEqual([1080, 1920])
})

test('uses the configured emergency number only on the family phone', async ({
  page,
  context,
}) => {
  await setup(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByLabel('Emergency number').fill('112')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await page.getByRole('button', { name: 'Log an event' }).click()
  await page
    .getByRole('combobox', { name: 'Event', exact: true })
    .selectOption('heavyBleeding')
  await page.getByRole('button', { name: 'Save event' }).click()
  await expect(page.getByRole('link', { name: 'Call 112' })).toHaveAttribute(
    'href',
    'tel:112',
  )
  const url = await openShare(page)
  const view = await context.newPage()
  await view.goto(url!)
  await expect(
    view.getByRole('heading', { name: 'Call emergency services now' }),
  ).toBeVisible()
})

test('chart spacing is independent of the call rule and survives sharing', async ({
  page,
  context,
}) => {
  await setup(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByLabel('Bold chart lines').selectOption('6')
  await expect(page.getByLabel('When to call')).toHaveValue('4')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await page.getByRole('button', { name: 'Chart', exact: true }).click()
  await expect(page.getByText(/1 min per box.*6 min/)).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  const link = await openShare(page)
  const reader = await context.newPage()
  await reader.goto(link!)
  await expect(reader.getByText(/1 min per box.*6 min/)).toBeVisible()
})
