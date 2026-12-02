import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isStartedStatus, nextWorkingDay, withStartedSubtaskDates } from '../src/features/tasks/subtaskStart'

const settings = {
  statuses: [
    { id: 'open', label: 'Open', closed: false },
    { id: 'in-progress', label: 'In Progress', closed: false },
    { id: 'ongoing', label: 'Ongoing', closed: false },
    { id: 'blocked', label: 'Blocked', closed: false },
    { id: 'resolved', label: 'Resolved', closed: true },
  ],
}
// Wednesday 2 December 2026.
const WEDNESDAY = '2026-12-02'
const sub = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  parentTaskId: 'parent',
  status: 'Open',
  dueDate: '2026-12-20',
  followUpDate: '2026-12-10',
  ...extra,
})
const set = (items: any[], id: string, change: Record<string, unknown>) =>
  items.map(item => (item.id === id ? { ...item, ...change } : item))

test('the next working day skips the weekend', () => {
  assert.equal(nextWorkingDay('2026-11-30'), '2026-12-01', 'Monday → Tuesday')
  assert.equal(nextWorkingDay('2026-12-03'), '2026-12-04', 'Thursday → Friday')
  assert.equal(nextWorkingDay('2026-12-04'), '2026-12-07', 'Friday → Monday')
  assert.equal(nextWorkingDay('2026-12-05'), '2026-12-07', 'Saturday → Monday')
  assert.equal(nextWorkingDay('2026-12-06'), '2026-12-07', 'Sunday → Monday')
  assert.equal(nextWorkingDay('2026-12-31'), '2027-01-01', 'across the year')
  assert.equal(nextWorkingDay('2028-02-28'), '2028-02-29', 'leap day')
})

test('In Progress and Ongoing count as started, however they are written; closed statuses never do', () => {
  for (const status of ['In Progress', 'in progress', 'In-Progress', 'InProgress', 'Ongoing', 'On going', 'ONGOING'])
    assert.equal(isStartedStatus(status), true, status)
  for (const status of ['Open', 'Blocked', 'Resolved', 'Progressing', '', undefined])
    assert.equal(isStartedStatus(status), false, String(status))
  assert.equal(isStartedStatus('Ongoing', { statuses: [{ id: 'x', label: 'Ongoing', closed: true }] }), false)
})

test('a subtask set to In Progress is followed up today and due the next working day, replacing its dates', () => {
  const before = [sub('a'), sub('b')]
  const after = withStartedSubtaskDates(before, set(before, 'a', { status: 'In Progress' }), settings, WEDNESDAY)
  assert.deepEqual(after[0], { ...before[0], status: 'In Progress', followUpDate: WEDNESDAY, dueDate: '2026-12-03' })
  assert.equal(after[1], before[1], 'other subtasks are untouched')
  // Ongoing too, and on a Friday the due date is Monday.
  const friday = withStartedSubtaskDates(before, set(before, 'b', { status: 'Ongoing' }), settings, '2026-12-04')
  assert.equal(friday[1].followUpDate, '2026-12-04')
  assert.equal(friday[1].dueDate, '2026-12-07')
  // Moving from In Progress to Ongoing is setting it to Ongoing: the dates are set again.
  const started = [sub('a', { status: 'In Progress', dueDate: '2026-12-03', followUpDate: WEDNESDAY })]
  const later = withStartedSubtaskDates(started, set(started, 'a', { status: 'Ongoing' }), settings, '2026-12-08')
  assert.deepEqual([later[0].followUpDate, later[0].dueDate], ['2026-12-08', '2026-12-09'])
})

test('main tasks, unchanged statuses and other statuses are left alone', () => {
  const main = [{ id: 'main', status: 'Open', dueDate: '2026-12-20', followUpDate: '2026-12-10' }]
  const mainAfter = set(main, 'main', { status: 'In Progress' })
  assert.equal(withStartedSubtaskDates(main, mainAfter, settings, WEDNESDAY), mainAfter)
  // Already In Progress: editing its dates keeps the person's dates.
  const going = [sub('a', { status: 'In Progress' })]
  const edited = set(going, 'a', { dueDate: '2027-01-15' })
  assert.equal(withStartedSubtaskDates(going, edited, settings, WEDNESDAY), edited)
  // Blocked or Resolved: nothing.
  const open = [sub('a')]
  for (const status of ['Blocked', 'Resolved']) {
    const after = set(open, 'a', { status })
    assert.equal(withStartedSubtaskDates(open, after, settings, WEDNESDAY), after, status)
  }
  // Nothing to do, or no usable date: the same array back.
  assert.equal(withStartedSubtaskDates(open, open, settings, WEDNESDAY), open)
  const after = set(open, 'a', { status: 'In Progress' })
  assert.equal(withStartedSubtaskDates(open, after, settings, 'not a date'), after)
})

test('a date changed in the same edit is kept', () => {
  const before = [sub('a')]
  // The task editor: status and due date changed together; the follow-up was not touched.
  const after = withStartedSubtaskDates(
    before,
    set(before, 'a', { status: 'In Progress', dueDate: '2026-12-11' }),
    settings,
    WEDNESDAY,
  )
  assert.equal(after[0].dueDate, '2026-12-11')
  assert.equal(after[0].followUpDate, WEDNESDAY)
})

test('a subtask created already In Progress gets the dates it was not given', () => {
  const blank = withStartedSubtaskDates(
    [],
    [sub('new', { status: 'In Progress', dueDate: '', followUpDate: '' })],
    settings,
    WEDNESDAY,
  )
  assert.deepEqual([blank[0].followUpDate, blank[0].dueDate], [WEDNESDAY, '2026-12-03'])
  const typed = withStartedSubtaskDates(
    undefined,
    [sub('new', { status: 'Ongoing', dueDate: '2026-12-18', followUpDate: '' })],
    settings,
    WEDNESDAY,
  )
  assert.deepEqual([typed[0].followUpDate, typed[0].dueDate], [WEDNESDAY, '2026-12-18'])
  // Created Open: nothing.
  const open = [sub('new', { dueDate: '', followUpDate: '' })]
  assert.equal(withStartedSubtaskDates([], open, settings, WEDNESDAY), open)
})

test('the rule runs for every edit in the browser, the task editor and every server write', () => {
  const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  assert.match(
    source('src/app/state/useWorkspaceSave.ts'),
    /withStartedSubtaskDates\(storeRef\.current\.items, next\.items, next\.taskSettings, today\)/,
  )
  assert.match(
    source('src/app/state/useTaskActions.ts'),
    /withStartedSubtaskDates\(current\.items, inheritedItems, current\.taskSettings, today\)/,
  )
  assert.match(
    source('server/core/tenant-state.ts'),
    /withStartedSubtaskDates\(current\.items, state\.items, state\.taskSettings, today\)/,
  )
})
