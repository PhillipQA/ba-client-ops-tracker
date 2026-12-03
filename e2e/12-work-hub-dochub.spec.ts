/**
 * Work Hub › DocHub: the tab opens (its views download when first opened). The test account has no company DocHub
 * account, so the tab says how to set one up instead of listing documents; DocHub itself is never called.
 */
import { expect, test } from '@playwright/test'
import { ADMIN_STATE, open, shot } from './support/app'

test.use({ storageState: ADMIN_STATE })

test('Work Hub DocHub tab opens', async ({ page }, testInfo) => {
  await open(page, '/work-hub', 'Work Hub')
  await page.getByRole('group', { name: 'Work Hub source' }).getByRole('button', { name: 'DocHub' }).click()
  await expect(page.getByText('DocHub is not set up yet.')).toBeVisible()
  await expect(page.getByText('Something went wrong on this screen')).toHaveCount(0)
  await shot(page, testInfo, '01-dochub-tab')
})
