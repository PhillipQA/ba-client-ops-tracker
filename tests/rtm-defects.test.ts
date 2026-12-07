import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import express from 'express'
import {
  byUrgency,
  cleanDefect,
  defectAfterResult,
  defectChanges,
  defectFromResult,
  defectsForRequirement,
  nextDefectCode,
  type RtmDefect,
} from '../src/features/requirements/defects'
import { registerRtmDefectRoutes } from '../server/requirements/rtm-defects'
import { registerRtmTestRunRoutes } from '../server/requirements/rtm-test-runs'
import { memoryDb } from './support/rtm-memory-db'

/** One update of database/migrations.sql: from its "-- Schema vNN:" header to the next one. */
const migrationSection = (sql: string, version: number) =>
  sql.split('\n-- Schema v').find(part => part.startsWith(`${version}:`)) || ''

type Row = Record<string, any>
const TENANT = '11111111-1111-4111-8111-111111111111'
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B] = [ID(1), ID(2)]
const known = { requirements: new Set(['r1', 'r2']), cases: new Set([A, B]), runs: new Set(['run-1']) }
const defect = (over: Partial<RtmDefect> = {}) =>
  ({ code: 'DEF-001', status: 'Open', severity: 'Major', links: [{ caseId: A, runId: 'run-1' }], ...over }) as RtmDefect

test('a defect needs a title; its links must be in the RTM and its assignee an account user', () => {
  const clean = cleanDefect(
    {
      title: '  Receipt   does not print ',
      severity: 'critical',
      priority: 'High',
      status: 'Open',
      stepsToReproduce: '1. Pay cash\r\n',
      environment: 'uat',
      requirementIds: ['r1', 'r1'],
      links: [
        { caseId: A, runId: 'run-1' },
        { caseId: A, runId: 'run-1' },
      ],
      assigneeId: 'u2',
    },
    known,
    new Set(['u2']),
  )
  assert.equal(clean.title, 'Receipt does not print')
  assert.equal(clean.severity, 'Critical')
  assert.equal(clean.environment, 'UAT')
  assert.equal(clean.stepsToReproduce, '1. Pay cash')
  assert.deepEqual(clean.requirementIds, ['r1'])
  assert.deepEqual(clean.links, [{ caseId: A, runId: 'run-1' }])
  assert.throws(() => cleanDefect({ title: '' }, known), /title/)
  assert.throws(() => cleanDefect({ title: 'X', requirementIds: ['zz'] }, known), /requirement/)
  assert.throws(() => cleanDefect({ title: 'X', links: [{ caseId: ID(9) }] }, known), /deleted/)
  assert.throws(() => cleanDefect({ title: 'X', assigneeId: 'stranger' }, known, new Set(['u2'])), /Assign/)
  assert.throws(() => cleanDefect({ title: 'X', status: 'Maybe' }, known), /Status/)
  assert.equal(cleanDefect({ title: 'X' }, known).status, 'Open')
  assert.equal(nextDefectCode([]), 'DEF-001')
  assert.equal(nextDefectCode(['DEF-009', 'BUG-50', 'def-010']), 'DEF-011')
})

test('a defect raised from a failed case takes its steps up to the failed one', () => {
  const draft = defectFromResult(
    { id: 'run-1', name: 'UAT 1', build: 'B135', environment: 'UAT' },
    {
      id: A,
      code: 'TC-001',
      title: 'Cash sale',
      priority: 'High',
      requirementIds: ['r1'],
      preconditions: 'A cashier is signed in',
      steps: [
        { action: 'Scan an item', expected: 'It is added' },
        { action: 'Pay cash', expected: 'A receipt prints' },
        { action: 'Close the drawer', expected: 'Ready' },
      ],
    },
    {
      steps: [
        { mark: 'Pass', actual: '' },
        { mark: 'Fail', actual: 'Nothing prints' },
        { mark: '', actual: '' },
      ],
      note: '',
    },
  )
  assert.equal(draft.title, 'TC-001: Pay cash')
  assert.equal(draft.stepsToReproduce, 'Preconditions: A cashier is signed in\n1. Scan an item\n2. Pay cash')
  assert.equal(draft.expected, 'A receipt prints')
  assert.equal(draft.actual, 'Nothing prints')
  assert.equal(draft.build, 'B135')
  assert.equal(draft.priority, 'High')
  assert.deepEqual(draft.links, [{ caseId: A, runId: 'run-1' }])
})

test('the retest loop: a passing retest closes a fixed defect, a failing one reopens it', () => {
  const latest = new Map([[B, { status: 'Failed' as const }]])
  assert.equal(defectAfterResult(defect({ status: 'Fixed' }), A, 'Passed', latest)?.status, 'Closed')
  assert.equal(defectAfterResult(defect({ status: 'Retest' }), A, 'Failed', latest)?.status, 'Reopened')
  assert.equal(defectAfterResult(defect({ status: 'Closed' }), A, 'Failed', latest)?.status, 'Reopened')
  assert.equal(defectAfterResult(defect({ status: 'Open' }), A, 'Passed', latest), undefined, 'not fixed yet')
  assert.equal(defectAfterResult(defect({ status: 'Fixed' }), B, 'Passed', latest), undefined, 'not its case')
  const two = defect({
    status: 'Fixed',
    links: [
      { caseId: A, runId: 'run-1' },
      { caseId: B, runId: 'run-1' },
    ],
  })
  assert.equal(defectAfterResult(two, A, 'Passed', latest), undefined, 'B still fails')
  assert.equal(defectAfterResult(two, A, 'Passed', new Map([[B, { status: 'Passed' as const }]]))?.status, 'Closed')
})

test('changes are written up for the history; open defects list by requirement and urgency', () => {
  const before = cleanDefect({ title: 'X', status: 'Open', severity: 'Major' }, known)
  const after = { ...before, status: 'Fixed' as const, assigneeId: 'u2', actual: 'More detail' }
  assert.deepEqual(
    defectChanges(before, after, () => 'Ben Cruz'),
    ['Status: Open → Fixed', 'Assigned to Ben Cruz', 'Details changed'],
  )
  const matrix = {
    requirements: [
      { id: 'r1', parentId: '' },
      { id: 'r3', parentId: 'r1' },
    ],
  } as any
  const list = [
    defect({ code: 'DEF-001', requirementIds: ['r3'], status: 'Closed' }),
    defect({ code: 'DEF-002', requirementIds: ['r3'] }),
    defect({ code: 'DEF-003', requirementIds: ['r2'] }),
  ]
  assert.deepEqual(
    defectsForRequirement(matrix, 'r1', list).map(d => d.code),
    ['DEF-002'],
  )
  assert.deepEqual(
    [
      defect({ code: 'DEF-001', status: 'Closed', severity: 'Critical' }),
      defect({ code: 'DEF-002', severity: 'Minor' }),
      defect({ code: 'DEF-003', severity: 'Critical' }),
    ]
      .sort(byUrgency)
      .map(d => d.code),
    ['DEF-003', 'DEF-002', 'DEF-001'],
  )
})

const workspace = (over: Row = {}) => ({
  clients: [{ id: 'c1', name: 'Goldwing Retail' }],
  projects: [{ id: 'p1', name: 'POS upgrade', clientId: 'c1', status: 'Active' }],
  items: [],
  accounts: [
    { id: 'u1', name: 'Ana Reyes', role: 'Contributor' },
    { id: 'u2', name: 'Ben Cruz', role: 'Contributor' },
  ],
  rtms: [
    {
      id: 'm1',
      name: 'POS 4.2 RTM',
      clientId: 'c1',
      projectId: 'p1',
      status: 'Active',
      requirements: [{ id: 'r1', code: 'REQ-001', title: 'Checkout', parentId: '' }],
    },
  ],
  ...over,
})
const seeded = (missing: string[] = []) => {
  const db = memoryDb(missing)
  db.tables.tenant_test_cases.push({
    tenant_id: TENANT,
    id: A,
    matrix_id: 'm1',
    code: 'TC-001',
    data: {
      id: A,
      code: 'TC-001',
      title: 'Cash sale',
      requirementIds: ['r1'],
      status: 'Ready',
      priority: 'High',
      preconditions: '',
      testData: '',
      steps: [{ action: 'Pay cash', expected: 'A receipt prints' }],
      revision: 1,
    },
  })
  return db
}
async function serve(db: any, state: any, run: (ask: any) => Promise<void>) {
  const app = express()
  app.use(express.json())
  app.use((req: any, _res, next) => {
    req.authUser = {
      id: 'u1',
      name: 'Ana Reyes',
      role: String(req.headers['x-role'] || 'Contributor'),
      organizationId: TENANT,
      modules: ['requirements'],
      accountType: 'tenant',
    }
    next()
  })
  const pass = (_q: any, _s: any, n: any) => n()
  let tick = 0
  const deps = {
    db,
    requireAuth: pass,
    requireTenant: pass,
    load: async () => ({ data: state }),
    now: () => new Date(Date.UTC(2026, 11, 3, 10, 0, tick++)),
  }
  registerRtmTestRunRoutes(app as any, deps)
  registerRtmDefectRoutes(app as any, deps)
  const server = app.listen(0)
  try {
    const port = (server.address() as any).port
    await run(async (m: string, p: string, b?: any, h: Record<string, string> = {}) => {
      const r = await fetch(`http://127.0.0.1:${port}${p}`, {
        method: m,
        headers: { 'content-type': 'application/json', ...h },
        body: b === undefined ? undefined : JSON.stringify(b),
      })
      return { status: r.status, body: await r.json() }
    })
  } finally {
    server.close()
  }
}
const DEFECTS = '/api/requirements/defects'

test('defects: raised from a failed case, fixed, then closed by a passing retest or reopened by a failing one', async () => {
  const db = seeded()
  await serve(db, workspace(), async (ask: any) => {
    const run = (
      await ask('POST', '/api/requirements/test-runs', {
        matrixId: 'm1',
        run: { name: 'UAT 1', build: 'B135', environment: 'UAT', caseIds: [A] },
      })
    ).body.run
    const result = (marks: string[], runId = run.id, revision = 0) =>
      ask('PUT', `/api/requirements/test-runs/${runId}/results/${A}`, {
        steps: marks.map(mark => ({ mark })),
        revision,
      })
    await result(['Fail'])
    const raised = await ask('POST', DEFECTS, {
      matrixId: 'm1',
      raisedFrom: 'TC-001 in UAT 1',
      defect: {
        title: 'Receipt does not print',
        severity: 'Critical',
        requirementIds: ['r1'],
        links: [{ caseId: A, runId: run.id }],
        assigneeId: 'u2',
      },
    })
    assert.equal(raised.status, 201)
    assert.equal(raised.body.defect.code, 'DEF-001')
    assert.equal(raised.body.defect.history[0].summary, 'Raised from TC-001 in UAT 1, assigned to Ben Cruz')
    assert.equal(
      (await ask('POST', DEFECTS, { matrixId: 'm1', defect: { title: 'Bad link', links: [{ caseId: ID(9) }] } }))
        .status,
      400,
    )
    let current = raised.body.defect
    const update = (fields: Row, revision = current.revision) =>
      ask('PUT', `${DEFECTS}/${current.id}`, { defect: { ...current, ...fields }, revision })
    const fixed = await update({ status: 'Fixed' })
    assert.equal(fixed.body.defect.history[0].summary, 'Status: Open → Fixed')
    assert.equal((await update({ status: 'Open' }, 1)).status, 409, 'a stale revision')
    current = fixed.body.defect

    // Retest fails: the same defect reopens.
    const retest = (
      await ask('POST', '/api/requirements/test-runs', {
        matrixId: 'm1',
        run: { name: 'UAT 1 retest', build: 'B136', environment: 'UAT', caseIds: [A] },
        retestOf: run.id,
      })
    ).body.run
    const failed = await result(['Fail'], retest.id)
    assert.equal(failed.body.defects[0].status, 'Reopened')
    let list = (await ask('GET', `${DEFECTS}?matrixId=m1`)).body.defects
    assert.equal(list[0].status, 'Reopened')
    assert.equal(list[0].history[0].summary, 'Reopened: the retest failed')

    // Fixed again; the next retest passes and closes it.
    current = list[0]
    current = (await update({ status: 'Fixed' })).body.defect
    const passed = await result(['Pass'], retest.id, 1)
    assert.equal(passed.body.defects[0].status, 'Closed')
    list = (await ask('GET', `${DEFECTS}?matrixId=m1`)).body.defects
    assert.equal(list[0].status, 'Closed')
    assert.equal(list[0].history[0].byName, 'Ana Reyes')

    assert.equal(
      (await ask('PUT', `${DEFECTS}/${current.id}`, { defect: current, revision: 0 }, { 'x-role': 'Viewer' })).status,
      403,
    )
    assert.equal((await ask('DELETE', `${DEFECTS}/${current.id}`)).status, 200)
    assert.equal(db.tables.tenant_defects.length, 0)
  })
})

test('defects: before the v50 database update, the tab says what to run and results still save', async () => {
  await serve(seeded(['tenant_defects']), workspace(), async (ask: any) => {
    const r = await ask('GET', `${DEFECTS}?matrixId=m1`)
    assert.equal(r.status, 503)
    assert.match(r.body.error, /database\/migrations\.sql/)
    const run = (
      await ask('POST', '/api/requirements/test-runs', {
        matrixId: 'm1',
        run: { name: 'UAT 1', caseIds: [A] },
      })
    ).body.run
    const saved = await ask('PUT', `/api/requirements/test-runs/${run.id}/results/${A}`, {
      steps: [{ mark: 'Pass' }],
      revision: 0,
    })
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.body.defects, [])
  })
})

test('wiring: defect routes registered, schema v50 folded into schema.sql', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  assert.match(read('server/index.ts'), /registerRtmDefectRoutes\(app, \{ db,/)
  const migration = migrationSection(read('database/migrations.sql'), 50)
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.tenant_defects/)
  assert.ok(migration, 'database/migrations.sql has a schema v50 section')
  const schema = read('database/schema.sql')
  assert.match(schema, /CREATE TABLE public\.tenant_defects \(/)
  assert.match(schema, /tenant_defects_code_key UNIQUE \(tenant_id, matrix_id, code\)/)
  assert.match(schema, /'tenant_defects'/, 'in the already-set-up guard')
  assert.ok(Number(/(\d+) as schema_version/.exec(schema)?.[1]) >= 50)
})
