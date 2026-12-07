import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import express from 'express'
import { registerRtmTestCaseRoutes } from '../server/requirements/rtm-test-cases'

/** One update of database/migrations.sql: from its "-- Schema vNN:" header to the next one. */
const migrationSection = (sql: string, version: number) =>
  sql.split('\n-- Schema v').find(part => part.startsWith(`${version}:`)) || ''

type Row = Record<string, any>
const TENANT = '11111111-1111-4111-8111-111111111111'

/** tenant_test_cases in memory, with its (tenant_id, matrix_id, code) unique key. */
function memoryDb(missing = false) {
  const rows: Row[] = []
  class Query {
    action = 'read'
    values: Row[] = []
    filters: ((row: Row) => boolean)[] = []
    one = false
    constructor(public table: string) {}
    select() {
      return this
    }
    insert(v: Row | Row[]) {
      this.action = 'insert'
      this.values = Array.isArray(v) ? v : [v]
      return this
    }
    update(v: Row) {
      this.action = 'update'
      this.values = [v]
      return this
    }
    delete() {
      this.action = 'delete'
      return this
    }
    eq(c: string, v: any) {
      this.filters.push(r => r[c] === v)
      return this
    }
    maybeSingle() {
      this.one = true
      return this
    }
    then(resolve: any, reject: any) {
      return Promise.resolve(this.run()).then(resolve, reject)
    }
    run() {
      if (missing) return { data: null, error: { code: '42P01', message: 'relation does not exist' } }
      const key = (r: Row) => `${r.tenant_id}|${r.matrix_id}|${String(r.code).toLowerCase()}`
      if (this.action === 'insert') {
        const keys = new Set(rows.map(key))
        if (this.values.some(v => keys.has(key(v)))) return { data: null, error: { code: '23505' } }
        rows.push(...structuredClone(this.values))
        return { data: null, error: null }
      }
      const matched = rows.filter(r => this.filters.every(f => f(r)))
      if (this.action === 'update') {
        matched.forEach(r => Object.assign(r, structuredClone(this.values[0])))
        return { data: null, error: null }
      }
      if (this.action === 'delete') {
        for (const r of matched) rows.splice(rows.indexOf(r), 1)
        return { data: null, error: null }
      }
      return { data: this.one ? structuredClone(matched[0] ?? null) : structuredClone(matched), error: null }
    }
  }
  return { from: (t: string) => new Query(t), rows }
}

const matrix = (over: Row = {}) => ({
  id: 'm1',
  name: 'POS 4.2 RTM',
  clientId: 'c1',
  projectId: 'p1',
  status: 'Active',
  requirements: [
    { id: 'r1', code: 'REQ-001', title: 'Cashier login', parentId: '' },
    { id: 'r2', code: 'REQ-002', title: 'Discounts', parentId: '' },
  ],
  ...over,
})
const workspace = (over: Row = {}) => ({
  clients: [{ id: 'c1', name: 'Goldwing Retail' }],
  projects: [{ id: 'p1', name: 'POS upgrade', clientId: 'c1', status: 'Active' }],
  items: [],
  accounts: [
    { id: 'u1', name: 'Ana Reyes', role: 'Contributor' },
    { id: 'u2', name: 'Ben Cruz', role: 'Contributor' },
  ],
  rtms: [matrix(), matrix({ id: 'm2', name: 'Archived RTM', status: 'Archived' })],
  ...over,
})

async function serve(
  db: any,
  state: any,
  run: (
    ask: (m: string, p: string, b?: any, h?: Record<string, string>) => Promise<{ status: number; body: any }>,
  ) => Promise<void>,
) {
  const app = express()
  app.use(express.json())
  app.use((req: any, _res, next) => {
    req.authUser = {
      id: String(req.headers['x-user'] || 'u1'),
      name: 'Ana Reyes',
      role: String(req.headers['x-role'] || 'Contributor'),
      organizationId: TENANT,
      modules: req.headers['x-modules'] === 'none' ? ['clients'] : ['requirements'],
      ...(req.headers['x-edit'] ? { editModules: String(req.headers['x-edit']).split(',') } : {}),
      accountType: 'tenant',
    }
    next()
  })
  const pass = (_q: any, _s: any, n: any) => n()
  registerRtmTestCaseRoutes(app as any, {
    db,
    requireAuth: pass,
    requireTenant: pass,
    load: async () => ({ data: state }),
    now: () => new Date('2026-12-03T10:00:00Z'),
  })
  const server = app.listen(0)
  try {
    const address = server.address() as any
    await run(async (m, p, b, h = {}) => {
      const r = await fetch(`http://127.0.0.1:${address.port}${p}`, {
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
const LIST = '/api/requirements/test-cases?matrixId=m1'
const steps = [{ action: 'Enter a wrong PIN 5 times', expected: 'The account locks' }]

test('test cases: add, number, edit with a revision check, and delete', async () => {
  const db = memoryDb()
  await serve(db, workspace(), async ask => {
    assert.deepEqual((await ask('GET', LIST)).body, { testCases: [], canEdit: true })
    const first = await ask('POST', '/api/requirements/test-cases', {
      matrixId: 'm1',
      testCase: { title: 'Lock after 5 wrong PINs', requirementIds: ['r1'], steps, ownerId: 'u2' },
    })
    assert.equal(first.status, 201)
    assert.equal(first.body.testCase.code, 'TC-001')
    assert.equal(first.body.testCase.createdByName, 'Ana Reyes')
    assert.equal(first.body.testCase.revision, 1)
    const second = await ask('POST', '/api/requirements/test-cases', {
      matrixId: 'm1',
      testCase: { title: 'Senior discount', requirementIds: ['r2'] },
    })
    assert.equal(second.body.testCase.code, 'TC-002')
    assert.equal(
      (await ask('POST', '/api/requirements/test-cases', { matrixId: 'm1', testCase: { code: 'tc-001', title: 'X' } }))
        .status,
      409,
      'an ID already used in the RTM',
    )
    assert.equal(
      (
        await ask('POST', '/api/requirements/test-cases', {
          matrixId: 'm1',
          testCase: { title: 'X', ownerId: 'stranger' },
        })
      ).status,
      400,
      'an owner from outside the account',
    )
    const id = first.body.testCase.id
    const edited = await ask('PUT', `/api/requirements/test-cases/${id}`, {
      revision: 1,
      testCase: { ...first.body.testCase, title: 'Lock the cashier after 5 wrong PINs', status: 'Ready' },
    })
    assert.equal(edited.status, 200)
    assert.equal(edited.body.testCase.revision, 2)
    assert.equal(edited.body.testCase.createdAt, first.body.testCase.createdAt)
    assert.equal(
      (await ask('PUT', `/api/requirements/test-cases/${id}`, { revision: 1, testCase: first.body.testCase })).status,
      409,
      'someone changed it since',
    )
    assert.equal(
      (
        await ask('PUT', `/api/requirements/test-cases/${id}`, {
          revision: 2,
          testCase: { ...edited.body.testCase, code: 'TC-002' },
        })
      ).status,
      409,
      'renaming onto another case',
    )
    const list = (await ask('GET', LIST)).body.testCases
    assert.deepEqual(
      list.map((c: any) => c.code),
      ['TC-001', 'TC-002'],
    )
    assert.equal((await ask('DELETE', `/api/requirements/test-cases/${second.body.testCase.id}`)).status, 200)
    assert.equal((await ask('GET', LIST)).body.testCases.length, 1)
    assert.equal((await ask('DELETE', '/api/requirements/test-cases/not-an-id')).status, 404)
    assert.equal(
      db.rows.every(r => r.tenant_id === TENANT && r.matrix_id === 'm1'),
      true,
    )
  })
})

test('test cases: who may see and change them follows the RTM', async () => {
  await serve(memoryDb(), workspace(), async ask => {
    const add = (h: Record<string, string>, matrixId = 'm1') =>
      ask('POST', '/api/requirements/test-cases', { matrixId, testCase: { title: 'X' } }, h)
    assert.equal((await ask('GET', LIST, undefined, { 'x-modules': 'none' })).status, 403)
    assert.equal((await ask('GET', LIST, undefined, { 'x-role': 'Viewer' })).status, 200, 'a Viewer can read')
    assert.equal((await add({ 'x-role': 'Viewer' })).status, 403)
    assert.equal((await add({ 'x-edit': 'clients' })).status, 403, 'a job role that may only view this page')
    assert.equal((await add({ 'x-edit': 'requirements' })).status, 201)
    assert.equal((await add({}, 'm2')).status, 409, 'an archived RTM')
    assert.equal((await ask('GET', '/api/requirements/test-cases?matrixId=nope')).status, 404)
  })
  // Per-person visibility on: someone not on the RTM's client or project gets "not found".
  const strict = workspace({ access: { strictVisibility: true, assignments: [] } })
  await serve(memoryDb(), strict, async ask => {
    assert.equal((await ask('GET', LIST)).status, 404)
  })
})

test('test cases: import numbers blank IDs, leaves out used ones and bad rows', async () => {
  await serve(memoryDb(), workspace(), async ask => {
    await ask('POST', '/api/requirements/test-cases', { matrixId: 'm1', testCase: { code: 'TC-005', title: 'Old' } })
    const result = await ask('POST', '/api/requirements/test-cases/import', {
      matrixId: 'm1',
      testCases: [
        { code: '', title: 'One', requirementIds: ['r1'], steps },
        { code: 'TC-005', title: 'Same ID as an existing case' },
        { code: '', title: '' },
        { code: 'LOGIN-1', title: 'Own ID' },
        { code: '', title: 'Two' },
      ],
    })
    assert.equal(result.status, 200)
    assert.equal(result.body.created, 3)
    assert.deepEqual(
      result.body.skipped.map((s: any) => s.index),
      [1, 2],
    )
    const codes = (await ask('GET', LIST)).body.testCases.map((c: any) => c.code)
    assert.deepEqual(codes, ['LOGIN-1', 'TC-005', 'TC-006', 'TC-007'])
    assert.equal(
      (await ask('POST', '/api/requirements/test-cases/import', { matrixId: 'm1', testCases: [] })).status,
      400,
    )
  })
})

test('test cases: before the v48 database update, the tab says what to run', async () => {
  await serve(memoryDb(true), workspace(), async ask => {
    const r = await ask('GET', LIST)
    assert.equal(r.status, 503)
    assert.match(r.body.error, /database\/migrations\.sql/)
  })
})

test('wiring: routes registered, schema v48 migration folded into schema.sql', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  assert.match(read('server/index.ts'), /registerRtmTestCaseRoutes\(app, \{ db,/)
  const migration = migrationSection(read('database/migrations.sql'), 48)
  assert.match(migration, /CREATE TABLE IF NOT EXISTS public\.tenant_test_cases/)
  assert.match(migration, /UNIQUE \(tenant_id, matrix_id, code\)/)
  assert.ok(migration, 'database/migrations.sql has a schema v48 section')
  const schema = read('database/schema.sql')
  assert.match(schema, /CREATE TABLE public\.tenant_test_cases/)
  assert.match(schema, /tenant_test_cases_code_key UNIQUE \(tenant_id, matrix_id, code\)/)
  assert.match(schema, /'tenant_test_cases'/, 'in the already-set-up guard')
  assert.ok(Number(/(\d+) as schema_version/.exec(schema)?.[1]) >= 48)
})
