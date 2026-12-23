/** Tasks: create one, change it in the editor, complete it, and archive it; edit one with browser storage full. */
import { expect, test } from '@playwright/test'
import { ADMIN_STATE, createClient, createTask, dialog, dropdown, saved, shot, taskRow } from './support/app'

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

  // The browser's copy of the workspace is kept in IndexedDB instead, and the app still starts with storage full.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        if (!(await indexedDB.databases()).some(db => db.name === 'ba-client-ops-tracker')) return []
        return new Promise<string[]>(resolve => {
          const request = indexedDB.open('ba-client-ops-tracker')
          request.onerror = () => resolve([])
          request.onsuccess = () => {
            const db = request.result
            if (!db.objectStoreNames.contains('copies')) {
              db.close()
              resolve([])
              return
            }
            const keys = db.transaction('copies').objectStore('copies').getAllKeys()
            keys.onsuccess = () => {
              db.close()
              resolve(keys.result.map(String))
            }
            keys.onerror = () => resolve([])
          }
        })
      }),
    )
    .toContainEqual(expect.stringMatching(/^ba-client-ops-tracker-v2:/))
  await page.reload()
  await expect(taskRow(page, title)).toContainText('High')
})
