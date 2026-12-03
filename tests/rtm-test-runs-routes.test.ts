import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import express from 'express'
import { registerRtmTestRunRoutes } from '../server/requirements/rtm-test-runs'

type Row = Record<string, any>
const TENANT = '11111111-1111-4111-8111-111111111111'
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, C, D] = [ID(1), ID(2), ID(3), ID(4)]

/** The test tables in memory, with their primary and unique keys. Selected columns are ignored: whole rows come back. */
function memoryDb(missing: string[] = []) {
  const tables: Record<string, Row[]> = {
    tenant_test_cases: [],
    tenant_releases: [],
    tenant_test_runs: [],
    tenant_test_results: [],
  }
  const keys: Record<string, (r: Row) => string[]> = {
    tenant_test_cases: r => [`${r.tenant_id}|${r.id}`, `${r.tenant_id}|${r.matrix_id}|${String(r.code).toLowerCase()}`],
    tenant_releases: r => [`${r.tenant_id}|${r.id}`, `${r.tenant_id}|${r.matrix_id}|${String(r.name).toLowerCase()}`],
    tenant_test_runs: r => [`${r.tenant_id}|${r.id}`],
    tenant_test_results: r => [`${r.tenant_id}|${r.run_id}|${r.case_id}`],
  }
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
      if (missing.includes(this.table))
        return { data: null, error: { code: '42P01', message: 'relation does not exist' } }
      const rows = tables[this.table]
      if (this.action === 'insert') {
        const taken = new Set(rows.flatMap(keys[this.table]))
        if (this.values.some(v => keys[this.table](v).some(k => taken.has(k))))
          return { data: null, error: { code: '23505' } }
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
  return { from: (t: string) => new Query(t), tables }
}

const steps2 = [
  { action: 'Scan an item', expected: 'It is added' },
  { action: 'Pay cash', expected: 'A receipt prints' },
]
const testCase = (id: string, code: string, requirementIds: string[], more: Row = {}) => ({
  tenant_id: TENANT,
  id,
  matrix_id: 'm1',
  code,
  data: {
    id,
    code,
    matrixId: 'm1',
    title: `${code} title`,
    requirementIds,
    type: 'Functional',
    priority: 'High',
    status: 'Ready',
    preconditions: '',
    testData: '',
    steps: [{ action: 'Do it', expected: 'Done' }],
    ownerId: '',
    revision: 1,
    ...more,
  },
})
const seeded = (missing: string[] = []) => {
  const db = memoryDb(missing)
  db.tables.tenant_test_cases.push(
    testCase(A, 'TC-001', ['r1'], { steps: steps2 }),
    testCase(B, 'TC-002', ['r1'], { status: 'Draft' }),
    testCase(C, 'TC-003', ['r1'], { status: 'Retired' }),
    testCase(D, 'TC-004', ['r2']),
  )
  return db
}
const matrix = (over: Row = {}) => ({
  id: 'm1',
  name: 'POS 4.2 RTM',
  clientId: 'c1',
  projectId: 'p1',
  status: 'Active',
  requirements: [
    { id: 'r1', code: 'REQ-001', title: 'Checkout', parentId: '' },
    { id: 'r2', code: 'REQ-002', title: 'Refunds', parentId: '' },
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
/** A Drive that keeps files in memory. */
function memoryDrive(connected = true) {
  const files = new Map<string, Buffer>()
  const jobs: Row[] = []
  const trashed: string[] = []
  return {
    jobs,
    trashed,
    files,
    filer: {
      ready: async () => connected,
      file: async () => {
        throw new Error('not used')
      },
      store: async (job: Row) => {
        jobs.push(job)
        const fileId = `drive-${jobs.length}`
        files.set(fileId, job.bytes)
        return { fileId, url: `https://drive.google.com/file/d/${fileId}/view`, path: [] }
      },
      read: async (_t: string, fileId: string) => files.get(fileId)!,
      trash: async (_t: string, fileId: string) => void trashed.push(fileId),
    },
  }
}

async function serve(
  db: any,
  state: any,
  run: (
    ask: (
      m: string,
      p: string,
      b?: any,
      h?: Record<string, string>,
    ) => Promise<{ status: number; body: any; raw: Response }>,
  ) => Promise<void>,
  drive = memoryDrive(),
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
  let tick = 0
  registerRtmTestRunRoutes(app as any, {
    db,
    requireAuth: pass,
    requireTenant: pass,
    load: async () => ({ data: state }),
    now: () => new Date(Date.UTC(2026, 11, 3, 10, 0, tick++)),
    drive: () => drive.filer as any,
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
      const type = r.headers.get('content-type') || ''
      return { status: r.status, body: type.includes('json') ? await r.json() : await r.text(), raw: r }
    })
  } finally {
    server.close()
  }
}
const RUNS = '/api/requirements/test-runs'
const LIST = `${RUNS}?matrixId=m1`
const newRun = (over: Row = {}) => ({
  matrixId: 'm1',
  run: { name: 'Sprint 12 regression', release: '4.2', build: 'B135', environment: 'SIT', caseIds: [A, B], ...over },
})

test('test runs: a run of runnable cases, under a release found by name or added', async () => {
  const db = seeded()
  await serve(db, workspace(), async ask => {
    const first = await ask('POST', RUNS, newRun({ testers: { [A]: 'u2' } }))
    assert.equal(first.status, 201)
    assert.equal(first.body.run.status, 'Open')
    assert.equal(first.body.run.release, '4.2')
    assert.equal(first.body.run.releaseId, first.body.release.id)
    assert.deepEqual(first.body.run.testers, { [A]: 'u2' })
    assert.equal(first.body.run.createdByName, 'Ana Reyes')
    assert.equal((await ask('POST', RUNS, newRun({ caseIds: [C] }))).status, 400, 'a retired case')
    assert.equal((await ask('POST', RUNS, newRun({ testers: { [A]: 'stranger' } }))).status, 400)
    const second = await ask('POST', RUNS, newRun({ name: 'Smoke', release: ' 4.2 ', caseIds: [D] }))
    assert.equal(second.body.run.releaseId, first.body.release.id, 'same release, whatever the case and spaces')
    assert.equal((await ask('POST', RUNS, newRun({ name: 'No release', release: '' }))).body.run.releaseId, '')
    const list = await ask('GET', LIST)
    assert.equal(list.status, 200)
    assert.equal(list.body.canEdit, true)
    assert.deepEqual(
      list.body.releases.map((r: any) => r.name),
      ['4.2'],
    )
    assert.deepEqual(
      list.body.runs.map((r: any) => r.name),
      ['No release', 'Smoke', 'Sprint 12 regression'],
      'newest first',
    )
    assert.deepEqual(list.body.runs[2].progress, { passed: 0, failed: 0, blocked: 0, skipped: 0, notRun: 2, total: 2 })
    assert.ok(db.tables.tenant_test_runs.every(r => r.tenant_id === TENANT && r.matrix_id === 'm1'))
  })
})

test('test runs: results follow the steps, keep a revision, and drive the latest result and verdicts', async () => {
  const db = seeded()
  await serve(db, workspace(), async ask => {
    const run = (await ask('POST', RUNS, newRun())).body.run
    const record = (runId: string, caseId: string, marks: string[], revision = 0, note = '') =>
      ask('PUT', `${RUNS}/${runId}/results/${caseId}`, {
        steps: marks.map(mark => ({ mark, actual: mark === 'Fail' ? 'No receipt' : '' })),
        note,
        revision,
      })
    const failed = await record(run.id, A, ['Pass', 'Fail'])
    assert.equal(failed.status, 200)
    assert.equal(failed.body.result.status, 'Failed')
    assert.equal(failed.body.result.revision, 1)
    assert.equal(failed.body.result.snapshot.code, 'TC-001')
    assert.equal(failed.body.result.executedByName, 'Ana Reyes')
    assert.equal((await record(run.id, A, ['Pass', 'Pass'])).status, 409, 'a stale revision')
    assert.equal((await record(run.id, A, ['Pass'], 1)).status, 409, 'steps changed')
    assert.equal((await record(run.id, D, ['Pass'])).status, 404, 'not in this run')
    assert.equal((await record(run.id, B, ['Pass'])).body.result.status, 'Passed')
    let verdicts = (await ask('GET', '/api/requirements/test-verdicts')).body.verdicts
    assert.equal(verdicts.m1.r1.status, 'Failed')
    assert.equal(verdicts.m1.r2, undefined, 'REQ-002 has not run')
    const progress = (await ask('GET', LIST)).body.runs[0].progress
    assert.deepEqual(progress, { passed: 1, failed: 1, blocked: 0, skipped: 0, notRun: 0, total: 2 })
    // Retest the failed case on a new build: it passes, so REQ-001 passes.
    const retest = await ask('POST', RUNS, {
      ...newRun({ name: 'Retest', build: 'B136', caseIds: [A] }),
      retestOf: run.id,
    })
    assert.equal(retest.body.run.retestOf, run.id)
    assert.equal((await record(retest.body.run.id, A, ['Pass', 'Pass'])).body.result.status, 'Passed')
    verdicts = (await ask('GET', '/api/requirements/test-verdicts')).body.verdicts
    assert.equal(verdicts.m1.r1.status, 'Passed')
    const latest = (await ask('GET', LIST)).body.latest
    assert.equal(latest[A].runId, retest.body.run.id)
    const history = (await ask('GET', `/api/requirements/test-cases/${A}/results`)).body.history
    assert.deepEqual(
      history.map((h: any) => [h.status, h.run.name, h.run.build]),
      [
        ['Passed', 'Retest', 'B136'],
        ['Failed', 'Sprint 12 regression', 'B135'],
      ],
    )
    const detail = await ask('GET', `${RUNS}/${run.id}`)
    assert.equal(detail.body.results.length, 2)
    assert.equal((await ask('POST', RUNS, { ...newRun(), retestOf: ID(99) })).status, 404, 'retest of a deleted run')
  })
})

test('test runs: editing keeps cases with results, checks the revision, and a closed run takes no results', async () => {
  const db = seeded()
  await serve(db, workspace(), async ask => {
    const run = (await ask('POST', RUNS, newRun())).body.run
    await ask('PUT', `${RUNS}/${run.id}/results/${A}`, { steps: [{ mark: 'Pass' }, { mark: 'Pass' }], revision: 0 })
    const edit = (fields: Row, revision: number, status?: string) =>
      ask('PUT', `${RUNS}/${run.id}`, { run: { ...newRun().run, ...fields }, revision, status })
    const dropped = await edit({ caseIds: [B] }, 1)
    assert.equal(dropped.status, 409)
    assert.match(dropped.body.error, /TC-001 already has a result/)
    const renamed = await edit({ name: 'Sprint 12 full', caseIds: [A, B, D], release: '4.3' }, 1)
    assert.equal(renamed.status, 200)
    assert.equal(renamed.body.run.revision, 2)
    assert.equal(renamed.body.release.name, '4.3')
    assert.equal((await edit({}, 1)).status, 409, 'a stale revision')
    const closed = await edit({ caseIds: [A, B, D] }, 2, 'Closed')
    assert.equal(closed.body.run.status, 'Closed')
    const late = await ask('PUT', `${RUNS}/${run.id}/results/${B}`, { steps: [{ mark: 'Pass' }], revision: 0 })
    assert.equal(late.status, 409)
    assert.match(late.body.error, /closed/)
    assert.equal((await edit({ caseIds: [A, B, D] }, 3, 'Open')).body.run.status, 'Open')
    // A case retired after it joined the run may stay in it.
    db.tables.tenant_test_cases.find(r => r.id === D)!.data.status = 'Retired'
    assert.equal((await edit({ caseIds: [A, B, D] }, 4)).status, 200)
  })
})

test('test runs: evidence files go to Drive and leave the result revision alone', async () => {
  const db = seeded()
  const drive = memoryDrive()
  await serve(
    db,
    workspace(),
    async ask => {
      const run = (await ask('POST', RUNS, newRun())).body.run
      const png = Buffer.from('not really a png').toString('base64')
      const added = await ask('POST', `${RUNS}/${run.id}/results/${A}/evidence`, {
        fileName: 'receipt.png',
        mimeType: 'image/png',
        dataBase64: png,
      })
      assert.equal(added.status, 201)
      assert.equal(added.body.result.revision, 0, 'a file is not a new result')
      assert.equal(added.body.result.status, 'Not run')
      assert.deepEqual(
        drive.jobs[0].folders.map((f: any) => f.key),
        ['rtm-tests:m1', `test-run:${run.id}`],
      )
      assert.equal(drive.jobs[0].clientId, 'c1')
      const saved = await ask('PUT', `${RUNS}/${run.id}/results/${A}`, {
        steps: [{ mark: 'Pass' }, { mark: 'Pass' }],
        revision: 0,
      })
      assert.equal(saved.status, 200)
      assert.equal(saved.body.result.evidence.length, 1, 'kept when the result is saved')
      const file = saved.body.result.evidence[0]
      const download = await ask('GET', `${RUNS}/${run.id}/results/${A}/evidence/${file.id}`)
      assert.equal(download.status, 200)
      assert.equal(download.raw.headers.get('content-type'), 'image/png')
      assert.equal(download.body, 'not really a png')
      const bad = await ask('POST', `${RUNS}/${run.id}/results/${A}/evidence`, {
        fileName: 'tool.exe',
        mimeType: 'application/x-msdownload',
        dataBase64: png,
      })
      assert.equal(bad.status, 400)
      const removed = await ask('DELETE', `${RUNS}/${run.id}/results/${A}/evidence/${file.id}`)
      assert.equal(removed.body.result.evidence.length, 0)
      assert.deepEqual(drive.trashed, [file.fileId])
      await ask('POST', `${RUNS}/${run.id}/results/${B}/evidence`, { fileName: 'a.txt', dataBase64: png })
      assert.equal((await ask('DELETE', `${RUNS}/${run.id}`)).status, 200)
      assert.equal(db.tables.tenant_test_results.length, 0, 'its results go with it')
      assert.equal(db.tables.tenant_test_runs.length, 0)
      assert.equal(drive.trashed.length, 2, 'and its files go to the Drive trash')
    },
    drive,
  )
  await serve(
    seeded(),
    workspace(),
    async ask => {
      const run = (await ask('POST', RUNS, newRun())).body.run
      const r = await ask('POST', `${RUNS}/${run.id}/results/${A}/evidence`, { fileName: 'a.txt', dataBase64: 'YQ==' })
      assert.equal(r.status, 409)
      assert.match(r.body.error, /Google Drive/)
    },
    memoryDrive(false),
  )
})

test('test runs: who may see and change them follows the RTM', async () => {
  await serve(seeded(), workspace(), async ask => {
    const run = (await ask('POST', RUNS, newRun())).body.run
    const result = (h: Record<string, string>) =>
      ask('PUT', `${RUNS}/${run.id}/results/${B}`, { steps: [{ mark: 'Pass' }], revision: 0 }, h)
    assert.equal((await ask('GET', LIST, undefined, { 'x-modules': 'none' })).status, 403)
    assert.equal((await ask('GET', LIST, undefined, { 'x-role': 'Viewer' })).status, 200, 'a Viewer can read')
    assert.equal((await ask('POST', RUNS, newRun(), { 'x-role': 'Viewer' })).status, 403)
    assert.equal((await result({ 'x-role': 'Viewer' })).status, 403, 'nor record results')
    assert.equal((await result({ 'x-edit': 'clients' })).status, 403)
    assert.equal((await ask('POST', RUNS, { ...newRun(), matrixId: 'm2' })).status, 409, 'an archived RTM')
    assert.equal((await ask('GET', `${RUNS}/not-an-id`)).status, 404)
  })
  const strict = workspace({ access: { strictVisibility: true, assignments: [] } })
  const db = seeded()
  await serve(db, workspace(), async ask => {
    const run = (await ask('POST', RUNS, newRun())).body.run
    await ask('PUT', `${RUNS}/${run.id}/results/${B}`, { steps: [{ mark: 'Pass' }], revision: 0 })
  })
  await serve(db, strict, async ask => {
    assert.equal((await ask('GET', LIST)).status, 404)
    assert.equal((await ask('GET', `${RUNS}/${db.tables.tenant_test_runs[0].id}`)).status, 404)
    assert.deepEqual((await ask('GET', '/api/requirements/test-verdicts')).body.verdicts, {}, 'nothing of hidden RTMs')
  })
})

test('test runs: before the v49 database update, the tab says what to run and the RTM page carries on', async () => {
  await serve(seeded(['tenant_test_runs', 'tenant_releases', 'tenant_test_results']), workspace(), async ask => {
    const r = await ask('GET', LIST)
    assert.equal(r.status, 503)
    assert.match(r.body.error, /schema-v49-rtm-test-runs\.sql/)
    const verdicts = await ask('GET', '/api/requirements/test-verdicts')
    assert.equal(verdicts.status, 200)
    assert.deepEqual(verdicts.body.verdicts, {})
    assert.match(verdicts.body.unavailable, /schema v49/)
  })
})

test('wiring: routes registered with Drive, schema v49 migration folded into schema.sql', () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
  assert.match(
    read('server/index.ts'),
    /registerRtmTestRunRoutes\(app, \{[\s\S]*?drive: \(\) => communications\.driveFiler/,
  )
  const migration = read('database/migrations/schema-v49-rtm-test-runs.sql')
  for (const table of ['tenant_releases', 'tenant_test_runs', 'tenant_test_results'])
    assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}`))
  assert.match(migration, /REFERENCES public\.tenant_test_cases\(tenant_id, id\) ON DELETE CASCADE/)
  assert.match(migration, /49 as schema_version/)
  const schema = read('database/schema.sql')
  for (const table of ['tenant_releases', 'tenant_test_runs', 'tenant_test_results']) {
    assert.match(schema, new RegExp(`CREATE TABLE public\\.${table} \\(`))
    assert.match(schema, new RegExp(`'${table}'`), 'in the already-set-up guard')
  }
  assert.match(schema, /tenant_test_results_case_fkey FOREIGN KEY \(tenant_id, case_id\)/)
  assert.ok(Number(/(\d+) as schema_version/.exec(schema)?.[1]) >= 49)
})
