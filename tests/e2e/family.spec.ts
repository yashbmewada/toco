import {setup} from './setup'
import { expect, test, type Page } from '@playwright/test'

async function advance(page:Page, ms:number) {
  const now=await page.evaluate(()=>Date.now())
  await page.clock.setFixedTime(now+ms)
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')))
}

test('keeps elapsed time on reopen, edits a saved time, undoes a start and escalates waters', async ({
  page,
}) => {
  await setup(page)
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await expect(page.getByRole('timer')).toBeVisible()
  await advance(page, 42000)
  await page.reload()
  await expect(page.getByRole('timer')).toHaveText(/0:4[23]/)
  await page.getByRole('button', { name: 'Stop contraction' }).click()
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await page.getByRole('button', { name: 'Edit contraction' }).click()
  await page.getByLabel('End time').fill('2027-02-12T12:01:30')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('0:30', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await page.getByRole('button', { name: 'Undo start' }).click()
  await page.getByRole('button', { name: 'Log an event' }).click()
  await page.getByRole('combobox', { name: 'Event', exact: true }).selectOption('waters')
  await page.getByRole('button', { name: 'Save event' }).click()
  await expect(
    page.getByRole('heading', { name: 'Call labor and delivery now' }),
  ).toBeVisible()
})
test('shows both filled call scripts for a full hour matching the rule', async ({
  page,
}) => {
  await setup(page)
  for (let i = 0; i < 15; i++) {
    await page.getByRole('button', { name: 'Start contraction' }).click()
    await advance(page, 50000)
    await page.getByRole('button', { name: 'Stop contraction' }).click()
    if (i < 14) await advance(page, 190000)
  }
  await advance(page, 190000)
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await expect(page.getByText('Meets 4-1-1', { exact: true })).toBeVisible()
  for (const [name, number] of [
    ['Call labor and delivery', '4155550142'],
    ['Call Maya', '4155550187'],
  ]) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(
      page.getByText(/this is Dev, calling about Anika/),
    ).toBeVisible()
    await expect(page.getByRole('link', { name })).toHaveAttribute(
      'href',
      'tel:' + number,
    )
    await page.getByRole('button', { name: 'Back', exact: true }).click()
  }
})
test('preserves the confirmed long contraction and reason for calling on reload', async ({
  page,
}) => {
  await setup(page)
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await advance(page, 120001)
  await page
    .getByRole('button', { name: 'Still contracting', exact: true })
    .click()
  await expect(
    page.getByRole('heading', { name: 'Call labor and delivery now' }),
  ).toBeVisible()
  await page.reload()
  await page
    .getByRole('button', { name: 'Call labor and delivery', exact: true })
    .click()
  await expect(
    page.getByText(/contraction lasted over two minutes/i),
  ).toBeVisible()
})

test('keeps iPhone Safari setup at installation until launched standalone', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'webkit', 'iPhone Safari installation')
  await page.goto('/toco/')
  await expect(
    page.getByRole('heading', { name: 'Add Toco to your Home Screen' }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start setup' })).toHaveCount(0)
})

test('keeps the emergency number ahead of the timing verdict', async ({
  page,
}) => {
  await setup(page)
  await page.getByRole('button', { name: 'Log an event' }).click()
  await page.getByRole('combobox', { name: 'Event', exact: true }).selectOption('heavyBleeding')
  await page.getByRole('button', { name: 'Save event' }).click()
  await expect(page.getByRole('heading', { name: 'Call 911' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Call 911' })).toHaveAttribute(
    'href',
    'tel:911',
  )
})

test('can stop a mirrored contraction even when setup was lost',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('toco-open',JSON.stringify({id:'recovered',start:Date.now()-45000,end:null,edited:false})))
  await page.goto('/toco/')
  await expect(page.getByRole('timer')).toBeVisible({timeout:1500})
  await page.getByRole('button',{name:'Stop contraction'}).click()
  await expect(page.getByRole('heading',{name:/Welcome/})).toBeVisible()
})

test('explains regular contractions shorter than the selected rule', async ({ page }) => {
  await setup(page)
  for (let i = 0; i < 15; i++) {
    await page.getByRole('button', { name: 'Start contraction' }).click()
    await advance(page, 35000)
    await page.getByRole('button', { name: 'Stop contraction' }).click()
    if (i < 14) await advance(page, 205000)
  }
  await expect(page.getByRole('heading', { name: 'Regular contractions', exact: true })).toBeVisible()
  await expect(page.getByText("About 4 minutes apart, lasting 35 seconds. That's shorter than your 4-1-1 rule calls for.")).toBeVisible()
  const advice = page.getByText("If you're unsure or worried, call labor and delivery.")
  await expect(advice).toBeVisible()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('combobox', { name: 'When to call' }).selectOption('custom')
  await page.getByLabel('Length in minutes').fill('1.5')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await expect(page.getByText(/shorter than your 4-1.5-1 rule calls for/)).toBeVisible()
  await page.getByRole('button', { name: 'Log an event' }).click()
  await page.getByRole('combobox', { name: 'Event' }).selectOption('bleeding')
  await page.getByRole('button', { name: 'Save event' }).click()
  await expect(page.getByRole('heading', { name: 'Call labor and delivery now' })).toBeVisible()
  await expect(advice).toHaveCount(0)
  await expect(page.getByText(/shorter than/)).toHaveCount(0)
})

test('keeps the hospital shortcut and pattern visible while timing', async ({ page }) => {
  await setup(page)
  const hospital = page.getByRole('button', { name: 'Call labor and delivery', exact: true })
  await expect(hospital).toBeInViewport({ timeout: 2000 })
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await expect(page.getByRole('timer')).toBeVisible()
  await expect(page.getByText('Pre-labor pattern', { exact: true })).toBeInViewport()
  await expect(hospital).toBeInViewport()
  await hospital.click()
  await expect(page.getByRole('link', { name: 'Call labor and delivery' })).toBeInViewport()
  await expect(page.getByText(/this is Dev, calling about Anika/)).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('timer')).toBeVisible()
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await expect(
    page.getByText("Let Maya follow Anika's contractions from their own phone."),
  ).toBeVisible()
})

test('can switch off the breathing pacer while keeping the timer',async({page})=>{
 await setup(page)
 await page.getByRole('button',{name:'Start contraction'}).click()
 await expect(page.getByLabel('Breathing pacer')).toBeVisible({timeout:1500})
 await page.getByRole('button',{name:'Settings'}).click()
 await page.getByLabel('Breathing pacer').uncheck()
 await page.getByRole('button',{name:'Save settings'}).click()
 await expect(page.getByRole('timer')).toBeVisible()
 await expect(page.getByLabel('Breathing pacer')).toHaveCount(0)
})

test('keeps the very close pattern below the urgent action on both screens', async ({ page, context }) => {
  await setup(page)
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Start contraction' }).click()
    await advance(page, 60000)
    await page.getByRole('button', { name: 'Stop contraction' }).click()
    if (!i) await advance(page, 90000)
  }
  async function check(screen: Page) {
    await expect(screen.getByRole('heading', { name: 'Go in now' })).toBeVisible()
    await expect(screen.locator('.status').getByText('Very close pattern', { exact: true })).toBeVisible()
  }
  await check(page)
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await page.getByText('No signal? Send a snapshot').click()
  const url = await page.getByRole('link', { name: 'Preview the snapshot' }).getAttribute('href')
  const view = await context.newPage()
  await view.goto(url!)
  await check(view)
})

test('puts the hospital call first on an urgent card, with the doula second', async ({ page }) => {
  await setup(page)
  await page.getByRole('button', { name: 'Log an event' }).click()
  await page.getByRole('combobox', { name: 'Event', exact: true }).selectOption('waters')
  await page.getByRole('button', { name: 'Save event' }).click()
  const card = page.locator('.status.urgent')
  await expect(card.getByRole('heading', { name: 'Call labor and delivery now' })).toHaveAttribute('aria-live', 'polite')
  await expect(card.locator('.calls').getByRole('button')).toHaveText(['Call labor and delivery', 'Call Maya'])
  await expect(card.locator('.calls').getByRole('button').first()).toHaveClass(/primary/)
  await expect(card.getByRole('button', { name: 'Logged by mistake? Edit or delete' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Call labor and delivery', exact: true })).toHaveCount(1)
})

test('works without a doula or partner name and never offers an empty call', async ({ page }) => {
  await setup(page, { partner: '', doula: false })
  await page.getByRole('button', { name: 'Log an event' }).click()
  await page.getByRole('combobox', { name: 'Event', exact: true }).selectOption('waters')
  await page.getByRole('button', { name: 'Save event' }).click()
  await expect(page.locator('.status.urgent .calls').getByRole('button')).toHaveText(['Call labor and delivery'])
  await expect(page.getByRole('button', { name: /^Call\s*\.?$/ })).toHaveCount(0)
  await expect(page.getByText(/Call your doula|Call Maya/)).toHaveCount(0)
  await page.getByRole('button', { name: 'All contacts' }).click()
  await expect(page.locator('.calls').getByRole('button')).toHaveText(['Call labor and delivery'])
  await page.getByRole('button', { name: 'Call labor and delivery', exact: true }).click()
  await expect(page.getByText("Hi, I'm calling about Anika.")).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await expect(page.getByText("Let someone follow Anika's contractions from their own phone.")).toBeVisible()
  await expect(page.getByRole('button', { name: 'Share a follow link' })).toBeVisible()
})

test('deletes a logged event after confirming', async ({ page }) => {
  await setup(page)
  await page.getByRole('button', { name: 'Log an event' }).click()
  await expect(page.getByRole('button', { name: 'Delete event' })).toHaveCount(0)
  await page.getByLabel('Details').fill('Snack and a short walk')
  await page.getByRole('button', { name: 'Save event' }).click()
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await expect(page.getByText(/Snack and a short walk/)).toBeVisible()
  await page.getByRole('button', { name: 'Edit event' }).click()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await page.getByRole('button', { name: 'Confirm delete' }).click()
  await expect(page.getByText('Your first entry will appear here.')).toBeVisible()
})

test('clears an urgent alert from an event logged by mistake', async ({ page }) => {
  await setup(page)
  await page.getByRole('button', { name: 'Log an event' }).click()
  await page.getByRole('combobox', { name: 'Event' }).selectOption('babyComing')
  await page.getByRole('button', { name: 'Save event' }).click()
  await expect(page.getByRole('link', { name: /^Call 911/ })).toBeVisible()
  await page.getByRole('button', { name: 'Logged by mistake? Edit or delete' }).click()
  await expect(page.getByRole('heading', { name: 'Edit event' })).toBeVisible()
  await page.getByRole('button', { name: 'Delete event' }).click()
  await page.getByRole('button', { name: 'Confirm delete' }).click()
  await expect(page.getByRole('button', { name: 'Start contraction' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Call 911/ })).toHaveCount(0)
  await expect(page.getByText('Baby coming now')).toHaveCount(0)
})

test('starts a new labor after offering a CSV copy', async ({ page }) => {
  await setup(page)
  await page.getByRole('button', { name: 'Start contraction' }).click()
  await advance(page, 45000)
  await page.getByRole('button', { name: 'Stop contraction' }).click()
  await page.getByRole('button', { name: 'Log an event' }).click()
  await page.getByRole('button', { name: 'Save event' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Start a new labor' }).click()
  await expect(page.getByText('Clear 1 contraction and 1 event from this phone? Save a CSV copy first if you want to keep them.')).toBeVisible()
  await page.getByRole('button', { name: 'Keep the log' }).click()
  await page.getByRole('button', { name: 'Start a new labor' }).click()
  await expect(page.getByRole('button', { name: 'Save CSV' })).toBeVisible()
  await page.getByRole('button', { name: 'Clear the log' }).click()
  await expect(page.getByText('Tap Start when the next contraction begins.')).toBeVisible()
  await page.getByRole('button', { name: 'History', exact: true }).click()
  await expect(page.getByText('Your first entry will appear here.')).toBeVisible()
  await page.getByRole('button', { name: 'Back' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByLabel('First name of the person giving birth')).toHaveValue('Anika')
})
