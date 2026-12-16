import { expect, type Page } from '@playwright/test'
import { blockRelay } from './relay'

export interface Family {
  name?: string
  partner?: string
  doula?: boolean
}

export async function setup(
  page: Page,
  { name = 'Anika', partner = 'Dev', doula = true }: Family = {},
) {
  await blockRelay(page.context())
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'standalone', { value: true }),
  )
  await page.clock.setFixedTime(new Date('2027-02-12T12:01:00'))
  await page.goto('/toco/')
  await page.getByRole('button', { name: 'Start setup' }).click()
  await page.getByLabel('First name of the person giving birth').fill(name)
  await page.getByLabel('Due date').fill('2027-02-22')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByText('Step 3 of 3')).toBeVisible()
  const fields = [
    ['Your first name', partner],
    ['Labor and delivery number', '4155550142'],
  ]
  if (doula)
    fields.push(["Doula's first name", 'Maya'], ["Doula's number", '4155550187'])
  for (const [label, value] of fields)
    await page.getByLabel(label, { exact: true }).fill(value)
  await expect(page.getByText('Live sharing')).toHaveCount(0)
  await page.getByRole('button', { name: 'Finish setup' }).click()
  await expect(page.getByRole('button', { name: 'Start contraction' })).toBeVisible()
}

/** Moves the phone's fixed clock forward, as if the family waited. */
export async function advance(page: Page, ms: number) {
  const now = await page.evaluate(() => Date.now())
  await page.clock.setFixedTime(now + ms)
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')))
}
