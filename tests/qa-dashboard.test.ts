import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import {
  activityByDay,
  byConcern,
  firstTimeAndRetests,
  localDay,
  qaTotals,
  queueQaRow,
  rtmQaRow,
} from '../src/features/requirements/qaDashboard'
import type { RtmTestCase } from '../src/features/requirements/testCases'
import type { ResultLine } from '../src/features/requirements/testRuns'
import type { RtmDefect } from '../src/features/requirements/defects'
import { cellsAfterTest, qaColumns, QA_TEMPLATE_ID } from '../src/features/trackers/qaTickets'
import { normalizeColumns, type TrackerRow } from '../src/features/trackers/trackerModel'
import { templateById } from '../src/features/trackers/trackerTemplates'
import { registerRtmQaDashboardRoutes } from '../server/requirements/rtm-qa-dashboard'
import { trackerQaDashboardRoutes } from '../server/trackers/tracker-qa-dashboard'
import { memoryDb } from './support/rtm-memory-db'

const testCase = (id: string, requirementIds: string[], more: Partial<RtmTestCase> = {}) =>
  ({
    id,
    code: id.toUpperCase(),
    requirementIds,
    status: 'Ready',
    priority: 'Medium',
    steps: [],
    ...more,
  }) as RtmTestCase
const line = (caseId: string, status: ResultLine['status'], executedAt: string, runId = 'run1'): ResultLine => ({
  runId,
  caseId,
  status,
  executedAt,
  by: 'Ana',
})
const defect = (severity: RtmDefect['severity'], status: RtmDefect['status'] = 'Open') =>
  ({ id: severity + status, code: 'DEF', severity, status, links: [], requirementIds: [] }) as unknown as RtmDefect

test('first-time pass and retests: an item passed first time when its first test passed; later tests are retests', () => {
  const r = firstTimeAndRetests([
    { item: 'a', outcome: 'Failed', at: '1' },
    { item: 'a', outcome: 'Passed', at: '2' },
    { item: 'b', outcome: 'Passed', at: '1' },
    { item: 'c', outcome: 'Passed', at: '3' },
    { item: 'c', outcome: 'Blocked', at: '1' },
    { item: 'd', outcome: 'Skipped', at: '1' },
    { item: 'e', outcome: 'In progress', at: '1' },
  ])
  assert.deepEqual(r, { tested: 3, firstPass: 1, firstTimePassRate: 33.3, retests: 2 })
  assert.deepEqual(firstTimeAndRetests([]), { tested: 0, firstPass: 0, firstTimePassRate: null, retests: 0 })
})

test("an RTM's line: latest results, first-time pass, retests, open defects and its newest release", () => {
  const matrix = {
    id: 'm1',
    name: 'POS RTM',
    clientId: 'c1',
    projectId: 'p1',
    status: 'Active',
    requirements: [
      { id: 'r1', code: 'REQ-001', title: 'Checkout', parentId: '' },
      { id: 'r2', code: 'REQ-002', title: 'Refunds', parentId: '' },
      { id: 'r3', code: 'REQ-003', title: 'Reports', parentId: '' },
    ],
  } as any
  const cases = [
    testCase('a', ['r1']),
    testCase('b', ['r2']),
    testCase('c', ['r2']),
    testCase('old', ['r3'], { status: 'Retired' }),
  ]
  const lines = [
    line('a', 'Failed', '2026-12-01T01:00:00Z', 'run1'),
    line('a', 'Passed', '2026-12-02T01:00:00Z', 'run2'),
    line('b', 'Blocked', '2026-12-02T02:00:00Z', 'run2'),
    line('old', 'Failed', '2026-12-02T03:00:00Z', 'run2'),
  ]
  const row = rtmQaRow({
    matrix,
    cases,
    lines,
    runs: [
      { id: 'run1', releaseId: 'rel1' },
      { id: 'run2', releaseId: 'rel2' },
    ],
    releases: [
      { id: 'rel1', matrixId: 'm1', name: '4.1', createdAt: '2026-11-01' } as any,
      {
        id: 'rel2',
        matrixId: 'm1',
        name: '4.2',
        createdAt: '2026-12-01',
        signoffs: [{ decision: 'No-go' }],
      } as any,
    ],
    defects: [defect('Critical'), defect('Major', 'Closed'), defect('Minor', 'Retest')],
  })
  assert.equal(row.requirements, 3)
  assert.equal(row.withCase, 2, 'a retired case covers nothing')
  assert.equal(row.requirementsPassed, 1)
  assert.deepEqual([row.cases, row.passed, row.failed, row.blocked, row.notRun], [3, 1, 0, 1, 1])
  assert.equal(row.passRate, 50)
  assert.deepEqual([row.tested, row.firstPass, row.retests], [2, 0, 1], "the retired case's results are left out")
  assert.equal(row.openDefects, 2)
  assert.equal(row.bySeverity.Critical, 1)
  assert.deepEqual(row.release, { id: 'rel2', name: '4.2', ready: false, met: 1, criteria: 3, decision: 'No-go' })
  assert.equal(row.lastTested, '2026-12-02T03:00:00Z')
})

const template = templateById(QA_TEMPLATE_ID)!
const columns = normalizeColumns(template.columns.map(c => ({ ...c })) as any)
const qa = qaColumns(columns)
const ticket = (id: string, status: string, readySince = ''): TrackerRow =>
  ({
    id,
    position: 0,
    cells: {
      [qa.ticket!.id]: id,
      [qa.status!.id]: qa.status!.options!.find(o => o.label === status)!.id,
      ...(readySince ? { [qa.readySince!.id]: readySince } : {}),
    },
    secretSet: {},
    taskId: '',
    version: 1,
    updatedAt: '',
  }) as TrackerRow

test("a QA ticket queue's line: statuses, waiting and for how long, first-time pass, retests, tests this week", () => {
  const now = new Date('2026-12-04T02:00:00Z')
  const row = queueQaRow({
    tracker: { id: 't1', name: 'POS backlog', clientIds: ['c1'] },
    columns,
    rows: [
      ticket('A', 'Passed'),
      ticket('B', 'To retest', '2026-11-30'),
      ticket('C', 'Ready for QA', '2026-12-02'),
      ticket('D', 'Failed'),
    ],
    tests: [
      { rowId: 'A', outcome: 'Passed', at: '2026-11-20T01:00:00Z' },
      { rowId: 'B', outcome: 'Failed', at: '2026-12-01T01:00:00Z' },
      { rowId: 'D', outcome: 'Failed', at: '2026-12-02T01:00:00Z' },
      { rowId: 'D', outcome: 'Failed', at: '2026-12-03T01:00:00Z' },
      { rowId: 'gone', outcome: 'Passed', at: '2026-12-03T01:00:00Z' },
    ],
    now,
  })
  assert.equal(row.tickets, 4)
  assert.deepEqual(row.byStatus, {
    'To retest': 1,
    'Ready for QA': 1,
    Testing: 0,
    Blocked: 0,
    Failed: 1,
    Passed: 1,
  })
  assert.equal(row.waiting, 2)
  assert.equal(row.oldestWaitingDays, 4)
  assert.deepEqual([row.tested, row.firstPass, row.firstTimePassRate, row.retests], [3, 1, 33.3, 1])
  assert.equal(row.testedThisWeek, 3, 'tests of a deleted ticket are left out')
  assert.deepEqual(row.clientIds, ['c1'])
})

test('totals across RTMs and queues, and the worst RTM first', () => {
  const base = {
    passed: 0,
    failed: 0,
    blocked: 0,
    tested: 0,
    firstPass: 0,
    retests: 0,
    openDefects: 0,
    bySeverity: { Critical: 0, Major: 0, Minor: 0, Trivial: 0 },
    release: null,
  }
  const rtms = [
    { ...base, id: 'x', name: 'B', passed: 8, failed: 1, blocked: 1, tested: 10, firstPass: 7, retests: 3 },
    {
      ...base,
      id: 'y',
      name: 'A',
      passed: 2,
      tested: 2,
      firstPass: 2,
      openDefects: 2,
      bySeverity: { Critical: 1, Major: 1, Minor: 0, Trivial: 0 },
      release: { ready: true },
    },
    { ...base, id: 'z', name: 'C', release: { ready: false } },
  ] as any[]
  const queues = [{ tested: 4, firstPass: 3, retests: 2, waiting: 5, tickets: 9 }] as any[]
  const t = qaTotals(rtms, queues)
  assert.equal(t.passRate, 83.3)
  assert.deepEqual([t.firstPass, t.tested, t.firstTimePassRate], [12, 16, 75])
  assert.equal(t.retests, 5)
  assert.deepEqual([t.openDefects, t.critical, t.major], [2, 1, 1])
  assert.deepEqual([t.releasesReady, t.releases], [1, 2])
  assert.deepEqual([t.waiting, t.tickets], [5, 9])
  assert.deepEqual(
    rtms.sort(byConcern).map(r => r.name),
    ['B', 'A', 'C'],
  )
})

test('activity: tests per local day for the last 14 days, oldest first; skipped and older tests left out', () => {
  const today = new Date(2026, 11, 4, 9, 0)
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()
  const days = activityByDay(
    [
      { at: at(4, 1), outcome: 'Passed' },
      { at: at(4, 23), outcome: 'Failed' },
      { at: at(3, 12), outcome: 'Blocked' },
      { at: at(3, 12), outcome: 'Skipped' as any },
      { at: new Date(2026, 10, 20).toISOString(), outcome: 'Passed' },
      { at: 'nonsense', outcome: 'Passed' },
    ],
    today,
  )
  assert.equal(days.length, 14)
  assert.equal(days[0].day, localDay(new Date(2026, 10, 21)))
  assert.equal(days[13].day, '2026-12-04')
  assert.equal(days[13].label, 'Dec 4')
  assert.deepEqual([days[13].passed, days[13].failed, days[13].blocked], [1, 1, 0])
  assert.deepEqual([days[12].passed, days[12].failed, days[12].blocked], [0, 0, 1])
  assert.equal(
    days.reduce((n, d) => n + d.passed + d.failed + d.blocked, 0),
    3,
  )
})

const TENANT = '11111111-1111-4111-8111-111111111111'
const listen = async (app: express.Express, path: string, check: (body: any, status: number) => void) => {
  const server = app.listen(0)
  try {
    const r = await fetch(`http://127.0.0.1:${(server.address() as any).port}${path}`)
    check(await r.json(), r.status)
  } finally {
    server.close()
  }
}
const asUser = (modules: string[]) => (req: any, _res: any, next: any) => {
  req.authUser = { id: 'u1', name: 'Ana Reyes', role: 'Contributor', organizationId: TENANT, modules }
  next()
}

test('RTM route: every RTM but archived ones, each worked out, and the recent tests for the chart', async () => {
  const db = memoryDb()
  const now = new Date('2026-12-04T02:00:00Z')
  const add = (table: string, row: any) => (db.tables as any)[table].push({ tenant_id: TENANT, ...row })
  add('tenant_test_cases', {
    id: 'a',
    matrix_id: 'm1',
    code: 'TC-001',
    data: { title: 'Cash sale', requirementIds: ['r1'], status: 'Ready', priority: 'High', steps: [] },
  })
  add('tenant_test_results', {
    run_id: 'run1',
    case_id: 'a',
    matrix_id: 'm1',
    status: 'Failed',
    data: { executedAt: '2026-12-03T05:00:00Z' },
  })
  add('tenant_test_results', {
    run_id: 'run2',
    case_id: 'a',
    matrix_id: 'm1',
    status: 'Passed',
    data: { executedAt: '2026-10-01T05:00:00Z' },
  })
  add('tenant_test_results', {
    run_id: 'x',
    case_id: 'z',
    matrix_id: 'm-old',
    status: 'Passed',
    data: { executedAt: '2026-12-03T05:00:00Z' },
  })
  add('tenant_test_runs', { id: 'run1', matrix_id: 'm1', release_id: 'rel1', data: {} })
  add('tenant_releases', { id: 'rel1', matrix_id: 'm1', name: '4.2', data: { createdAt: '2026-12-01' } })
  add('tenant_defects', { id: 'd1', matrix_id: 'm1', code: 'DEF-001', data: { severity: 'Major', status: 'Open' } })
  const state = {
    clients: [{ id: 'c1', name: 'Goldwing' }],
    projects: [],
    items: [],
    accounts: [],
    rtms: [
      {
        id: 'm1',
        name: 'POS RTM',
        clientId: 'c1',
        projectId: '',
        status: 'Active',
        requirements: [{ id: 'r1', code: 'REQ-001', title: 'Checkout', parentId: '' }],
      },
      { id: 'm-old', name: 'Old', clientId: 'c1', projectId: '', status: 'Archived', requirements: [] },
    ],
  }
  const pass = (_q: any, _s: any, n: any) => n()
  const app = express()
  app.use(asUser(['requirements']))
  registerRtmQaDashboardRoutes(app as any, {
    db,
    requireAuth: pass,
    requireTenant: pass,
    load: async () => ({ data: state }),
    now: () => now,
  })
  await listen(app, '/api/requirements/qa-dashboard', (body, status) => {
    assert.equal(status, 200)
    assert.deepEqual(
      body.rtms.map((r: any) => r.name),
      ['POS RTM'],
      'archived RTMs are left out',
    )
    const [m1] = body.rtms
    assert.deepEqual([m1.failed, m1.passRate, m1.retests, m1.openDefects], [1, 0, 1, 1])
    assert.equal(m1.release.name, '4.2')
    assert.equal(body.defectsAvailable, true)
    assert.deepEqual(body.events, [{ at: '2026-12-03T05:00:00Z', outcome: 'Failed', source: 'm1' }])
  })

  const blocked = express()
  blocked.use(asUser(['tasks']))
  registerRtmQaDashboardRoutes(blocked as any, {
    db,
    requireAuth: pass,
    requireTenant: pass,
    load: async () => ({ data: state }),
  })
  await listen(blocked, '/api/requirements/qa-dashboard', (_body, status) => assert.equal(status, 403))

  const noDefects = memoryDb(['tenant_defects'])
  const older = express()
  older.use(asUser(['requirements']))
  registerRtmQaDashboardRoutes(older as any, {
    db: noDefects,
    requireAuth: pass,
    requireTenant: pass,
    load: async () => ({ data: state }),
  })
  await listen(older, '/api/requirements/qa-dashboard', (body, status) => {
    assert.equal(status, 200)
    assert.equal(body.defectsAvailable, false, 'works before database update v50')
  })
})

test('tracker route: QA ticket queues the person may see, not archived ones, with recent tests', async () => {
  const done = cellsAfterTest(columns, { outcome: 'Passed', build: '1', environment: 'UAT', retest: 0 }, '2026-12-03')
  const tables: Record<string, any[]> = {
    tenant_trackers: [
      { tenant_id: TENANT, id: 't1', name: 'POS backlog', template: QA_TEMPLATE_ID, client_id: 'c1', columns },
      { tenant_id: TENANT, id: 't2', name: 'Hidden', template: QA_TEMPLATE_ID, client_id: 'c2', columns },
      { tenant_id: TENANT, id: 't3', name: 'Old', template: QA_TEMPLATE_ID, archived_at: '2026-01-01', columns },
      { tenant_id: TENANT, id: 't4', name: 'Sprint', template: 'sprint', columns: [] },
    ],
    tenant_tracker_rows: [{ tenant_id: TENANT, tracker_id: 't1', id: 'A', cells: done }],
    tenant_tracker_changes: [
      {
        tenant_id: TENANT,
        tracker_id: 't1',
        row_id: 'A',
        kind: 'qa_test',
        detail: { outcome: 'Passed' },
        created_at: '2026-12-03T01:00:00Z',
      },
      { tenant_id: TENANT, tracker_id: 't1', row_id: 'A', kind: 'comment', detail: {}, created_at: '2026-12-03' },
    ],
  }
  class Query {
    filters: ((row: any) => boolean)[] = []
    constructor(public table: string) {}
    select() {
      return this
    }
    eq(column: string, value: any) {
      this.filters.push(row => row[column] === value)
      return this
    }
    order() {
      return this
    }
    limit() {
      return this
    }
    then(resolve: any) {
      return resolve({
        data: structuredClone(tables[this.table].filter(r => this.filters.every(f => f(r)))),
        error: null,
      })
    }
  }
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
    db: { from: (table: string) => new Query(table) },
    check: (error: any) => {
      if (error) throw error
    },
    now: () => '2026-12-04T02:00:00.000Z',
    workspace: async () => ({}),
    trackerVisibleIn: () => (row: any) => row.client_id !== 'c2',
    columnsOf: (row: any) => row.columns,
    rowOut: (row: any) => ({ id: row.id, cells: row.cells, position: 0, secretSet: {}, taskId: '', version: 1 }),
  }
  const app = express()
  app.use(asUser(['trackers']))
  trackerQaDashboardRoutes(app as any, core)
  await listen(app, '/api/tracker-qa-dashboard', (body, status) => {
    assert.equal(status, 200)
    assert.deepEqual(
      body.queues.map((q: any) => q.name),
      ['POS backlog'],
      'hidden, archived and other trackers are left out',
    )
    assert.equal(body.queues[0].byStatus.Passed, 1)
    assert.deepEqual([body.queues[0].tested, body.queues[0].firstPass], [1, 1])
    assert.deepEqual(body.events, [{ at: '2026-12-03T01:00:00Z', outcome: 'Passed', source: 't1' }])
  })
})
