/**
 * Requirements & Traceability › Test cases › Suggest with AI: the Document Agent's suggestions are reviewed, and only
 * the ones kept are saved, as Draft. The Document Agent itself is stubbed here (its route is covered by unit tests).
 */
import { expect, test } from '@playwright/test'
import { ADMIN_STATE, createClient, dialog, dropdown, open, pick, saved, shot, unique } from './support/app'

test.use({ storageState: ADMIN_STATE })

test('suggest test cases with AI, keep one, and save it as Draft', async ({ page }, testInfo) => {
  await page.route('**/api/requirements/ai/provider', route =>
    route.fulfill({ json: { enabled: true, provider: 'gemini', name: 'Gemini', model: 'gemini-2.5-flash' } }),
  )
  let asked: any = null
  await page.route('**/api/requirements/test-cases/suggest', async route => {
    asked = route.request().postDataJSON()
    const requirementIds = [asked.requirementIds[0]]
    const fields = (title: string, type: string, action: string, expected: string) => ({
      code: '',
      title,
      requirementIds,
      type,
      priority: 'High',
      status: 'Draft',
      preconditions: 'A cashier is signed in',
      testData: '',
      steps: [{ action, expected }],
      ownerId: '',
    })
    await route.fulfill({
      json: {
        suggestions: [
          {
            key: 's1',
            fields: fields(
              'Five wrong PINs lock the cashier',
              'Negative',
              'Enter a wrong PIN five times',
              'The account locks',
            ),
            why: 'Covers the lockout rule.',
            quote: null,
          },
          {
            key: 's2',
            fields: fields(
              'Four wrong PINs do not lock',
              'Negative',
              'Enter a wrong PIN four times',
              'The account stays open',
            ),
            why: 'Boundary below the limit.',
            quote: null,
          },
        ],
        unclear: [],
        notes: ['The requirement does not say how long the lock lasts.'],
        provider: 'Gemini',
        model: 'gemini-2.5-flash',
      },
    })
  })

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
  await page.getByRole('button', { name: 'Suggest with AI' }).click()
  const suggest = dialog(page, 'Suggest test cases with AI')
  await expect(suggest.getByRole('checkbox', { name: /REQ-001/ })).toBeChecked()
  await suggest.getByRole('checkbox', { name: /Send the chosen requirements/ }).check()
  await shot(page, testInfo, '01-suggest')
  await suggest.getByRole('button', { name: 'Suggest test cases' }).click()

  await expect(suggest.getByText('The requirement does not say how long the lock lasts.')).toBeVisible()
  await expect(suggest.getByRole('textbox', { name: 'Suggested title' })).toHaveCount(2)
  await suggest.getByRole('checkbox', { name: 'Keep Four wrong PINs do not lock' }).uncheck()
  await shot(page, testInfo, '02-review')
  await suggest.getByRole('button', { name: 'Save 1 as Draft' }).click()
  await expect(suggest).toBeHidden()
  expect(asked.consent).toBe(true)
  expect(asked.provider).toBe('gemini')

  const row = page.getByRole('row').filter({ hasText: 'Five wrong PINs lock the cashier' })
  await expect(row).toContainText('TC-001')
  await expect(row).toContainText('Draft')
  await expect(page.getByRole('row').filter({ hasText: 'Four wrong PINs do not lock' })).toHaveCount(0)
  await expect(page.getByText('1 test case added as Draft. Review and set them Ready.')).toBeVisible()
})
