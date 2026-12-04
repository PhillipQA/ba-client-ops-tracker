import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import express from 'express'
import {
  cleanCriteria,
  cleanSignoff,
  DEFAULT_CRITERIA,
  readinessSummary,
  releaseReadiness,
} from '../src/features/requirements/releaseReadiness'
import type { RtmTestCase } from '../src/features/requirements/testCases'
import type { ResultLine } from '../src/features/requirements/testRuns'
import type { RtmDefect } from '../src/features/requirements/defects'
import { registerRtmReleaseRoutes } from '../server/requirements/rtm-releases'
import { registerRtmTestRunRoutes } from '../server/requirements/rtm-test-runs'
import { memoryDb } from './support/rtm-memory-db'

const matrix = {
  requirements: [
    { id: 'r1', code: 'REQ-001', title: 'Checkout', parentId: '' },
    { id: 'r2', code: 'REQ-002', title: 'Refunds', parentId: '' },
    { id: 'r3', code: 'REQ-003', title: 'Reports', parentId: '' },
    { id: 'r4', code: 'REQ-004', title: 'Login', parentId: '' },
  ],
} as any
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
const line = (caseId: string, status: ResultLine['status'], executedAt = '2026-12-03T01:00:00Z'): ResultLine => ({
  runId: 'run',
  caseId,
  status,
  executedAt,
  by: 'Ana',
})
const defect = (severity: RtmDefect['severity'], status: RtmDefect['status'] = 'Open') =>
  ({ id: severity + status, code: 'DEF', severity, status, links: [], requirementIds: [] }) as unknown as RtmDefect

test('readiness: coverage, results in the release, defects, requirements at risk and exit criteria', () => {
  const cases = [
    testCase('a', ['r1'], { priority: 'Critical' }),
    testCase('b', ['r1']),
    testCase('c', ['r2'], { priority: 'Critical' }),
    testCase('d', ['r3']),
    testCase('old', ['r3'], { status: 'Retired' }),
  ]
  const lines = [line('a', 'Failed', '1'), line('a', 'Passed', '2'), line('b', 'Passed'), line('c', 'Failed')]
  const r = releaseReadiness({ matrix, cases, lines, defects: [defect('Critical'), defect('Major', 'Closed')] })
  assert.deepEqual(r.coverage, { requirements: 4, withCase: 3, run: 2, passed: 1 })
  assert.deepEqual(r.results.passed, ['a', 'b'], 'the latest result counts')
  assert.deepEqual(r.results.failed, ['c'])
  assert.deepEqual(r.results.notRun, ['d'])
  assert.equal(r.results.passRate, 66.7)
  assert.equal(r.defects.open, 1)
  assert.equal(r.defects.bySeverity.Critical, 1)
  assert.deepEqual(
    r.atRisk.map(item => `${item.code}: ${item.reason}`),
    ['REQ-002: Failed (1 of 1 cases)', 'REQ-003: Not run in this release', 'REQ-004: No test case'],
  )
  assert.deepEqual(
    r.checks.map(c => [c.label, c.met, c.detail]),
    [
      ['At most 0 open Critical defects', false, '1 open'],
      ['Pass rate at least 95%', false, '66.7%'],
      ['Every Critical-priority test case run', true, '2 of 2 run'],
    ],
  )
  assert.equal(r.ready, false)
  assert.equal(
    readinessSummary(r),
    '1 of 3 exit criteria met · pass rate 66.7% · 1 open defect · 3 requirements at risk',
  )
  const relaxed = cleanCriteria([
    { id: 'critical-defects', on: true, value: 1 },
    { id: 'pass-rate', on: true, value: 60 },
  ])
  assert.equal(releaseReadiness({ matrix, cases, lines, defects: [defect('Critical')] }, relaxed).ready, true)
})

test('exit criteria and sign-offs are checked', () => {
  const all = cleanCriteria(DEFAULT_CRITERIA)
  assert.deepEqual(
    all.map(c => c.id),
    ['critical-defects', 'major-defects', 'pass-rate', 'critical-cases-run', 'requirements-passed'],
  )
  assert.equal(
    cleanCriteria([]).every(c => !c.on),
    true,
    'none given: all off',
  )
  assert.throws(() => cleanCriteria([{ id: 'pass-rate', on: true, value: 120 }]), /Pass rate: use a whole number/)
  assert.throws(() => cleanCriteria([{ id: 'critical-defects', on: true, value: 1.5 }]), /whole number/)
  assert.deepEqual(cleanSignoff({ decision: 'Go', note: ' ' }), { decision: 'Go', note: '' })
  assert.throws(() => cleanSignoff({ decision: 'No-go' }), /why/)
  assert.throws(() => cleanSignoff({ decision: 'Maybe' }), /Go or No-go/)
  assert.equal(releaseReadiness({ matrix, cases: [], lines: [], defects: [] }, []).ready, true, 'nothing to check')
})

const TENANT = '11111111-1111-4111-8111-111111111111'
const A = '00000000-0000-4000-8000-000000000001'
const state = {
  clients: [{ id: 'c1', name: 'Goldwing' }],
  projects: [{ id: 'p1', name: 'POS', clientId: 'c1', status: 'Active' }],
  items: [],
  accounts: [{ id: 'u1', name: 'Ana Reyes', role: 'Contributor' }],
  rtms: [
    {
      id: 'm1',
      name: 'POS RTM',
      clientId: 'c1',
      projectId: 'p1',
      status: 'Active',
      requirements: [{ id: 'r1', code: 'REQ-001', title: 'Checkout', parentId: '' }],
    },
  ],
}

test('release routes: the page data, exit criteria, and a sign-off worked out by the server', async () => {
  const db = memoryDb(['tenant_defects'])
  db.tables.tenant_test_cases.push({
    tenant_id: TENANT,
    id: A,
    matrix_id: 'm1',
    code: 'TC-001',
    data: {
      title: 'Cash sale',
      requirementIds: ['r1'],
      status: 'Ready',
      priority: 'Critical',
      steps: [{ action: 'Pay', expected: 'Receipt' }],
    },
  })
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
  registerRtmReleaseRoutes(app as any, deps)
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
  try {
    const created = (
      await ask('POST', '/api/requirements/test-runs', {
        matrixId: 'm1',
        run: { name: 'UAT 1', release: '4.2', caseIds: [A] },
      })
    ).body
    await ask('POST', '/api/requirements/test-runs', {
      matrixId: 'm1',
      run: { name: 'Other', release: '4.3', caseIds: [A] },
    })
    const releaseId = created.release.id
    const page = await ask('GET', `/api/requirements/releases/${releaseId}`)
    assert.equal(page.status, 200)
    assert.deepEqual(
      page.body.runs.map((run: any) => run.name),
      ['UAT 1'],
      'only its own runs',
    )
    assert.deepEqual(page.body.release.criteria, DEFAULT_CRITERIA, 'starts with the default criteria')
    assert.equal(page.body.defectsAvailable, false, 'before the v50 update')

    // No-go first: nothing passed yet.
    const nogo = await ask('POST', `/api/requirements/releases/${releaseId}/signoff`, {
      decision: 'No-go',
      note: 'TC-001 not run',
    })
    assert.equal(nogo.status, 201)
    assert.equal(nogo.body.release.signoffs[0].ready, false)
    assert.match(nogo.body.release.signoffs[0].summary, /^1 of 3 exit criteria met · nothing run/)

    await ask('PUT', `/api/requirements/test-runs/${created.run.id}/results/${A}`, {
      steps: [{ mark: 'Pass' }],
      revision: 0,
    })
    const lines = (await ask('GET', `/api/requirements/releases/${releaseId}`)).body.lines
    assert.deepEqual(
      lines.map((l: any) => l.status),
      ['Passed'],
    )
    const criteria = await ask('PUT', `/api/requirements/releases/${releaseId}/criteria`, {
      criteria: [{ id: 'pass-rate', on: true, value: 100 }],
      revision: 1,
    })
    assert.equal(criteria.status, 200)
    assert.equal(criteria.body.release.criteria.filter((c: any) => c.on).length, 1)
    assert.equal(
      (await ask('PUT', `/api/requirements/releases/${releaseId}/criteria`, { criteria: [], revision: 1 })).status,
      409,
      'a stale revision',
    )
    const go = await ask('POST', `/api/requirements/releases/${releaseId}/signoff`, { decision: 'Go', ready: false })
    assert.equal(go.body.release.signoffs[0].ready, true, 'worked out by the server, not taken from the browser')
    assert.equal(go.body.release.signoffs[0].byName, 'Ana Reyes')
    assert.equal(go.body.release.signoffs.length, 2)
    assert.equal(
      (await ask('POST', `/api/requirements/releases/${releaseId}/signoff`, { decision: 'Go' }, { 'x-role': 'Viewer' }))
        .status,
      403,
    )
    assert.equal((await ask('GET', '/api/requirements/releases/not-an-id')).status, 404)
  } finally {
    server.close()
  }
})

test('wiring: release routes registered', () => {
  const index = readFileSync(new URL('../server/index.ts', import.meta.url), 'utf8')
  assert.match(index, /registerRtmReleaseRoutes\(app, \{ db,/)
})
