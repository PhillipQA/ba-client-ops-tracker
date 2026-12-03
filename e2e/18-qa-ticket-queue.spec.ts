/**
 * Trackers › QA ticket queue: add a backlog ticket, test it in the Test view and fail a check, then mark it fixed,
 * retest it and pass. Both tests stay in the ticket's history.
 */
import { expect, test } from '@playwright/test'
import { ADMIN_STATE, dialog, open, shot, unique } from './support/app'

test.use({ storageState: ADMIN_STATE })

test('test a backlog ticket, fail it, retest it and pass', async ({ page }, testInfo) => {
  const name = unique('E2E QA queue')
  await open(page, '/trackers', 'Trackers')
  await page.getByRole('button', { name: 'New tracker' }).first().click()
  const form = dialog(page, 'New tracker')
  await form.getByRole('radio', { name: /QA ticket queue/ }).check()
  await form.getByLabel('Name', { exact: true }).fill(name)
  await form.getByRole('button', { name: 'Create tracker' }).click()
  await expect(form).toBeHidden()
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(name)

  // A QA ticket queue opens on its Test view.
  await expect(page.getByRole('button', { name: 'Test', exact: true, pressed: true })).toBeVisible()
  await page.getByRole('button', { name: 'Add ticket' }).click()
  const add = page.getByRole('dialog', { name: 'Add ticket' })
  await add.getByLabel('Ticket ID').fill('POS-1418')
  await add.getByLabel('Title').fill('Refund total ignores senior discount')
  await add.getByLabel('Build').fill('4.1.7')
  await add.getByRole('button', { name: 'Add to the queue' }).click()
  await expect(add).toBeHidden()

  const ticket = page.getByRole('region', { name: 'Test POS-1418' })
  await expect(ticket.getByRole('heading', { name: 'Refund total ignores senior discount' })).toBeVisible()
  await ticket.getByRole('button', { name: 'Start testing' }).click()
  await expect(ticket.getByText('Testing', { exact: true })).toBeVisible()

  // The Bug fix checklist: the third check fails.
  for (const n of [1, 2, 4])
    await ticket
      .getByRole('group', { name: `Check ${n} result` })
      .getByRole('button', { name: 'Pass' })
      .click()
  await ticket.getByRole('group', { name: 'Check 3 result' }).getByRole('button', { name: 'Fail' }).click()
  await ticket.getByLabel('Check 3 actual result').fill('A partial refund still refunds the full price')
  await expect(ticket.getByLabel('Comment for the ticket')).toHaveValue(/^Tested on build 4\.1\.7 \(UAT\): failed\./)
  await shot(page, testInfo, '01-test-failing')
  await ticket.getByRole('button', { name: 'Failed: send back' }).click()
  await expect(ticket.getByRole('status')).toContainText('Failed')

  // Fixed: retest it and pass.
  await ticket.getByRole('button', { name: 'Fixed: ready to retest' }).click()
  await ticket.getByRole('button', { name: 'Pass all' }).click()
  await expect(ticket.getByLabel('Comment for the ticket')).toHaveValue(/^Retest 1 on build 4\.1\.7 \(UAT\): passed\./)
  await ticket.getByRole('button', { name: 'Passed: finish' }).click()
  await expect(ticket.getByRole('status')).toContainText('Passed (retest 1)')
  await expect(ticket.getByRole('region', { name: 'Earlier tests' }).locator('summary')).toHaveCount(2)
  await expect(page.getByRole('navigation', { name: 'Ticket queue' }).getByText('Passed (1)')).toBeVisible()
  await shot(page, testInfo, '02-retest-passed')
})
