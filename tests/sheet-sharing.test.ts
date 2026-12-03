import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_SHEET_EDITOR_DOMAINS,
  domainEditPermission,
  shareSheetWithDomains,
  sheetEditorDomains,
} from '../server/integrations/sheet-sharing'

test('new tracker Sheets are editable at iripple.com and iripple.net unless the setting says otherwise', () => {
  assert.equal(DEFAULT_SHEET_EDITOR_DOMAINS, 'iripple.com,iripple.net')
  assert.deepEqual(sheetEditorDomains(undefined), ['iripple.com', 'iripple.net'])
  // Written loosely: "@", capitals, spaces, semicolons, repeats and junk are tidied.
  assert.deepEqual(sheetEditorDomains(' @IRipple.com; iripple.net, iripple.com  not-a-domain '), [
    'iripple.com',
    'iripple.net',
  ])
  // Empty: the maker only, as before.
  assert.deepEqual(sheetEditorDomains(''), [])
})

test('each domain gets edit rights with the link, without the Sheet being listed in their Drive search', () => {
  assert.deepEqual(domainEditPermission('iripple.com'), {
    role: 'writer',
    type: 'domain',
    domain: 'iripple.com',
    allowFileDiscovery: false,
  })
})

test('a domain Google refuses is skipped and logged, and the others are still shared', async () => {
  const calls: string[] = []
  const warnings: string[] = []
  const drive = {
    async shareWithDomain(id: string, domain: string) {
      calls.push(`${id}:${domain}`)
      if (domain === 'iripple.net') throw new Error('Google Drive: The specified domain is invalid or not applicable.')
    },
  }
  const result = await shareSheetWithDomains(drive, 'sheet-1', ['iripple.com', 'iripple.net'], m => warnings.push(m))
  assert.deepEqual(calls, ['sheet-1:iripple.com', 'sheet-1:iripple.net'])
  assert.deepEqual(result, { shared: ['iripple.com'], skipped: ['iripple.net'] })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /iripple\.net.*specified domain is invalid/)
  assert.deepEqual(await shareSheetWithDomains(drive, 'sheet-2', []), { shared: [], skipped: [] })
})

test('the account Drive shares each new tracker Sheet with them, and says so', () => {
  const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const drive = source('server/integrations/google-drive.ts')
  assert.match(drive, /body: JSON\.stringify\(domainEditPermission\(domain\)\)/)
  assert.match(drive, /await shareSheetWithDomains\(drive, spreadsheetId, sheetEditorDomains\(\)\)/)
  assert.match(drive, /editorDomains: shared/)
  assert.match(source('server/trackers/tracker-source-routes.ts'), /editorDomains = made\.editorDomains \|\| \[\]/)
  assert.match(source('src/features/trackers/TrackerScreen.tsx'), /can edit it with the link/)
})
