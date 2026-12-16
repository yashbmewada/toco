import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import {
  test,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
  type Request,
} from '@playwright/test'
import { advance, setup, type Family } from './setup'
import { fakeRelay, relayOrigin, useRelay, type Relay } from './relay'

test.use({ serviceWorkers: 'block' })

declare global {
  interface Window {
    shared: ShareData[]
  }
}

/** A family phone whose share sheet records what it was asked to send. */
async function phone(context: BrowserContext, relay: Relay, family?: Family) {
  const page = await context.newPage()
  await page.addInitScript(() => {
    window.shared = []
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => void window.shared.push(data),
    })
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: () => false,
    })
  })
  await setup(page, family)
  await useRelay(context, relay)
  return page
}

async function viewer(
  browser: Browser,
  relay: Relay,
  link: string,
  requests?: Request[],
) {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  if (requests) context.on('request', (r) => requests.push(r))
  await useRelay(context, relay)
  const page = await context.newPage()
  await page.goto(link)
  return page
}

async function startSharing(page: Page, button = 'Let Maya follow') {
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await page.getByRole('button', { name: button }).click()
  await expect(page.getByText(/will leave this phone, locked/)).toBeVisible()
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await expect(page.getByText(/^Sharing is on\./)).toBeVisible()
  const shared = await page.evaluate(() => window.shared.at(-1)!)
  expect(shared.text).toMatch(/^Follow .+'s contractions on Toco:$/)
  return shared.url!
}

function room(link: string) {
  const params = new URLSearchParams(new URL(link).hash.slice(1))
  const [id, key] = params.get('r')!.split('.')
  return { id, key, keys: [...params.keys()].sort() }
}

async function snapshotLink(page: Page) {
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await page.getByText('No signal? Send a snapshot').click()
  return page.getByRole('link', { name: 'Preview the snapshot' }).getAttribute('href')
}

test('shares after consent and the viewer follows new contractions within seconds', async ({
  context,
  browser,
}) => {
  const relay = fakeRelay()
  const requests: Request[] = []
  context.on('request', (r) => requests.push(r))
  const page = await phone(context, relay)
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await page.getByRole('button', { name: 'Let Maya follow' }).click()
  await page.getByRole('button', { name: 'Not now' }).click()
  expect(relay.rooms.size).toBe(0)
  await page.getByRole('button', { name: 'Back' }).click()
  const link = await startSharing(page)
  const { id, key, keys } = room(link)
  expect(keys).toEqual(['d', 'r'])
  await expect.poll(() => relay.rooms.size).toBe(1)
  await expect(page.getByText(/^Sharing is on\. Last update sent/)).toBeVisible()

  const view = await viewer(browser, relay, link, requests)
  await expect(view.getByText(/^Live\. Updated \d+ s ago\.$/)).toBeVisible()
  await expect(view).toHaveTitle('Toco: following Anika')
  await expect(view.getByRole('heading', { name: 'Pre-labor pattern' })).toBeVisible()
  await expect(view.locator('tbody tr')).toHaveCount(0)
  await expect(
    view.getByRole('button', { name: /share|send|edit|delete|start|stop|settings/i }),
  ).toHaveCount(0)
  await expect(view.getByRole('textbox')).toHaveCount(0)

  await page.getByRole('button', { name: 'Back' }).click()
  await advance(page, 20000)
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await expect(view.locator('tbody tr').first()).toBeVisible({ timeout: 5000 })
  await advance(page, 48000)
  await page.getByRole('button', { name: 'Stop contraction' }).click()
  await expect(view.locator('tbody tr').first()).toContainText('0:48', {
    timeout: 5000,
  })

  const put = requests.find((r) => r.method() === 'PUT')!
  const token = (await put.allHeaders())['authorization'].replace('Bearer ', '')
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(requests.some((r) => r.url().startsWith(relayOrigin))).toBe(true)
  for (const request of requests) {
    expect(request.url().split('#')[0]).not.toContain(key)
    expect(request.postData() ?? '').not.toContain(key)
    expect(JSON.stringify(await request.allHeaders())).not.toContain(key)
  }

  await page.getByRole('button', { name: 'Settings' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Save a CSV copy' }).click()
  const csv = await readFile(await (await download).path(), 'utf8')
  expect(csv).toContain('Anika')
  for (const secret of [id, token, key]) expect(csv).not.toContain(secret)
  await view.context().close()
})

test('the viewer says when the phone goes quiet', async ({ context, browser }) => {
  const relay = fakeRelay()
  const page = await phone(context, relay)
  const link = await startSharing(page)
  await expect.poll(() => relay.rooms.size).toBe(1)
  const watcher = await browser.newContext({ serviceWorkers: 'block' })
  await useRelay(watcher, relay)
  const view = await watcher.newPage()
  await view.clock.install({ time: new Date('2027-02-12T12:01:05') })
  await view.goto(link)
  await expect(view.getByText(/^Live\. Updated 5 s ago\.$/)).toBeVisible()
  await view.clock.fastForward('08:00')
  await expect(
    view.getByText("Last heard from Dev's phone 8 min ago. The log may be behind."),
  ).toBeVisible()
  await expect(view.getByRole('heading', { name: 'Pre-labor pattern', exact: true })).toBeVisible()
  await view.clock.fastForward('03:00')
  await expect(
    view.getByRole('heading', { name: /^As of 12:01.*: Pre-labor pattern$/i }),
  ).toBeVisible()
  await watcher.close()
})

test('shows the follow link and copies just the URL without expanding options', async ({ context }) => {
  const relay = fakeRelay()
  const page = await phone(context, relay)
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (url: string) => { window.shared.push({ url }) } },
  }))
  const link = await startSharing(page)
  await expect(page.getByLabel('Follow link')).toBeInViewport({timeout:2000})
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeInViewport()
  await expect(page.getByRole('link', { name: 'Preview the follow page' })).toBeVisible()
  expect(await page.getByLabel('Follow link').inputValue() === link).toBe(true)
  await page.getByRole('button', {name:'Copy link'}).click()
  await expect(page.getByText('Link copied.')).toBeVisible()
  expect(await page.evaluate(() => window.shared.at(-1)?.url) === link).toBe(true)
})

test('stopping sharing tells the viewer', async ({ context, browser }) => {
  const relay = fakeRelay()
  const page = await phone(context, relay)
  const link = await startSharing(page)
  await expect.poll(() => relay.rooms.size).toBe(1)
  const view = await viewer(browser, relay, link)
  await expect(view.getByText(/^Live\./)).toBeVisible()
  await advance(page, 20000)
  await page.getByText('More options').click()
  await page.getByRole('button', { name: 'Stop sharing' }).click()
  await expect(
    page.getByText('The link stops updating. People keep what they already saw.'),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Stop sharing' }).click()
  await expect(page.getByRole('button', { name: 'Let Maya follow' })).toBeVisible()
  await expect(view.getByText(/^Dev stopped sharing this log\. Showing it as of /)).toBeVisible()
  expect(relay.rooms.get(room(link).id)).toEqual({ gone: true })
  await expect(page.getByText('Sharing stopped. The old link no longer updates.')).toBeVisible()
  await view.context().close()
})

test('leaving for the hospital sends a last update and ends sharing', async ({
  context,
  browser,
}) => {
  const relay = fakeRelay()
  const page = await phone(context, relay)
  const link = await startSharing(page)
  await expect.poll(() => relay.rooms.size).toBe(1)
  const view = await viewer(browser, relay, link)
  await expect(view.getByText(/^Live\./)).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await advance(page, 20000)
  await page.getByRole('button', { name: 'Log an event' }).click()
  await page
    .getByRole('combobox', { name: 'Event', exact: true })
    .selectOption('leftHospital')
  await page.getByRole('button', { name: 'Save event' }).click()
  await expect(page.getByText('Sharing will send a last update and stop.')).toBeVisible()
  await expect(view.getByText(/^Left for the hospital at /)).toBeVisible()
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await expect(
    page.getByText('Sharing ended when you left for the hospital.'),
  ).toBeVisible()
  await view.context().close()
})

test('two families each see only their own log', async ({ context, browser }) => {
  const relay = fakeRelay()
  const contexts = [
    context,
    await browser.newContext({ serviceWorkers: 'block' }),
  ]
  const a = await phone(contexts[0], relay, { name: 'Test A', doula: false })
  const b = await phone(contexts[1], relay, { name: 'Test B', partner: 'Sam' })
  const linkA = await startSharing(a, 'Share a follow link')
  const linkB = await startSharing(b)
  await expect.poll(() => relay.rooms.size).toBe(2)
  const viewA = await viewer(browser, relay, linkA)
  const viewB = await viewer(browser, relay, linkB)
  await expect(viewA.getByText("Test A's contractions")).toBeVisible()
  await expect(viewB.getByText("Test B's contractions")).toBeVisible()
  await expect(viewA.getByText(/Test B/)).toHaveCount(0)
  await expect(viewB.getByText(/Test A/)).toHaveCount(0)
  const roomA = room(linkA),
    roomB = room(linkB)
  expect(roomA.id).not.toBe(roomB.id)
  const crossed = new URL(linkB)
  crossed.hash = 'r=' + roomA.id + '.' + roomB.key
  const intruder = await viewer(browser, relay, crossed.href)
  await expect(
    intruder.getByText("This link can't open the log. Ask for a new link."),
  ).toBeVisible()
  await expect(intruder.getByText(/Test A/)).toHaveCount(0)
  for (const c of [contexts[1], viewA.context(), viewB.context(), intruder.context()])
    await c.close()
})

test('opens a frozen read-only snapshot matching the phone', async ({
  page,
  context,
}) => {
  await setup(page)
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await page.getByRole('button', { name: 'Stop contraction' }).click()
  const row = await page.locator('tbody tr').first().innerText()
  const url = await snapshotLink(page)
  expect(new URLSearchParams(new URL(url!).hash.slice(1)).has('r')).toBe(false)
  const view = await context.newPage()
  await view.goto(url!)
  await expect(
    view.getByText(/^Sent by Dev at .+\. Ask for a new one to see later contractions\.$/),
  ).toBeVisible()
  await expect(view.getByRole('heading', { name: 'Pre-labor pattern' })).toBeVisible()
  await expect.poll(() => view.locator('tbody tr').first().innerText()).toBe(row)
  await expect(view.locator('svg').first()).toBeVisible()
  await expect(view.getByRole('button', { name: 'Start contraction' })).toHaveCount(0)
})

test('renders a portrait picture and a QR code for the follow link', async ({
  context,
}, info) => {
  test.setTimeout(60000)
  const relay = fakeRelay()
  const page = await phone(context, relay)
  await startSharing(page)
  const link = await page.getByLabel('Follow link').inputValue()
  await page.getByRole('button', { name: 'Show QR code' }).click()
  const qr = page.getByRole('img', { name: 'Link QR code' })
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
  await page.getByText('Send a picture of tonight').click()
  await expect(page.getByLabel('Report text')).toHaveValue(/See the log: .*#r=/)
  const png = page.getByRole('img', { name: 'Contraction report' })
  await expect
    .poll(() =>
      png.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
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
  const url = await snapshotLink(page)
  expect(url).not.toContain('112')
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
  const link = await snapshotLink(page)
  const reader = await context.newPage()
  await reader.goto(link!)
  await expect(reader.getByText(/1 min per box.*6 min/)).toBeVisible()
})
