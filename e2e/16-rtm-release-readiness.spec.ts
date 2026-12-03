/**
 * Requirements & Traceability › Release readiness: a release with a failed case is not ready and gets a No-go; after a
 * passing retest it meets its exit criteria and gets a Go. Both sign-offs are kept.
 */
import { expect, test, type Page } from '@playwright/test'
import { ADMIN_STATE, createClient, dialog, dropdown, open, pick, saved, shot, unique } from './support/app'

test.use({ storageState: ADMIN_STATE })

const tab = (page: Page, name: RegExp) =>
  page.getByRole('navigation', { name: 'RTM views' }).getByRole('button', { name }).click()

test('a release is not ready with a failed case, then ready after a passing retest', async ({ page }, testInfo) => {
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
  await rtmForm.getByLabel('RTM name').fill(unique('E2E RTM'))
  await pick(rtmForm, 'Client', client)
  await dropdown(rtmForm, 'Project').selectOption({ label: project })
  await rtmForm.getByRole('button', { name: 'Create RTM' }).click()
  await expect(rtmForm).toBeHidden()
  await saved(page)

  await page.getByRole('button', { name: 'Add requirement' }).click()
  const reqForm = dialog(page, 'Add requirement')
  await reqForm.getByLabel('Procedure / Requirement').fill('Print a receipt for a cash sale')
  await reqForm.getByRole('button', { name: 'Add requirement' }).click()
  await expect(reqForm).toBeHidden()
  await saved(page)

  await tab(page, /Test cases/)
  await page.getByRole('button', { name: 'Add test case' }).first().click()
  const caseForm = dialog(page, 'Add test case')
  await caseForm.getByLabel('Title').fill('Cash sale prints a receipt')
  await caseForm.getByRole('checkbox', { name: /REQ-001/ }).check()
  await caseForm.getByLabel('Step 1 action').fill('Ring up one item and pay cash')
  await caseForm.getByLabel('Step 1 expected result').fill('A receipt prints')
  await dropdown(caseForm, 'Status').selectOption('Ready')
  await caseForm.getByRole('button', { name: 'Add test case' }).click()
  await expect(caseForm).toBeHidden()

  // A run of the case on build B135.
  await tab(page, /Test runs/)
  await expect(page.getByRole('heading', { name: 'No test runs yet' })).toBeVisible()
  await page.getByRole('button', { name: 'New test run' }).click()
  const runForm = dialog(page, 'New test run')
  await runForm.getByLabel('Run name').fill('UAT round 1')
  await runForm.getByLabel('Release').fill('4.2')
  await runForm.getByLabel('Build').fill('B135')
  await dropdown(runForm, 'Environment').selectOption('UAT')
  await runForm.getByRole('checkbox', { name: /TC-001/ }).check()
  await runForm.getByRole('button', { name: 'Create run with 1 case' }).click()
  await expect(runForm).toBeHidden()
  await expect(page.getByRole('heading', { name: 'UAT round 1' })).toBeVisible()

  // The step fails.
  await page.getByRole('button', { name: 'Run TC-001' }).click()
  const runCase = dialog(page, /^TC-001 · Cash sale prints a receipt/)
  await runCase.getByRole('group', { name: 'Step 1 result' }).getByRole('button', { name: 'Fail' }).click()
  await runCase.getByLabel('Step 1 actual result').fill('Nothing prints; the drawer opens')
  await expect(runCase.getByText('Failed', { exact: true })).toBeVisible()
  await runCase.getByRole('button', { name: 'Save result' }).click()
  await expect(runCase).toBeHidden()
  await expect(page.getByRole('row').filter({ hasText: 'TC-001' })).toContainText('Failed')
  await expect(page.getByText('0 passed · 1 failed · 0 blocked · 0 not run').first()).toBeVisible()

  // Not ready: the pass rate is 0%. No-go, with the reason.
  await tab(page, /Release readiness/)
  await expect(page.getByRole('heading', { name: 'Release 4.2: not ready' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Exit criteria' })).toContainText('Pass rate at least 95%')
  await expect(page.getByRole('region', { name: 'Requirements at risk' })).toContainText('REQ-001')
  await page.getByRole('region', { name: 'Sign-off' }).getByLabel('Note').fill('TC-001 fails: no receipt')
  await page.getByRole('button', { name: 'No-go' }).click()
  await expect(page.getByText('No-go recorded for release 4.2.')).toBeVisible()
  await shot(page, testInfo, '01-not-ready')

  // A passing retest in the same release makes it ready. Go.
  await tab(page, /Test runs/)
  await page.getByRole('button', { name: 'UAT round 1', exact: true }).click()
  await page.getByRole('button', { name: 'Retest failed (1)' }).click()
  const retest = dialog(page, 'Retest failed and blocked cases')
  await retest.getByLabel('Build').fill('B136')
  await retest.getByRole('button', { name: 'Create run with 1 case' }).click()
  await expect(retest).toBeHidden()
  await page.getByRole('button', { name: 'Run TC-001' }).click()
  const again = dialog(page, /^TC-001 · Cash sale prints a receipt/)
  await again.getByRole('button', { name: 'Pass all steps' }).click()
  await again.getByRole('button', { name: 'Save result' }).click()
  await expect(again).toBeHidden()

  await tab(page, /Release readiness/)
  await expect(page.getByRole('heading', { name: 'Release 4.2: ready to ship' })).toBeVisible()
  await page.getByRole('button', { name: 'Go', exact: true }).click()
  await expect(page.getByText('Go recorded for release 4.2.')).toBeVisible()
  const signoffs = page.getByRole('region', { name: 'Sign-off' }).getByRole('listitem')
  await expect(signoffs).toHaveCount(2)
  await expect(signoffs.first()).toContainText('Ready at the time')
  await shot(page, testInfo, '02-ready-go')
})
