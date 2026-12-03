import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mergeWorkspace } from '../src/app/workspaceMerge'

// The server rebuilds RTM history for every save (reconcileRtm with its own event ids and times), so a save that
// creates or changes an RTM always comes back adjusted. cloudStore then merges: base = what was saved, mine = what is
// on screen, theirs = what the server stored (useCloudSync onMerged).

const history = (id: string, at: string) => ({ id, at, summary: 'REQ-001 · Testing: linked work updated' })
// reconcileRtm stamps updatedAt and adds history with the time and ids of whoever reconciles: browser, then server.
const matrix = (updatedAt: string, events: string[]) => ({
  id: 'm1',
  name: 'Payments RTM',
  requirements: [],
  updatedAt,
  history: events.map(id => history(id, updatedAt)),
})
const workspace = (rtms: object[]) => ({ schemaVersion: 6, items: [], rtms })

test('a new RTM saved before it is on screen clashes with the history the server wrote for it', () => {
  const saved = workspace([matrix('2026-12-03T01:00:00.000Z', ['browser'])])
  const stored = workspace([matrix('2026-12-03T01:00:00.400Z', ['server'])])
  const merged = mergeWorkspace(saved, workspace([]), stored)
  assert.equal(merged.ok, false, 'the screen without the RTM reads as a delete of a record the server changed')
  if (!merged.ok) assert.match(merged.clash, /rtms\[m1\]/)
})

test('with the RTM on screen first, the server copy is simply taken in', () => {
  const saved = workspace([matrix('2026-12-03T01:00:00.000Z', ['browser'])])
  const stored = workspace([matrix('2026-12-03T01:00:00.400Z', ['server'])])
  const merged = mergeWorkspace(saved, saved, stored)
  assert.ok(merged.ok)
  if (!merged.ok) return
  const rtm = merged.data.rtms[0] as any
  assert.equal(rtm.updatedAt, '2026-12-03T01:00:00.400Z')
  assert.deepEqual(
    rtm.history.map((event: any) => event.id),
    ['server'],
  )
})

test('an edit that changes RTM history (a linked task, say) is merged the same way when shown first', () => {
  const old = workspace([matrix('2026-12-01T09:00:00.000Z', ['created'])])
  const saved = workspace([matrix('2026-12-03T01:00:00.000Z', ['browser', 'created'])])
  const stored = workspace([matrix('2026-12-03T01:00:00.400Z', ['server', 'created'])])
  const before = mergeWorkspace(saved, old, stored)
  assert.equal(before.ok, false, 'old screen: a clash')
  if (!before.ok) assert.match(before.clash, /rtms\[m1\]\.updatedAt/)
  assert.ok(mergeWorkspace(saved, saved, stored).ok, 'edit on screen: merged')
})

test('RTM saves and task edits put the change on screen before queueing the save, and undo it if the save fails', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  const rtmSave = read('src/app/state/useWorkspaceSave.ts')
  const rtmBody = rtmSave.slice(rtmSave.indexOf('const saveRtms'), rtmSave.indexOf('const saveLifecycleRecord'))
  assert.ok(rtmBody.indexOf('setStore(savedState)') > -1)
  assert.ok(rtmBody.indexOf('setStore(savedState)') < rtmBody.indexOf('queueCloudStoreSave(savedState)'))
  assert.match(rtmBody, /undo\(\)\s+throw error/)
  const taskSave = read('src/app/state/useTaskActions.ts')
  const queued = taskSave.indexOf('queueCloudStoreSave(candidate)')
  assert.ok(
    taskSave.lastIndexOf('setStore(candidate)', queued) > taskSave.lastIndexOf("cloudStatus !== 'local'", queued),
  )
  assert.match(
    taskSave,
    /if \(storeRef\.current === candidate\) \{\s+storeRef\.current = current\s+setStore\(current\)/,
  )
})
