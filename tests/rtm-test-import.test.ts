import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import {
  cleanImport,
  importedSteps,
  importResults,
  matchTests,
  parseJUnit,
  parsePlaywrightJson,
  parseReport,
} from '../src/features/requirements/testImport'
import { TestCaseError, type RtmTestCase } from '../src/features/requirements/testCases'
import { registerRtmTestRunRoutes } from '../server/requirements/rtm-test-runs'
import { memoryDb } from './support/rtm-memory-db'

const testCase = (id: string, code: string, title: string, more: Partial<RtmTestCase> = {}) =>
  ({
    id,
    code,
    title,
    requirementIds: ['r1'],
    status: 'Ready',
    priority: 'High',
    type: 'Functional',
    steps: [
      { action: 'Ring up one item', expected: 'Total shows' },
      { action: 'Refund it', expected: 'Refund is the discounted price' },
    ],
    ...more,
  }) as RtmTestCase

test('JUnit XML: names with the class, failures and errors with their message, skipped, entities, comments', () => {
  const tests = parseJUnit(`<?xml version="1.0" encoding="UTF-8"?>
<testsuites><testsuite name="pos" tests="5">
  <testcase classname="Refunds" name="TC-001 partial refund keeps the discount &amp; tax" time="1.25"/>
  <testcase classname="Refunds" name="Void clears the sale" time="0.5">
    <failure message="expected &lt;0&gt; but got 1" type="AssertionError">stack…</failure>
  </testcase>
  <testcase name='crashes'><error><![CDATA[TypeError: x is undefined]]></error></testcase>
  <testcase name="later"><skipped message="not ready"/></testcase>
  <!-- <testcase name="commented out"/> -->
</testsuite></testsuites>`)
  assert.deepEqual(tests, [
    {
      name: 'Refunds › TC-001 partial refund keeps the discount & tax',
      status: 'Passed',
      message: '',
      durationMs: 1250,
    },
    { name: 'Refunds › Void clears the sale', status: 'Failed', message: 'expected <0> but got 1', durationMs: 500 },
    { name: 'crashes', status: 'Failed', message: 'TypeError: x is undefined', durationMs: 0 },
    { name: 'later', status: 'Skipped', message: '', durationMs: 0 },
  ])
  assert.throws(() => parseJUnit('<html><body>nope</body></html>'), TestCaseError)
})

test('Playwright JSON: nested describe titles (not the file), flaky passes, failures with the last error', () => {
  const esc = String.fromCharCode(27)
  const tests = parsePlaywrightJson({
    suites: [
      {
        title: 'refunds.spec.ts',
        specs: [{ title: 'TC-002 full refund', tests: [{ status: 'expected', results: [{ duration: 300 }] }] }],
        suites: [
          {
            title: 'Discounts',
            specs: [
              {
                title: 'senior discount',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      { status: 'failed', duration: 100, error: { message: 'first' } },
                      { status: 'failed', duration: 200, error: { message: `${esc}[31mExpected 90${esc}[39m` } },
                    ],
                  },
                ],
              },
              { title: 'PWD discount', tests: [{ status: 'flaky', results: [{ duration: 50 }, { duration: 60 }] }] },
              { title: 'later', tests: [{ status: 'skipped', results: [] }] },
            ],
          },
        ],
      },
    ],
  })
  assert.deepEqual(tests, [
    { name: 'TC-002 full refund', status: 'Passed', message: '', durationMs: 300 },
    { name: 'Discounts › senior discount', status: 'Failed', message: 'Expected 90', durationMs: 300 },
    { name: 'Discounts › PWD discount', status: 'Passed', message: '', durationMs: 110 },
    { name: 'Discounts › later', status: 'Skipped', message: '', durationMs: 0 },
  ])
  assert.throws(() => parsePlaywrightJson({ stats: {} }), TestCaseError)
})

test('a report file: XML or JSON by its content; empty, broken and other files are refused with a reason', () => {
  assert.equal(parseReport('r.xml', '﻿  <testsuite><testcase name="a"/></testsuite>').length, 1)
  assert.equal(
    parseReport('r.json', '{"suites":[{"title":"x","specs":[{"title":"a","tests":[{"status":"expected"}]}]}]}').length,
    1,
  )
  assert.throws(() => parseReport('r.xml', '<testsuite></testsuite>'), /has no tests/)
  assert.throws(() => parseReport('r.json', '{nope'), /could not be read as JSON/)
  assert.throws(() => parseReport('r.csv', 'a,b'), /JUnit XML report/)
})

test('matching: a case code as a whole word, else the title; retired and stepless cases never match', () => {
  const cases = [
    testCase('a', 'TC-1', 'Partial refund'),
    testCase('b', 'TC-10', 'Void clears the sale'),
    testCase('c', 'TC-3', 'Reports load', { status: 'Retired' }),
    testCase('d', 'TC-4', 'Print receipt', { steps: [{ action: ' ', expected: '' }] }),
  ]
  const matched = matchTests(
    [
      { name: 'Refunds › TC-10: void', status: 'Passed', message: '', durationMs: 0 },
      { name: 'tc-1 partial', status: 'Failed', message: 'x', durationMs: 0 },
      { name: 'Sales › Void clears the sale!', status: 'Passed', message: '', durationMs: 0 },
      { name: 'TC-3 reports', status: 'Passed', message: '', durationMs: 0 },
      { name: 'Print receipt', status: 'Passed', message: '', durationMs: 0 },
      { name: 'TC-100 something', status: 'Passed', message: '', durationMs: 0 },
    ],
    cases,
  )
  assert.deepEqual(
    matched.map(m => [m.caseId, m.how]),
    [
      ['b', 'code'],
      ['a', 'code'],
      ['b', 'title'],
      ['', ''],
      ['', ''],
      ['', ''],
    ],
  )
  const results = importResults(matched, 'junit.xml')
  assert.deepEqual(
    results.map(r => [r.caseId, r.status]),
    [
      ['b', 'Passed'],
      ['a', 'Failed'],
    ],
  )
  assert.equal(
    results[0].note,
    'Automated, from junit.xml.\nPassed: Refunds › TC-10: void\nPassed: Sales › Void clears the sale!',
  )
  assert.match(results[1].note, /\nError: x$/)
  const steps = cases[0].steps
  assert.deepEqual(importedSteps(steps, results[1]), [
    { mark: '', actual: '' },
    { mark: 'Fail', actual: 'Automated test failed: x' },
  ])
  assert.deepEqual(
    importedSteps(steps, { caseId: 'a', status: 'Skipped', note: '' }).map(s => s.mark),
    ['Skip', 'Skip'],
  )
})

test('an import as the server takes it: runnable cases of the RTM, one result each, known outcomes', () => {
  const cases = [testCase('a', 'TC-1', 'Partial refund'), testCase('c', 'TC-3', 'Old', { status: 'Retired' })]
  assert.deepEqual(cleanImport({ source: 'r.xml', results: [{ caseId: 'a', status: 'Passed', note: 'ok' }] }, cases), {
    source: 'r.xml',
    results: [{ caseId: 'a', status: 'Passed', note: 'ok' }],
  })
  assert.throws(() => cleanImport({ source: 'r.xml', results: [] }, cases), /nothing to import/)
  assert.throws(() => cleanImport({ results: [{ caseId: 'c', status: 'Passed' }] }, cases), /retired/)
  assert.throws(
    () => cleanImport({ results: [{ caseId: 'a', status: 'Blocked' }] }, cases),
    /Passed, Failed or Skipped/,
  )
  assert.throws(
    () =>
      cleanImport(
        {
          results: [
            { caseId: 'a', status: 'Passed' },
            { caseId: 'a', status: 'Failed' },
          ],
        },
        cases,
      ),
    /only one imported result/,
  )
})

const TENANT = '11111111-1111-4111-8111-111111111111'
const CASE_A = '00000000-0000-4000-8000-00000000000a'
const CASE_B = '00000000-0000-4000-8000-00000000000b'

test('import route: a new run with a result per case, its release, and the retest loop for linked defects', async () => {
  const db = memoryDb()
  const add = (table: string, row: any) => (db.tables as any)[table].push({ tenant_id: TENANT, ...row })
  for (const [id, code, title] of [
    [CASE_A, 'TC-001', 'Partial refund'],
    [CASE_B, 'TC-002', 'Void clears the sale'],
  ]) {
    const { id: _, code: __, ...data } = testCase(id, code, title)
    add('tenant_test_cases', { id, matrix_id: 'm1', code, data })
  }
  add('tenant_defects', {
    id: 'd1',
    matrix_id: 'm1',
    code: 'DEF-001',
    data: {
      title: 'Refund ignores discount',
      severity: 'Major',
      status: 'Fixed',
      links: [{ caseId: CASE_A, runId: 'old' }],
      requirementIds: [],
      history: [],
      revision: 1,
    },
  })
  const state = {
    clients: [],
    projects: [],
    items: [],
    accounts: [{ id: 'u1', name: 'Ana Reyes' }],
    rtms: [
      {
        id: 'm1',
        name: 'POS RTM',
        clientId: '',
        projectId: '',
        status: 'Active',
        requirements: [{ id: 'r1', code: 'REQ-001', title: 'Refunds', parentId: '' }],
      },
    ],
  }
  const app = express()
  app.use(express.json({ limit: '5mb' }))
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
  registerRtmTestRunRoutes(app as any, {
    db,
    requireAuth: pass,
    requireTenant: pass,
    load: async () => ({ data: state }),
    now: () => new Date('2026-12-04T03:00:00Z'),
  })
  const server = app.listen(0)
  const ask = async (body: any, headers: Record<string, string> = {}) => {
    const r = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/requirements/test-runs/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    return { status: r.status, body: await r.json() }
  }
  const body = {
    matrixId: 'm1',
    source: 'junit.xml',
    run: { name: 'Automated: nightly', release: '4.2', build: 'B300', environment: 'SIT' },
    results: [
      { caseId: CASE_A, status: 'Passed', note: 'Automated, from junit.xml.\nPassed: TC-001 partial refund' },
      { caseId: CASE_B, status: 'Failed', note: 'Automated, from junit.xml.\nFailed: void\nError: still there' },
    ],
  }
  try {
    assert.equal((await ask(body, { 'x-role': 'Viewer' })).status, 403, 'needs edit rights on the RTM')
    const r = await ask(body)
    assert.equal(r.status, 201)
    assert.equal(r.body.run.name, 'Automated: nightly')
    assert.deepEqual(r.body.run.caseIds, [CASE_A, CASE_B])
    assert.equal(r.body.release.name, '4.2')
    assert.deepEqual(r.body.counts, { passed: 1, failed: 1, skipped: 0 })
    assert.deepEqual(
      r.body.defects.map((d: any) => [d.code, d.status]),
      [['DEF-001', 'Closed']],
      'the passing retest closes the defect waiting for it',
    )
    const rows = db.tables.tenant_test_results
    assert.equal(rows.length, 2)
    const failed = rows.find(row => row.case_id === CASE_B)!
    assert.equal(failed.status, 'Failed')
    assert.deepEqual(
      failed.data.steps.map((s: any) => s.mark),
      ['', 'Fail'],
    )
    assert.equal(failed.data.steps[1].actual, 'Automated test failed: still there')
    assert.equal(failed.data.executedByName, 'Ana Reyes')
    assert.equal(failed.data.snapshot.code, 'TC-002')
    assert.equal(rows.find(row => row.case_id === CASE_A)!.data.status, 'Passed')

    const none = await ask({ ...body, results: [] })
    assert.equal(none.status, 400)
    const unknown = await ask({ ...body, results: [{ caseId: 'zzz', status: 'Passed' }] })
    assert.equal(unknown.status, 400)
    const noName = await ask({ ...body, run: { ...body.run, name: '' } })
    assert.equal(noName.status, 400)
  } finally {
    server.close()
  }
})
