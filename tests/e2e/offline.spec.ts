import { test, expect } from '@playwright/test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { AddressInfo } from 'node:net'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'standalone', { value: true }),
  )
})
async function startFamily(page: import('@playwright/test').Page, url: string) {
  await page.goto(url)
  await page.getByRole('button', { name: 'Start setup' }).click()
  await page.getByLabel('First name of the person giving birth').fill('Anika')
  await page.getByLabel('Due date').fill('2027-02-22')
  await page.getByRole('button', { name: 'Next' }).click()
  for (const [label, value] of [
    ['Your first name', 'Dev'],
    ['Labor and delivery number', '4155550142'],
    ["Doula's first name", 'Maya'],
    ["Doula's number", '4155550187'],
  ])
    await page.getByLabel(label, { exact: true }).fill(value)
  await expect(page.getByText('Step 3 of 3')).toBeVisible()
  await expect(page.getByText('Live sharing')).toHaveCount(0)
  await page.getByRole('button', { name: 'Finish setup' }).click()
  await expect(page.getByRole('button', {name:'Start contraction'})).toBeVisible()
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
}
test('reloads offline with a running timer and can stop and restart', async ({
  page,
  context,
}) => {
  await startFamily(page, '/toco/')
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await expect(page.getByRole('timer')).toBeVisible()
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('timer')).toBeVisible()
  await page.getByRole('button', { name: 'Stop contraction' }).click()
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await expect(page.getByRole('timer')).toBeVisible()
})
test('holds a new worker while timing until Update is tapped', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Chromium service worker lifecycle')
  let revision = 1
  const types: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.webmanifest': 'application/manifest+json',
    '.png': 'image/png',
    '.ttf': 'font/ttf',
  }
  const server = createServer(async (req, res) => {
    const path = new URL(req.url!, 'http://localhost').pathname
    if (!path.startsWith('/toco/')) {
      res.writeHead(404).end()
      return
    }
    const name = path.slice(6) || 'index.html'
    try {
      const content = await readFile(join('dist', name))
      res.setHeader('Content-Type', types[extname(name)] ?? 'text/plain')
      res.setHeader('Cache-Control', 'no-store')
      res.end(
        name === 'sw.js'
          ? content.toString() + '\n// Build ' + revision
          : content,
      )
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  try {
    const url =
      'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/toco/'
    await startFamily(page, url)
    await page.reload()
    await page.getByRole('button', { name: 'Start contraction' }).click()
    revision++
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    )
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const update = page.getByRole('button', { name: 'Update', exact: true })
    await expect(update).toBeDisabled()
    await expect
      .poll(() =>
        page.evaluate(async () =>
          Boolean((await navigator.serviceWorker.ready).waiting),
        ),
      )
      .toBe(true)
    await page.getByRole('button', { name: 'Back' }).click()
    await page.getByRole('button', { name: 'Stop contraction' }).click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await update.click()
    await expect(
      page.getByRole('button', { name: 'Start contraction' }),
    ).toBeVisible()
    await expect
      .poll(() =>
        page.evaluate(async () =>
          Boolean((await navigator.serviceWorker.ready).waiting),
        ),
      )
      .toBe(false)
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
