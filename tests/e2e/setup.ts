import type { Page } from '@playwright/test'
export async function setup(page: Page) {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'standalone', { value: true }),
  )
  await page.clock.setFixedTime(new Date('2027-02-12T12:01:00'))
  await page.goto('/toco/')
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
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Finish setup' }).click()
}
