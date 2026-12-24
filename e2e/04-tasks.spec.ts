/**
 * Tasks: create one, change it in the editor, complete it, and archive it; edit one with browser storage
 * full; and what shows when the workspace cannot be loaded.
 */
import { expect, test } from '@playwright/test'
import { ADMIN_STATE, createClient, createTask, dialog, dropdown, heading, saved, shot, taskRow } from './support/app'

test.use({ storageState: ADMIN_STATE })

test('create, edit, complete and archive a task', async ({ page }, testInfo) => {
  const client = await createClient(page)
  const title = await createTask(page, { client })
  const row = taskRow(page, title)
  await expect(row).toBeVisible()
  await expect(row).toContainText(client)
  await shot(page, testInfo, '01-task-created')

  await row.getByRole('button', { name: 'Edit task' }).click()
  const editor = dialog(page, 'Edit task')
  await expect(editor).toBeVisible()
  // Priority is under Details, which starts folded.
  await editor.locator('summary', { hasText: 'Details' }).click()
  await dropdown(editor, 'Priority').selectOption('High')
  await shot(page, testInfo, '02-task-editor')
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await expect(editor).toBeHidden()
  await saved(page)
  await expect(row).toContainText('High')

  await row.getByRole('button', { name: 'Mark task completed' }).click()
  await saved(page)
  await expect(row.getByRole('button', { name: 'Archive task' })).toBeVisible()
  await shot(page, testInfo, '03-task-completed')

  await row.getByRole('button', { name: 'Archive task' }).click()
  await saved(page)
  await expect(taskRow(page, title)).toHaveCount(0)
  await page.getByRole('button', { name: /^Archived/ }).click()
  await expect(taskRow(page, title)).toBeVisible()
  await shot(page, testInfo, '04-task-archived')
})

test('an edit is saved when this browser’s storage is full', async ({ page }, testInfo) => {
  const client = await createClient(page)
  const title = await createTask(page, { client })
  // localStorage filled to its quota, as a workspace past about 5 MB did: every edit then failed with "Setting the
  // value of … exceeded the quota", even edits the server had saved.
  const full = await page.evaluate(() => {
    localStorage.setItem('ba-client-ops-tracker-v2:left-by-an-older-version', '{}')
    let size = 1024 * 1024
    for (let filler = 0; size >= 1 && filler < 100; ) {
      try {
        localStorage.setItem(`e2e-storage-filler-${filler}`, 'x'.repeat(size))
        filler += 1
      } catch {
        size = Math.floor(size / 2)
      }
    }
    try {
      localStorage.setItem('e2e-storage-probe', 'x'.repeat(1000))
      return false
    } catch {
      return true
    }
  })
  expect(full).toBe(true)

  const row = taskRow(page, title)
  await row.getByRole('button', { name: 'Edit task' }).click()
  const editor = dialog(page, 'Edit task')
  await editor.locator('summary', { hasText: 'Details' }).click()
  await dropdown(editor, 'Priority').selectOption('High')
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await expect(editor).toBeHidden()
  await saved(page)
  await expect(row).toContainText('High')
  await shot(page, testInfo, '05-saved-with-storage-full')

  // The database is the only copy: after a reload the edit is there, and this browser holds no workspace, not even the
  // copy an older version of the app left.
  await page.reload()
  await expect(taskRow(page, title)).toContainText('High')
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const kept = Object.keys(localStorage).filter(key => key.startsWith('ba-client-ops-tracker-v'))
        if (!(await indexedDB.databases()).some(db => db.name === 'ba-client-ops-tracker')) return kept
        return new Promise<string[]>((resolve, reject) => {
          const request = indexedDB.open('ba-client-ops-tracker')
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const db = request.result
            const keys = db.transaction('copies').objectStore('copies').getAllKeys()
            keys.onerror = () => reject(keys.error)
            keys.onsuccess = () => {
              db.close()
              resolve([...kept, ...keys.result.map(String)])
            }
          }
        })
      }),
    )
    .toEqual([])
})

test('a workspace that cannot be loaded says so, and loads on Try again', async ({ page }, testInfo) => {
  // What the host answers while the app restarts.
  await page.route('**/api/store', route => route.fulfill({ status: 503, body: 'Service Unavailable' }))
  await page.goto('/tasks')
  await expect(page.getByRole('heading', { name: 'The workspace could not be loaded' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New task' })).toHaveCount(0)
  await shot(page, testInfo, '06-workspace-unavailable')
  await page.unroute('**/api/store')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(heading(page, 'Tasks')).toBeVisible()
  await saved(page)
})
