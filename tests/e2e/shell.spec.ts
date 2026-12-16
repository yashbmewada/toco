import { expect, test } from '@playwright/test'

test('opens Toco under its Pages path', async ({ page }) => {
  await page.goto('/toco/')
  await expect(page.getByRole('heading', { name: 'Toco', exact: true })).toBeVisible()
})
