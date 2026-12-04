/**
 * Requirements & Traceability › Test runs › Import results: a JUnit XML report from automated tests becomes a run. One
 * test matches its case by code, one by title, one matches nothing and is left out; the run holds a passed and a
 * failed result, and the failure's message is on the case's last step.
 */
import { expect, test, type Page } from '@playwright/test'
import { ADMIN_STATE, createClient, dialog, dropdown, open, pick, saved, shot, unique } from './support/app'

test.use({ storageState: ADMIN_STATE })

const tab = (page: Page, name: RegExp) =>
  page.getByRole('navigation', { name: 'RTM views' }).getByRole('button', { name }).click()

const REPORT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="pos" tests="3" failures="1">
    <testcase classname="Refunds" name="TC-001 partial refund keeps the senior discount" time="1.2"/>
    <testcase classname="Sales" name="Void clears the sale" time="0.8">
      <failure message="Expected an empty cart, found 1 item">AssertionError at sale.spec.ts:14</failure>
    </testcase>
    <testcase classname="Reports" name="Daily report loads" time="0.3"/>
  </testsuite>
</testsuites>`

test('import a JUnit report: two tests match cases, one is left out, and the run shows their results', async ({
  page,
}, testInfo) => {
  const client = await createClient(page)
  const project = unique('E2E Project')
  await open(page, '/projects', 'Projects')
  await page.getByRole('button', { name: 'New project' }).click()
  const projectForm = dialog(page, 'Add project')
  await projectForm.getByLabel('Project name').fill(project)
  await projectForm.getByRole('button', { name: 'Create project' }).click()
  await expect(projectForm).toBeHidden()
  await saved(page)

  await open(page, '/requirements', 'Requirements & Traceability')
  await page.getByRole('button', { name: 'Create RTM' }).click()
  const rtmForm = dialog(page, 'Create an RTM')
  await rtmForm.getByLabel('RTM name').fill(unique('E2E Import RTM'))
  await pick(rtmForm, 'Client', client)
  await dropdown(rtmForm, 'Project').selectOption({ label: project })
  await rtmForm.getByRole('button', { name: 'Create RTM' }).click()
  await expect(rtmForm).toBeHidden()
  await saved(page)

  await page.getByRole('button', { name: 'Add requirement' }).click()
  const reqForm = dialog(page, 'Add requirement')
  await reqForm.getByLabel('Procedure / Requirement').fill('Refunds and voids keep totals right')
  await reqForm.getByRole('button', { name: 'Add requirement' }).click()
  await expect(reqForm).toBeHidden()
  await saved(page)

  await tab(page, /Test cases/)
  for (const [title, action] of [
    ['Partial refund keeps the discount', 'Refund one item of a senior-discount sale'],
    ['Void clears the sale', 'Ring up one item and press Void'],
  ]) {
    await page.getByRole('button', { name: 'Add test case' }).first().click()
    const caseForm = dialog(page, 'Add test case')
    await caseForm.getByLabel('Title').fill(title)
    await caseForm.getByRole('checkbox', { name: /REQ-001/ }).check()
    await caseForm.getByLabel('Step 1 action').fill(action)
    await caseForm.getByLabel('Step 1 expected result').fill('It works')
    await dropdown(caseForm, 'Status').selectOption('Ready')
    await caseForm.getByRole('button', { name: 'Add test case' }).click()
    await expect(caseForm).toBeHidden()
  }

  await tab(page, /Test runs/)
  await page.getByRole('button', { name: 'Import results' }).click()
  const form = dialog(page, 'Import automated results')
  await form.getByLabel('Report file').setInputFiles({
    name: 'nightly-junit.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from(REPORT),
  })
  const review = form.getByRole('region', { name: 'Automated tests' })
  await expect(review.getByRole('status')).toHaveText('3 automated tests · 2 matched to 2 test cases · 1 not matched')
  await expect(form.getByLabel('Run name')).toHaveValue('Automated: nightly-junit')
  await expect(review.getByRole('combobox', { name: /Test case for Refunds › TC-001/ })).toHaveValue(/.+/)
  await expect(review.getByRole('combobox', { name: 'Test case for Reports › Daily report loads' })).toHaveValue('')
  await form.getByLabel('Release').fill('5.1')
  await form.getByLabel('Build').fill('B310')
  await shot(page, testInfo, '01-review')
  await form.getByRole('button', { name: 'Create run with 2 results' }).click()
  await expect(form).toBeHidden()

  // The run opens with both results.
  await expect(
    page.getByText('Automated: nightly-junit: 2 results imported (1 passed, 1 failed, 0 skipped).'),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Automated: nightly-junit' })).toBeVisible()
  await expect(page.getByText('1 passed · 1 failed · 0 blocked · 0 not run').first()).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'TC-001' })).toContainText('Passed')
  await expect(page.getByRole('row').filter({ hasText: 'TC-002' })).toContainText('Failed')

  // The failure's message is what actually happened on the case's step.
  await page.getByRole('button', { name: 'Run TC-002' }).click()
  const result = dialog(page, /^TC-002 · Void clears the sale/)
  await expect(result.getByLabel('Step 1 actual result')).toHaveValue(
    'Automated test failed: Expected an empty cart, found 1 item',
  )
  await shot(page, testInfo, '02-imported-run')
})
