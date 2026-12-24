/**
 * The database is the only copy of the workspace (src/app/cloudStore.ts): a server that is restarting is not taken for
 * one without a database, and edits a failed save left on the page are known about until they are saved.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  databaseProblem,
  hasUnsavedEdits,
  loadCloudStore,
  queueCloudStoreSave,
  resetCloudSession,
} from '../src/app/cloudStore'
import { edit, statuses, withFakes } from './support/workspace-server'

async function loadWith(answer: () => Response) {
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => answer()) as typeof fetch
  try {
    resetCloudSession()
    return await loadCloudStore()
  } finally {
    resetCloudSession()
    globalThis.fetch = realFetch
  }
}

test('a 503 from the host while the app restarts is a failed load, not a server without a database', async () => {
  await assert.rejects(
    loadWith(() => new Response('<h1>Service Unavailable</h1>', { status: 503 })),
    /Could not load the cloud database/,
  )
  const none = await loadWith(() => Response.json({ configured: false, data: null }, { status: 503 }))
  assert.equal(none.configured, false)
})

test('edits a failed save left on the page count as unsaved until the next change saves them too', async () => {
  await withFakes(async ({ server, state }) => {
    assert.equal(hasUnsavedEdits(), false)
    server.failNext = 1
    state.screen = edit(state.screen, 'a', 'Done')
    await assert.rejects(queueCloudStoreSave(state.screen), /Failed to fetch/)
    assert.equal(hasUnsavedEdits(), true)

    state.screen = edit(state.screen, 'b', 'Done')
    await queueCloudStoreSave(state.screen)
    assert.equal(hasUnsavedEdits(), false)
    assert.equal(statuses(server.data), 'a:Done b:Done c:Open', 'both changes are in the database')
  })
})

test('a network failure is said in plain words; the server’s own message is kept', () => {
  assert.match(databaseProblem(new TypeError('Failed to fetch'), 'x'), /could not be reached/)
  assert.equal(databaseProblem(new Error('Edit access is required.'), 'x'), 'Edit access is required.')
  assert.equal(databaseProblem(undefined, 'x'), 'x')
})
