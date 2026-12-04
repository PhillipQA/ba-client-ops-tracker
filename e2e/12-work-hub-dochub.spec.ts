/**
 * Work Hub › DocHub: the tab opens (its views download when first opened). The test account has no company DocHub
 * account, so the tab says how to set one up instead of listing documents; DocHub itself is never called. The second
 * test stubs DocHub as set up to open Upload to DocHub and fill in signers' emails from their names.
 */
import { expect, test } from '@playwright/test'
import { ADMIN_STATE, createClient, open, shot } from './support/app'

test.use({ storageState: ADMIN_STATE })

test('Work Hub DocHub tab opens', async ({ page }, testInfo) => {
  await open(page, '/work-hub', 'Work Hub')
  await page.getByRole('group', { name: 'Work Hub source' }).getByRole('button', { name: 'DocHub' }).click()
  await expect(page.getByText('DocHub is not set up yet.')).toBeVisible()
  await expect(page.getByText('Something went wrong on this screen')).toHaveCount(0)
  await shot(page, testInfo, '01-dochub-tab')
})

test('Upload to DocHub fills in a signer’s email from their name, as in Document Creation', async ({
  page,
}, testInfo) => {
  // A client whose primary contact is Pat Tester <pat.tester@example.com>.
  await createClient(page)
  // DocHub itself is stubbed: set up, with no documents yet.
  await page.route('**/api/dochub/status', route => route.fulfill({ json: { enabled: true } }))
  await page.route('**/api/dochub/documents', route => route.fulfill({ json: { documents: [], revision: '1' } }))
  await open(page, '/work-hub', 'Work Hub')
  await page.getByRole('group', { name: 'Work Hub source' }).getByRole('button', { name: 'DocHub' }).click()
  await page.getByRole('button', { name: 'Upload to DocHub' }).click()
  const form = page.getByRole('dialog', { name: 'Upload to DocHub' })

  // Choosing a suggestion fills in the name and the email.
  await form.getByRole('combobox', { name: 'Signer 1 name' }).fill('Pat Tes')
  await form
    .getByRole('option', { name: /Pat Tester/ })
    .first()
    .click()
  await expect(form.getByRole('combobox', { name: 'Signer 1 name' })).toHaveValue('Pat Tester')
  await expect(form.getByLabel('Signer 1 email')).toHaveValue('pat.tester@example.com')

  // A full name typed and left: its one known email is filled in; a different name takes it out again.
  await form.getByRole('button', { name: 'Add signer' }).click()
  const second = form.getByRole('combobox', { name: 'Signer 2 name' })
  await second.fill('Pat Tester')
  await second.press('Escape')
  await form.getByLabel('Signer 2 email').focus()
  await expect(form.getByLabel('Signer 2 email')).toHaveValue('pat.tester@example.com')
  await shot(page, testInfo, '02-signer-emails')
  await second.fill('Somebody New')
  await expect(form.getByLabel('Signer 2 email')).toHaveValue('')
})
