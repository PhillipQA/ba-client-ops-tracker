import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import {
  loadCloudStore,
  queueCloudStoreSave,
  resetCloudSession,
  SAVE_DELAY_MS,
  SAVE_MAX_WAIT_MS,
  saveBeforeLeaving,
  scheduleCloudStoreSave,
  waitForCloudSaves,
} from '../src/app/cloudStore'
import { edit, statuses, withFakes } from './support/workspace-server'

/** Runs `run` with the clock under the test's control (setTimeout and Date), starting at 0. */
async function withClock(run: () => Promise<void>) {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 })
  try {
    await run()
  } finally {
    mock.timers.reset()
  }
}

const changedIds = (request: { changes: any }) =>
  (request.changes.collections.items?.upsert || []).map((item: any) => item.id).join(',')

test('quick edits go out together, a second after the last one', async () => {
  assert.equal(SAVE_DELAY_MS, 1000)
  assert.equal(SAVE_MAX_WAIT_MS, 5000)
  await withFakes(({ server, state }) =>
    withClock(async () => {
      const saves: Promise<any>[] = []
      for (const id of ['a', 'b', 'c']) {
        state.screen = edit(state.screen, id, 'Done')
        saves.push(scheduleCloudStoreSave(state.screen))
        mock.timers.tick(400)
      }
      mock.timers.tick(599)
      await Promise.resolve()
      assert.equal(server.requests.length, 0, 'still waiting: the last edit was under a second ago')
      mock.timers.tick(1)
      const results = await Promise.all(saves)
      assert.equal(server.requests.length, 1, 'one save for the three edits')
      assert.equal(changedIds(server.requests[0]), 'a,b,c')
      assert.deepEqual(
        results.map(result => result.configured),
        [true, true, true],
        'each edit learns it was saved',
      )
      assert.equal(statuses(server.data), 'a:Done b:Done c:Done')
      assert.deepEqual(state.conflicts, [])
    }),
  )
})

test('steady editing still saves at least every five seconds', async () => {
  await withFakes(({ server, state }) =>
    withClock(async () => {
      const saves: Promise<any>[] = []
      // An edit every half second for six seconds: never a full second's pause.
      for (let step = 0; step < 12; step++) {
        state.screen = edit(state.screen, 'a', `Step ${step}`)
        saves.push(scheduleCloudStoreSave(state.screen))
        mock.timers.tick(500)
      }
      // The first ten edits (up to five seconds after the first) went out together.
      await Promise.all(saves.slice(0, 10))
      assert.equal(server.requests.length, 1)
      assert.equal(server.data.items[0].status, 'Step 9')
      mock.timers.tick(1000)
      await Promise.all(saves)
      assert.equal(server.requests.length, 2)
      assert.equal(server.data.items[0].status, 'Step 11')
    }),
  )
})

test('a save made straight away goes after the edits still waiting, so the order is kept', async () => {
  await withFakes(({ server, state }) =>
    withClock(async () => {
      state.screen = edit(state.screen, 'a', 'Done')
      const waiting = scheduleCloudStoreSave(state.screen)
      state.screen = edit(state.screen, 'b', 'Done')
      await queueCloudStoreSave(state.screen)
      await waiting
      assert.deepEqual(server.requests.map(changedIds), ['a', 'b'])
      assert.equal(statuses(server.data), 'a:Done b:Done c:Open')
    }),
  )
})

test('waiting for saves, or loading the workspace, sends the waiting edits first', async () => {
  await withFakes(({ server, state }) =>
    withClock(async () => {
      state.screen = edit(state.screen, 'a', 'Done')
      const first = scheduleCloudStoreSave(state.screen)
      await waitForCloudSaves()
      await first
      assert.equal(server.requests.length, 1, 'sent without waiting the second')

      state.screen = edit(state.screen, 'b', 'Done')
      const second = scheduleCloudStoreSave(state.screen)
      const loaded = await loadCloudStore<any>()
      await second
      assert.equal(server.requests.length, 2)
      assert.equal(statuses(loaded.data), 'a:Done b:Done c:Open', 'the refresh has the edit, so it is not lost')
    }),
  )
})

test('leaving the page sends the waiting edits at once, as a request that outlives the page', async () => {
  await withFakes(({ server, state }) =>
    withClock(async () => {
      state.screen = edit(state.screen, 'a', 'Done')
      const save = scheduleCloudStoreSave(state.screen)
      saveBeforeLeaving()
      await save
      assert.equal(server.requests.length, 1)
      assert.equal(server.requests[0].keepalive, true)

      // Too big for a keepalive request (64 KB at most): an ordinary one.
      state.screen = {
        ...state.screen,
        items: state.screen.items.map((item: any) => (item.id === 'b' ? { ...item, notes: 'x'.repeat(70_000) } : item)),
      }
      const big = scheduleCloudStoreSave(state.screen)
      saveBeforeLeaving()
      await big
      assert.equal(server.requests[1].keepalive, false)
      // Nothing waiting: nothing to do.
      saveBeforeLeaving()
      assert.equal(server.requests.length, 2)
    }),
  )
})

test('signing out drops edits still waiting, and a conflict stops them instead of saving them later', async () => {
  await withFakes(({ server, state }) =>
    withClock(async () => {
      const dropped = scheduleCloudStoreSave(edit(state.screen, 'a', 'Done'))
      resetCloudSession()
      await assert.rejects(dropped, /session changed/)
      mock.timers.tick(SAVE_MAX_WAIT_MS)
      assert.equal(server.requests.length, 0)
    }),
  )
  await withFakes(({ server, state }) =>
    withClock(async () => {
      // Ben has blocked task a meanwhile; this browser completes it, then edits task c.
      server.data = edit(server.data, 'a', 'Blocked')
      server.version = 'v-ben'
      state.screen = edit(state.screen, 'a', 'Done')
      const clashing = queueCloudStoreSave(state.screen)
      state.screen = edit(state.screen, 'c', 'Done')
      const after = scheduleCloudStoreSave(state.screen)
      await assert.rejects(clashing, /same record \(items\[a\]\.status\)/)
      await assert.rejects(after, /same record/)
      mock.timers.tick(SAVE_MAX_WAIT_MS)
      await Promise.resolve()
      assert.equal(server.requests.length, 1, 'only the clashing save was sent')
      assert.equal(statuses(server.data), 'a:Blocked b:Open c:Open')
      assert.equal(state.conflicts.length, 1, 'the Save conflict box appears once')
    }),
  )
})

test('an edit undone before it goes out sends nothing', async () => {
  await withFakes(({ server, state }) =>
    withClock(async () => {
      const original = state.screen
      const done = scheduleCloudStoreSave(edit(original, 'a', 'Done'))
      const undone = scheduleCloudStoreSave(original)
      mock.timers.tick(SAVE_DELAY_MS)
      const results = await Promise.all([done, undone])
      assert.deepEqual(
        results.map(result => result.configured),
        [true, true],
      )
      assert.equal(server.requests.length, 0)
    }),
  )
})
