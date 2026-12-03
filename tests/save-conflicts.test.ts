import test from 'node:test'
import assert from 'node:assert/strict'
import { queueCloudStoreSave } from '../src/app/cloudStore'
import { mergeWorkspace } from '../src/app/workspaceMerge'
import { applyWorkspaceChanges, changeConflict, diffWorkspace } from '../src/shared/workspaceChanges'
import { browserChanges, withServerFields } from '../src/shared/workspaceOwnership'
import { appCopy, edit, statuses, stored, task, withFakes } from './support/workspace-server'

test('quick edits one after another all save, while the server moves its notification bookmark on', async () => {
  await withFakes(async ({ server, state }) => {
    // Two edits in a row: the second is queued while the first is still saving.
    state.screen = edit(state.screen, 'a', 'Done')
    const first = queueCloudStoreSave(state.screen)
    state.screen = edit(state.screen, 'b', 'Done')
    const second = queueCloudStoreSave(state.screen)
    await first
    await second
    assert.deepEqual(state.conflicts, [], 'no Save conflict box')
    assert.equal(statuses(server.data), 'a:Done b:Done c:Open')
    assert.deepEqual(server.data.jobRoles, stored().jobRoles, 'job roles are still there')
    assert.equal(server.data.notificationState.initializedAt, stored().notificationState.initializedAt)
  })
})

test('someone else saving first does not stop this save when they changed other records', async () => {
  await withFakes(async ({ server, state, moveNotificationsOn }) => {
    // Ben, elsewhere, blocks task c. His save moves the notification bookmark on too.
    server.data = {
      ...edit(server.data, 'c', 'Blocked'),
      notificationState: moveNotificationsOn(server.data),
    }
    server.version = 'v-ben'
    // This browser, still on the copy it loaded, completes task a.
    state.screen = edit(state.screen, 'a', 'Done')
    await queueCloudStoreSave(state.screen)
    assert.deepEqual(state.conflicts, [], 'no Save conflict box')
    assert.deepEqual(server.conflicts, [], 'the server took the change set')
    assert.equal(statuses(server.data), 'a:Done b:Open c:Blocked')
  })
})

test('the same field changed by two people still stops the save, as before', async () => {
  await withFakes(async ({ server, state }) => {
    server.data = edit(server.data, 'a', 'Blocked')
    server.version = 'v-ben'
    state.screen = edit(state.screen, 'a', 'Done')
    await assert.rejects(queueCloudStoreSave(state.screen), /same record \(items\[a\]\.status\)/)
    assert.equal(statuses(server.data), 'a:Blocked b:Open c:Open', 'Ben’s change is not overwritten')
  })
})

test('a merge takes the server’s copy of its own fields, and of fields the app does not hold', () => {
  const base = stored()
  const theirs = {
    ...base,
    notificationState: { ...base.notificationState, eventsThrough: '2026-12-02T08:00:00.000Z' },
    notifications: [{ id: 'n1', title: 'Due today', read: true }],
    workEvents: [{ id: 'server-1', action: 'updated' }, ...base.workEvents],
    legacyField: { kept: true },
  }
  // This browser: completes a, marked n1 read its own way and has a local preview of the history entry.
  const mine = {
    ...appCopy(edit(base, 'a', 'Done')),
    notifications: [{ id: 'n1', title: 'Due today', read: false, seen: true }],
    workEvents: [{ id: 'local-1', action: 'updated' }, ...base.workEvents],
  }
  const merged = mergeWorkspace<any>(base, mine, theirs)
  assert.ok(merged.ok, merged.ok ? '' : merged.clash)
  if (!merged.ok) return
  const data = merged.data as any
  assert.equal(statuses(data), 'a:Done b:Open c:Open', 'this browser’s edit is kept')
  assert.deepEqual(data.notificationState, theirs.notificationState)
  assert.deepEqual(data.notifications, theirs.notifications)
  assert.deepEqual(data.workEvents, theirs.workEvents)
  assert.deepEqual(data.jobRoles, base.jobRoles)
  assert.deepEqual(data.legacyField, { kept: true })
  // The app's own fields still clash as before.
  const clash = mergeWorkspace<any>(base, mine, { ...theirs, items: edit(base, 'a', 'Blocked').items })
  assert.equal(clash.ok, false)
  if (!clash.ok) assert.equal(clash.clash, 'items[a].status')
})

test('the browser’s copy is compared with the server’s fields filled in, so they are never sent', () => {
  const server = stored()
  const mine = appCopy(edit(server, 'a', 'Done'))
  const filled = withServerFields(mine, server) as any
  assert.deepEqual(filled.notificationState, server.notificationState)
  assert.deepEqual(filled.jobRoles, server.jobRoles)
  const changes = browserChanges(diffWorkspace(server, filled))
  assert.ok(changes)
  if (!changes) return
  assert.deepEqual(Object.keys(changes.collections), ['items'])
  assert.deepEqual(changes.set, {})
  assert.deepEqual(changes.unset, [])
  // Nothing to fill in: the same object back.
  const whole = { ...server }
  assert.equal(withServerFields(whole, server), whole)
})

test('the server ignores an older browser’s “deletes” of its own fields, so they cannot fail a save', () => {
  const before = stored()
  // An older browser: diffs its copy (without the server's fields) against the server's, as before this fix.
  const old = diffWorkspace(before, appCopy(edit(before, 'a', 'Done')))
  assert.ok(old)
  if (!old) return
  assert.deepEqual(old.unset.sort(), ['jobRoles', 'notificationState'])
  // Meanwhile someone else saved, and the notification bookmark moved on.
  const current = { ...before, notificationState: { ...before.notificationState, eventsThrough: 'later' } }
  assert.equal(changeConflict(current, old), 'notificationState', 'before: a conflict')
  const cleaned = browserChanges(old)
  assert.equal(changeConflict(current, cleaned), null, 'now: taken')
  const after = applyWorkspaceChanges(current, cleaned) as any
  assert.equal(statuses(after), 'a:Done b:Open c:Open')
  assert.equal(after.notificationState.eventsThrough, 'later', 'the server’s bookmark is untouched')
  assert.deepEqual(after.jobRoles, before.jobRoles, 'job roles are untouched')
  // Changes to its own lists are dropped too; the app's lists are kept.
  const lists = browserChanges({
    collections: {
      notifications: { upsert: [{ id: 'n1', read: true }], remove: [], base: { n1: 'x' } },
      items: { upsert: [task('a', { status: 'Done' })], remove: [], base: { a: 'y' } },
    },
    set: { workEvents: [], taskSettings: { statuses: [] } },
    unset: ['access'],
    setBase: { workEvents: 'z', taskSettings: 'w', access: 'v' },
  })
  assert.deepEqual(Object.keys(lists.collections), ['items'])
  assert.deepEqual(Object.keys(lists.set), ['taskSettings'])
  assert.deepEqual(lists.setBase, { taskSettings: 'w' })
  assert.deepEqual(lists.unset, [])
  assert.equal(browserChanges(null), null)
})

test('two quick changes to the same field are not a clash with this browser’s own earlier save', async () => {
  await withFakes(async ({ server, state }) => {
    // In Progress, then Done straight away: the second save is queued while the first is still going out.
    state.screen = edit(state.screen, 'a', 'In Progress')
    const first = queueCloudStoreSave(state.screen)
    state.screen = edit(state.screen, 'a', 'Done')
    const second = queueCloudStoreSave(state.screen)
    await first
    await second
    assert.deepEqual(state.conflicts, [])
    assert.equal(statuses(server.data), 'a:Done b:Open c:Open')
  })
})

test('when a save fails on the network, the next one still saves its edits', async () => {
  await withFakes(async ({ server, state }) => {
    server.failNext = 1
    state.screen = edit(state.screen, 'a', 'Done')
    const first = queueCloudStoreSave(state.screen)
    state.screen = edit(state.screen, 'b', 'Done')
    const second = queueCloudStoreSave(state.screen)
    await assert.rejects(first, /Failed to fetch/)
    await second
    assert.deepEqual(state.conflicts, [])
    assert.equal(statuses(server.data), 'a:Done b:Done c:Open', 'the failed edit went out with the next save')
  })
})
