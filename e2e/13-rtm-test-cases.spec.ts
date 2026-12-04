/**
 * Requirements & Traceability › Test cases: an RTM with one requirement shows it as a coverage gap until a test case
 * with a step checks it.
 */
import { expect, test } from '@playwright/test'
import { ADMIN_STATE, createClient, dialog, dropdown, open, pick, saved, shot, unique } from './support/app'

test.use({ storageState: ADMIN_STATE })

test('add a test case under an RTM requirement', async ({ page }, testInfo) => {
  const client = await createClient(page)
  const project = unique('E2E Project')
  await open(page, '/projects', 'Projects')
  await page.getByRole('button', { name: 'New project' }).click()
  const projectForm = dialog(page, 'Add project')
  await projectForm.getByLabel('Project name').fill(project)
  await projectForm.getByRole('button', { name: 'Create project' }).click()
  await expect(projectForm).toBeHidden()
  await saved(page)

  const rtm = unique('E2E RTM')
  await open(page, '/requirements', 'Requirements & Traceability')
  await page.getByRole('button', { name: 'Create RTM' }).click()
  const rtmForm = dialog(page, 'Create an RTM')
  await rtmForm.getByLabel('RTM name').fill(rtm)
  await pick(rtmForm, 'Client', client)
  await dropdown(rtmForm, 'Project').selectOption({ label: project })
  await rtmForm.getByRole('button', { name: 'Create RTM' }).click()
  await expect(rtmForm).toBeHidden()
  await saved(page)

  await page.getByRole('button', { name: 'Add requirement' }).click()
  const reqForm = dialog(page, 'Add requirement')
  await reqForm.getByLabel('Procedure / Requirement').fill('Lock the cashier after 5 wrong PINs')
  await reqForm.getByRole('button', { name: 'Add requirement' }).click()
  await expect(reqForm).toBeHidden()
  await saved(page)

  await page
    .getByRole('navigation', { name: 'RTM views' })
    .getByRole('button', { name: /Test cases/ })
    .click()
  await expect(page.getByText('0 of 1 requirements have a test case')).toBeVisible()
  await expect(page.getByRole('heading', { name: '1 requirement without a test case' })).toBeVisible()
  await shot(page, testInfo, '01-no-test-cases')

  await page.getByRole('button', { name: 'Add test case' }).first().click()
  const caseForm = dialog(page, 'Add test case')
  await caseForm.getByLabel('Title').fill('Five wrong PINs lock the cashier')
  await caseForm.getByRole('checkbox', { name: /REQ-001/ }).check()
  await caseForm.getByLabel('Step 1 action').fill('Enter a wrong PIN five times')
  await caseForm.getByLabel('Step 1 expected result').fill('The account locks')
  await dropdown(caseForm, 'Status').selectOption('Ready')
  await shot(page, testInfo, '02-test-case-form')
  await caseForm.getByRole('button', { name: 'Add test case' }).click()
  await expect(caseForm).toBeHidden()

  const row = page.getByRole('row').filter({ hasText: 'Five wrong PINs lock the cashier' })
  await expect(row).toContainText('TC-001')
  await expect(row).toContainText('REQ-001')
  await expect(row).toContainText('Ready')
  await expect(page.getByText('1 of 1 requirements have a test case')).toBeVisible()
  await shot(page, testInfo, '03-test-case-added')
})
