/**
 * Requirements & Traceability › QA dashboard: an RTM whose only case failed and then passed its retest shows a 100%
 * pass rate, 0% first-time pass and 1 retest, its newest release, and both tests in the activity chart; its name opens
 * the RTM. Filtered to the test's own client, so other tests' data doesn't change the numbers.
 */
import { expect, test, type Page } from '@playwright/test'
import { ADMIN_STATE, createClient, dialog, dropdown, open, pick, saved, shot, unique } from './support/app'

test.use({ storageState: ADMIN_STATE })

const tab = (page: Page, name: RegExp) =>
  page.getByRole('navigation', { name: 'RTM views' }).getByRole('button', { name }).click()

test('the QA dashboard shows pass rate, first-time pass, retests and the day’s tests for an RTM', async ({
  page,
}, testInfo) => {
  const client = await createClient(page)
  const project = unique('E2E Project')
  const rtm = unique('E2E Dashboard RTM')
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
  await rtmForm.getByLabel('RTM name').fill(rtm)
  await pick(rtmForm, 'Client', client)
  await dropdown(rtmForm, 'Project').selectOption({ label: project })
  await rtmForm.getByRole('button', { name: 'Create RTM' }).click()
  await expect(rtmForm).toBeHidden()
  await saved(page)

  await page.getByRole('button', { name: 'Add requirement' }).click()
  const reqForm = dialog(page, 'Add requirement')
  await reqForm.getByLabel('Procedure / Requirement').fill('Void a sale before payment')
  await reqForm.getByRole('button', { name: 'Add requirement' }).click()
  await expect(reqForm).toBeHidden()
  await saved(page)

  await tab(page, /Test cases/)
  await page.getByRole('button', { name: 'Add test case' }).first().click()
  const caseForm = dialog(page, 'Add test case')
  await caseForm.getByLabel('Title').fill('Void clears the sale')
  await caseForm.getByRole('checkbox', { name: /REQ-001/ }).check()
  await caseForm.getByLabel('Step 1 action').fill('Ring up one item and press Void')
  await caseForm.getByLabel('Step 1 expected result').fill('The sale is cleared')
  await dropdown(caseForm, 'Status').selectOption('Ready')
  await caseForm.getByRole('button', { name: 'Add test case' }).click()
  await expect(caseForm).toBeHidden()

  // First run: the case fails. Retest on the next build: it passes.
  await tab(page, /Test runs/)
  await page.getByRole('button', { name: 'New test run' }).click()
  const runForm = dialog(page, 'New test run')
  await runForm.getByLabel('Run name').fill('SIT round 1')
  await runForm.getByLabel('Release').fill('5.0')
  await runForm.getByLabel('Build').fill('B200')
  await dropdown(runForm, 'Environment').selectOption('SIT')
  await runForm.getByRole('checkbox', { name: /TC-001/ }).check()
  await runForm.getByRole('button', { name: 'Create run with 1 case' }).click()
  await expect(runForm).toBeHidden()
  await page.getByRole('button', { name: 'Run TC-001' }).click()
  const runCase = dialog(page, /^TC-001 · Void clears the sale/)
  await runCase.getByRole('group', { name: 'Step 1 result' }).getByRole('button', { name: 'Fail' }).click()
  await runCase.getByLabel('Step 1 actual result').fill('The item stays on the receipt')
  await runCase.getByRole('button', { name: 'Save result' }).click()
  await expect(runCase).toBeHidden()
  await page.getByRole('button', { name: 'Retest failed (1)' }).click()
  const retest = dialog(page, 'Retest failed and blocked cases')
  await retest.getByLabel('Build').fill('B201')
  await retest.getByRole('button', { name: 'Create run with 1 case' }).click()
  await expect(retest).toBeHidden()
  await page.getByRole('button', { name: 'Run TC-001' }).click()
  const again = dialog(page, /^TC-001 · Void clears the sale/)
  await again.getByRole('button', { name: 'Pass all steps' }).click()
  await again.getByRole('button', { name: 'Save result' }).click()
  await expect(again).toBeHidden()

  // The dashboard, for this client only.
  await open(page, '/requirements', 'Requirements & Traceability')
  await page.getByRole('button', { name: 'QA dashboard' }).click()
  await expect(page.getByRole('heading', { name: 'QA dashboard' })).toBeVisible()
  await pick(page.locator('.rtm-qa-dash .rtm-filters'), 'Client', client)
  const rtms = page.getByRole('region', { name: 'RTMs' })
  await expect(rtms.getByRole('heading', { name: 'RTMs (1)' })).toBeVisible()
  const row = rtms.getByRole('row').filter({ hasText: rtm })
  // Requirements passed, pass rate, first-time pass, retests, failed, blocked, not run.
  await expect(row.getByRole('cell').nth(1)).toContainText('1/1')
  await expect(row.getByRole('cell').nth(2)).toHaveText('100%')
  await expect(row.getByRole('cell').nth(3)).toHaveText('0%')
  await expect(row.getByRole('cell').nth(4)).toHaveText('1')
  await expect(row.getByRole('cell').nth(5)).toHaveText('0')
  await expect(row).toContainText('5.0: ready')
  // The table fits a desktop screen: no sideways scrolling.
  const table = rtms.locator('.rtm-qa-dash-table')
  expect(await table.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)

  const totals = page.getByLabel('QA totals')
  await expect(totals).toContainText('100%Pass rate')
  await expect(totals).toContainText('0%First-time pass')
  await expect(totals).toContainText('1Retests')
  await expect(page.getByRole('region', { name: 'QA ticket queues' })).toBeVisible()

  // Today's bar holds both tests; hovering it shows them.
  const today = page.getByRole('img', { name: /: 1 passed, 1 failed, 0 blocked$/ })
  await expect(today).toHaveCount(1)
  await today.hover()
  await expect(page.getByRole('tooltip')).toContainText('Passed 1')
  await expect(page.getByRole('tooltip')).toContainText('Failed 1')
  // Today is the right-most bar: its tooltip opens to the left, inside the chart.
  const chart = await page.getByRole('region', { name: 'Testing activity' }).boundingBox()
  const tip = await page.getByRole('tooltip').boundingBox()
  expect(tip!.x).toBeGreaterThanOrEqual(chart!.x)
  expect(tip!.x + tip!.width).toBeLessThanOrEqual(chart!.x + chart!.width)
  expect(tip!.y).toBeGreaterThanOrEqual(chart!.y)
  await shot(page, testInfo, '01-dashboard')

  // The RTM's name opens it.
  await row.getByRole('button', { name: rtm }).click()
  await expect(page.getByRole('navigation', { name: 'RTM views' })).toBeVisible()
  await expect(page.getByRole('heading', { name: rtm })).toBeVisible()
})
