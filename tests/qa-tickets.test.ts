import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import express from 'express'
import {
  cellsAfterTest,
  cellText,
  checklistFor,
  cleanQaTest,
  draftComment,
  outcomeOf,
  qaColumns,
  qaCounts,
  qaQueue,
  QA_TEMPLATE_ID,
} from '../src/features/trackers/qaTickets'
import { normalizeColumns, TrackerError, type TrackerRow } from '../src/features/trackers/trackerModel'
import { templateById } from '../src/features/trackers/trackerTemplates'
import { changeSummary } from '../src/features/trackers/trackerChangeSummary'
import { trackerQaTestRoutes } from '../server/trackers/tracker-qa-tests'

const template = templateById(QA_TEMPLATE_ID)!
const columns = normalizeColumns(template.columns.map(c => ({ ...c })) as any)
const qa = qaColumns(columns)
const row = (id: string, status: string, more: Record<string, any> = {}): TrackerRow =>
  ({
    id,
    position: 0,
    cells: { [qa.ticket!.id]: id, [qa.status!.id]: qa.status!.options!.find(o => o.label === status)!.id, ...more },
    secretSet: {},
    taskId: '',
    version: 1,
    updatedAt: '',
  }) as TrackerRow

test('the QA ticket queue template: each row a task, Passed completes it, reopening sends it back to retest', () => {
  assert.equal(template.name, 'QA ticket queue')
  assert.equal(template.stepTasks, true)
  assert.deepEqual(template.doneColumn, { column: 'QA status', done: 'Passed', undone: 'To retest' })
  assert.deepEqual(Object.keys(qa).sort(), [
    'build',
    'description',
    'developer',
    'environment',
    'lastTested',
    'link',
    'readySince',
    'retests',
    'status',
    'tester',
    'ticket',
    'title',
    'type',
  ])
})

test('the queue: retests first, then ready, testing, blocked, failed, passed; counts for the top', () => {
  const rows = [row('A', 'Passed'), row('B', 'To retest'), row('C', 'Ready for QA'), row('D', 'Failed')]
  rows.push({ ...row('E', 'Testing'), cells: { [qa.ticket!.id]: 'E' } })
  const queue = qaQueue(columns, rows)
  assert.deepEqual(
    queue.map(group => [group.status, group.rows.map(r => r.id)]),
    [
      ['To retest', ['B']],
      ['Ready for QA', ['C', 'E']],
      ['Testing', []],
      ['Blocked', []],
      ['Failed', ['D']],
      ['Passed', ['A']],
    ],
  )
  assert.equal(qaCounts(columns, rows)['Ready for QA'], 2)
  assert.equal(cellText(qa.status, rows[1].cells), 'To retest')
})

test('a test: outcome from the checks, a comment to paste, and the row cells it sets', () => {
  const checks = [
    { check: 'Repeat the steps on the fixed build', expected: 'No bug', mark: 'Pass' as const, actual: '' },
    {
      check: 'Partial refund',
      expected: 'Discounted price refunded',
      mark: 'Fail' as const,
      actual: 'Full price refunded',
    },
  ]
  assert.equal(outcomeOf(checks), 'Failed')
  assert.equal(outcomeOf([{ mark: 'Pass' }, { mark: 'Blocked' }]), 'Blocked')
  assert.equal(outcomeOf([{ mark: 'Pass' }, { mark: '' }]), null)
  assert.equal(outcomeOf([{ mark: 'Pass' }]), 'Passed')
  assert.equal(
    draftComment({ outcome: 'Failed', build: '4.1.7', environment: 'UAT', retest: 1, checks }),
    'Retest 1 on build 4.1.7 (UAT): failed.\n- Partial refund: Full price refunded (expected: Discounted price refunded)\nReopening for a fix.',
  )
  assert.match(
    draftComment({ outcome: 'Passed', build: '', environment: '', retest: 0, checks: [checks[0]] }),
    /^Tested: passed\./,
  )
  const cells = cellsAfterTest(
    columns,
    { outcome: 'Failed', build: '4.1.7', environment: 'UAT', retest: 1 },
    '2026-12-04',
  )
  assert.equal(cells[qa.status!.id], qa.status!.options!.find(o => o.label === 'Failed')!.id)
  assert.equal(cells[qa.environment!.id], qa.environment!.options!.find(o => o.label === 'UAT')!.id)
  assert.equal(cells[qa.build!.id], '4.1.7')
  assert.equal(cells[qa.retests!.id], 1)
  assert.equal(cells[qa.lastTested!.id], '2026-12-04')
  assert.equal(checklistFor('Bug').id, 'bug')
  assert.equal(checklistFor('Change').id, 'change')
  assert.equal(checklistFor('').id, 'bug')
  assert.throws(() => cleanQaTest({ checks: [] }), /at least one check/)
  assert.throws(
    () =>
      cleanQaTest({
        checks: [
          { check: 'x', mark: 'Pass' },
          { check: 'y', mark: '' },
        ],
      }),
    /Mark every check/,
  )
  assert.throws(() => cleanQaTest({ checks: [{ check: 'x', mark: 'Maybe' }] }), TrackerError)
  assert.equal(
    changeSummary('qa_test', { outcome: 'Failed', build: '4.1.7', retest: 1 }),
    'tested it: Failed on build 4.1.7 (retest 1)',
  )
})

test('qa-tests routes: kept in the row history, numbered by the server, refused for read-only roles', async () => {
  const TENANT = '11111111-1111-4111-8111-111111111111'
  const ROW = '00000000-0000-4000-8000-000000000001'
  const changes: any[] = []
  class Query {
    filters: ((r: any) => boolean)[] = []
    inserting: any = null
    insert(v: any) {
      this.inserting = v
      return this
    }
    select() {
      return this
    }
    eq(c: string, v: any) {
      this.filters.push(r => r[c] === v)
      return this
    }
    order() {
      return this
    }
    limit() {
      return this
    }
    then(resolve: any) {
      if (this.inserting) {
        changes.push(structuredClone(this.inserting))
        return resolve({ data: null, error: null })
      }
      const found = changes.filter(r => this.filters.every(f => f(r))).reverse()
      return resolve({ data: structuredClone(found), error: null })
    }
  }
  const db = { from: () => new Query() }
  let tick = 0
  const core: any = {
    scope: [],
    route: (handler: any) => async (req: any, res: any) => {
      try {
        await handler(req, res)
      } catch (error: any) {
        res.status(error.status || 500).json({ error: error.message })
      }
    },
    who: (req: any) => req.authUser,
    idParam: (req: any) => req.params.id,
    trackerRow: async () => ({ id: 't1' }),
    oneRow: async (_t: string, _id: string, rowId: string) => {
      if (rowId !== ROW) throw new TrackerError('Row not found.', 404)
      return { id: ROW }
    },
    db,
    check: (error: any) => {
      if (error) throw error
    },
    now: () => new Date(Date.UTC(2026, 11, 4, 1, 0, tick++)).toISOString(),
    readOnly: (user: any) => user.role === 'Viewer',
  }
  const app = express()
  app.use(express.json())
  app.use((req: any, _res, next) => {
    req.authUser = {
      id: 'u1',
      name: 'Ana Reyes',
      role: String(req.headers['x-role'] || 'Contributor'),
      organizationId: TENANT,
    }
    next()
  })
  trackerQaTestRoutes(app as any, core)
  const server = app.listen(0)
  const port = (server.address() as any).port
  const ask = async (m: string, p: string, b?: any, h: Record<string, string> = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method: m,
      headers: { 'content-type': 'application/json', ...h },
      body: b === undefined ? undefined : JSON.stringify(b),
    })
    return { status: r.status, body: await r.json() }
  }
  const url = `/api/trackers/t1/rows/${ROW}/qa-tests`
  const failed = {
    checks: [{ check: 'Refund', mark: 'Fail', actual: 'Full price' }],
    build: '4.1.7',
    environment: 'UAT',
  }
  try {
    const first = await ask('POST', url, { test: failed })
    assert.equal(first.status, 201)
    assert.equal(first.body.test.outcome, 'Failed')
    assert.equal(first.body.test.retest, 0)
    assert.equal(first.body.test.byName, 'Ana Reyes')
    const second = await ask('POST', url, {
      test: { ...failed, checks: [{ check: 'Refund', mark: 'Pass' }], retest: 9 },
    })
    assert.equal(second.body.test.retest, 1, 'counted by the server')
    assert.equal(second.body.test.outcome, 'Passed')
    assert.equal((await ask('POST', url, { test: failed }, { 'x-role': 'Viewer' })).status, 403)
    assert.equal((await ask('POST', url, { test: { checks: [{ check: 'x', mark: '' }] } })).status, 400)
    const list = await ask('GET', url)
    assert.deepEqual(
      list.body.tests.map((t: any) => t.outcome),
      ['Passed', 'Failed'],
      'newest first',
    )
    assert.equal(
      changes.every(c => c.kind === 'qa_test' && c.row_id === ROW),
      true,
    )
    assert.equal((await ask('GET', '/api/trackers/t1/rows/not-a-row/qa-tests')).status, 404)
  } finally {
    server.close()
  }
})

test('wiring: QA test routes registered with the tracker routes', () => {
  assert.match(
    readFileSync(new URL('../server/trackers/trackers.ts', import.meta.url), 'utf8'),
    /trackerQaTestRoutes\(app, core\)/,
  )
})
