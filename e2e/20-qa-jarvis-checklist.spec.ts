/**
 * Trackers › QA ticket queue › Test view › Draft checks with Jarvis: Jarvis's checks for a ticket are reviewed, one is
 * left out, and the rest replace the checklist; the test then passes with them. Jarvis itself is stubbed here (its route
 * is covered by unit tests), so no AI is needed.
 */
import { expect, test } from '@playwright/test'
import { ADMIN_STATE, dialog, open, shot, unique } from './support/app'

test.use({ storageState: ADMIN_STATE })

test('draft checks with Jarvis, keep two, and pass the ticket with them', async ({ page }, testInfo) => {
  let asked: any = null
  await page.route('**/api/trackers/*/rows/*/qa-checklist', async route => {
    asked = route.request().postDataJSON()
    await route.fulfill({
      json: {
        checks: [
          { check: 'Refund one item of a senior-discount sale', expected: 'The refund is the discounted price' },
          { check: 'Refund one item of a PWD-discount sale', expected: 'The refund is the discounted price' },
          { check: 'Refund a sale with no discount', expected: 'The refund is the full price, as before' },
        ],
        questions: ['Should a refund after the end-of-day close behave the same?'],
      },
    })
  })

  const name = unique('E2E Jarvis queue')
  await open(page, '/trackers', 'Trackers')
  await page.getByRole('button', { name: 'New tracker' }).first().click()
  const form = dialog(page, 'New tracker')
  await form.getByRole('radio', { name: /QA ticket queue/ }).check()
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByRole('button', { name: 'Create tracker' }).click()
  await expect(form).toBeHidden()
  await page.getByRole('button', { name: 'Add ticket' }).click()
  const add = page.getByRole('dialog', { name: 'Add ticket' })
  await add.getByLabel('Ticket ID').fill('POS-1502')
  await add.getByLabel('Title').fill('Partial refund ignores discounts')
  await add.getByLabel('Build').fill('4.2.0')
  await add.getByRole('button', { name: 'Add to the queue' }).click()
  await expect(add).toBeHidden()

  const ticket = page.getByRole('region', { name: 'Test POS-1502' })
  await ticket.getByRole('button', { name: 'Start testing' }).click()
  await ticket.getByRole('button', { name: 'Draft checks with Jarvis' }).click()
  const jarvis = ticket.getByRole('region', { name: 'Draft checks with Jarvis' })
  await jarvis.getByLabel('What should Jarvis focus on? (optional)').fill('PWD discount too')
  await jarvis.getByRole('button', { name: 'Draft checks' }).click()
  const drafted = jarvis.getByRole('list', { name: 'Drafted checks' })
  await expect(drafted.getByRole('checkbox')).toHaveCount(3)
  expect(asked).toEqual({ note: 'PWD discount too', build: '4.2.0', environment: 'UAT' })
  await expect(jarvis.getByRole('note')).toContainText('end-of-day close')

  // Leave out the third check; the other two replace the Bug fix checklist.
  await drafted.getByRole('checkbox', { name: 'Keep: Refund a sale with no discount' }).uncheck()
  await shot(page, testInfo, '01-jarvis-checks')
  await jarvis.getByRole('button', { name: 'Use these 2 checks' }).click()
  await expect(jarvis).toBeHidden()
  await expect(ticket.getByLabel('Check 1', { exact: true })).toHaveValue('Refund one item of a senior-discount sale')
  await expect(ticket.getByLabel('Check 2', { exact: true })).toHaveValue('Refund one item of a PWD-discount sale')
  await expect(ticket.getByLabel('Check 3', { exact: true })).toHaveCount(0)
  await expect(ticket.getByRole('combobox', { name: 'Checklist' })).toHaveValue('jarvis')

  await ticket.getByRole('button', { name: 'Pass all' }).click()
  await expect(ticket.getByLabel('Comment for the ticket')).toHaveValue(/^Tested on build 4\.2\.0 \(UAT\): passed\./)
  await ticket.getByRole('button', { name: 'Passed: finish' }).click()
  await expect(ticket.getByRole('status')).toContainText('Passed')
  await shot(page, testInfo, '02-passed-with-jarvis-checks')
})
