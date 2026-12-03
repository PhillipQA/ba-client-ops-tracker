import { randomUUID } from 'node:crypto'
import type { Express, Request, RequestHandler, Response } from 'express'
import { scopeFor } from '../../src/shared/access'
import { archivedWorkReason } from '../../src/features/tasks/lifecycle'
import type { RtmMatrix } from '../../src/features/requirements/rtm'
import {
  cleanTestCase,
  nextTestCaseCode,
  byCode,
  TEST_CASE_LIMITS,
  TestCaseError,
  type RtmTestCase,
} from '../../src/features/requirements/testCases'

/**
 * RTM test cases (Requirements & Traceability › Test cases). Each test case is a row of tenant_test_cases (schema
 * v48), under one RTM. Who may see or change them follows the RTM: the Requirements page, and the RTM's client or
 * project for people with per-person visibility. Changing them also needs edit rights on that page and an RTM that is
 * not archived (nor on a closed client or project).
 */
type Deps = {
  db: any
  requireAuth: RequestHandler
  requireTenant: RequestHandler
  load: (tenantId: string) => Promise<{ data: any }>
  now?: () => Date
}
type User = {
  id: string
  name?: string
  username?: string
  role: string
  organizationId: string
  modules?: string[]
  editModules?: string[]
  accountType?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MISSING_TABLE =
  'Test cases need database update schema v48. Ask whoever manages the database to run database/migrations/schema-v48-rtm-test-cases.sql.'

export function registerRtmTestCaseRoutes(app: Express, deps: Deps) {
  const { db } = deps
  const now = () => (deps.now ? deps.now() : new Date()).toISOString()
  const who = (req: Request) => (req as any).authUser as User
  const name = (user: User) =>
    String(user.name || user.username || 'User')
      .trim()
      .slice(0, 120) || 'User'
  const guard: RequestHandler = (req, res, next) => {
    const user = (req as any).authUser as User | undefined
    if (!db) return void res.status(503).json({ error: 'Database is not configured.' })
    if (!user?.organizationId || user.accountType === 'platform' || !user.modules?.includes('requirements'))
      return void res.status(403).json({ error: 'Requirements & Traceability access is required.' })
    res.setHeader('Cache-Control', 'no-store')
    next()
  }
  const scope = [deps.requireAuth, deps.requireTenant, guard]
  const canWrite = (user: User) =>
    user.role !== 'Viewer' && (!Array.isArray(user.editModules) || user.editModules.includes('requirements'))
  const check = (error: any) => {
    if (!error) return
    if (error.code === '42P01') throw new TestCaseError(MISSING_TABLE, 503)
    if (error.code === '23505') throw new TestCaseError('That test case ID is already used in this RTM.', 409)
    throw new TestCaseError('Test cases are unavailable right now. Try again in a moment.', 503)
  }
  const route =
    (handler: (req: Request, res: Response) => Promise<void>): RequestHandler =>
    async (req, res) => {
      try {
        await handler(req, res)
      } catch (error) {
        if (error instanceof TestCaseError) return void res.status(error.status).json({ error: error.message })
        res.status(500).json({ error: 'Test cases are unavailable right now. Try again in a moment.' })
      }
    }
  // One change at a time per RTM in this server, so two new cases never get the same TC-number.
  const queues = new Map<string, Promise<unknown>>()
  const locked = <T>(key: string, work: () => Promise<T>) => {
    const run = (queues.get(key) || Promise.resolve()).catch(() => undefined).then(work)
    queues.set(key, run)
    return run.finally(() => {
      if (queues.get(key) === run) queues.delete(key)
    })
  }

  /** The RTM, if this person may see it (or change it, for 'write'); "not found" otherwise, so ids reveal nothing. */
  async function matrixFor(user: User, matrixId: unknown, mode: 'read' | 'write') {
    if (typeof matrixId !== 'string' || !matrixId || matrixId.length > 100) throw new TestCaseError('Select an RTM.')
    const { data } = await deps.load(user.organizationId)
    const matrix = (Array.isArray(data?.rtms) ? data.rtms : []).find((m: RtmMatrix) => m?.id === matrixId) as
      | RtmMatrix
      | undefined
    if (!matrix) throw new TestCaseError('RTM not found. It may have been deleted.', 404)
    const access = scopeFor(data, user.id)
    const visible =
      access.all || access.fullClients.has(String(matrix.clientId)) || access.fullProjects.has(String(matrix.projectId))
    if (!visible) throw new TestCaseError('RTM not found. It may have been deleted.', 404)
    if (mode === 'write') {
      const writable =
        access.all ||
        access.writeClients.has(String(matrix.clientId)) ||
        access.writeProjects.has(String(matrix.projectId))
      if (!canWrite(user) || !writable) throw new TestCaseError('You can view this RTM but not change it.', 403)
      if (matrix.status === 'Archived')
        throw new TestCaseError('Archived RTM. Activate it to change its test cases.', 409)
      const reason = archivedWorkReason(data, matrix)
      if (reason) throw new TestCaseError(reason, 409)
      const owners = new Set((Array.isArray(data?.accounts) ? data.accounts : []).map((a: any) => String(a?.id)))
      return { matrix, owners }
    }
    return { matrix, owners: new Set<string>() }
  }
  async function casesOf(user: User, matrixId: string) {
    const r = await db
      .from('tenant_test_cases')
      .select('id,code,data')
      .eq('tenant_id', user.organizationId)
      .eq('matrix_id', matrixId)
    check(r.error)
    return (r.data || []) as { id: string; code: string; data: RtmTestCase }[]
  }
  async function one(user: User, id: string) {
    if (!UUID.test(id)) throw new TestCaseError('Test case not found.', 404)
    const r = await db
      .from('tenant_test_cases')
      .select('id,matrix_id,code,data')
      .eq('tenant_id', user.organizationId)
      .eq('id', id)
      .maybeSingle()
    check(r.error)
    if (!r.data) throw new TestCaseError('Test case not found. It may have been deleted.', 404)
    return r.data as { id: string; matrix_id: string; code: string; data: RtmTestCase }
  }
  const owner = (ownerId: string, owners: Set<string>) => {
    if (ownerId && !owners.has(ownerId)) throw new TestCaseError('Choose an owner from this account’s users.')
  }
  const record = (row: { id: string; code: string; data: RtmTestCase }) => ({ ...row.data, id: row.id, code: row.code })

  app.get(
    '/api/requirements/test-cases',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrix } = await matrixFor(user, req.query.matrixId, 'read')
      const rows = await casesOf(user, matrix.id)
      res.json({ testCases: rows.map(record).sort(byCode), canEdit: canWrite(user) })
    }),
  )
  app.post(
    '/api/requirements/test-cases',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrix, owners } = await matrixFor(user, req.body?.matrixId, 'write')
      const fields = cleanTestCase(req.body?.testCase, matrix)
      owner(fields.ownerId, owners)
      const saved = await locked(`${user.organizationId}:${matrix.id}`, async () => {
        const existing = await casesOf(user, matrix.id)
        if (existing.length >= TEST_CASE_LIMITS.perMatrix)
          throw new TestCaseError(`An RTM can hold at most ${TEST_CASE_LIMITS.perMatrix} test cases.`)
        const codes = new Set(existing.map(row => row.code.toLowerCase()))
        const code = fields.code || nextTestCaseCode(existing.map(row => row.code))
        if (codes.has(code.toLowerCase())) throw new TestCaseError(`${code} is already used in this RTM.`, 409)
        const at = now()
        const testCase: RtmTestCase = {
          ...fields,
          code,
          id: randomUUID(),
          matrixId: matrix.id,
          revision: 1,
          createdAt: at,
          createdBy: user.id,
          createdByName: name(user),
          updatedAt: at,
          updatedBy: user.id,
          updatedByName: name(user),
        }
        const r = await db.from('tenant_test_cases').insert({
          tenant_id: user.organizationId,
          id: testCase.id,
          matrix_id: matrix.id,
          code,
          data: testCase,
          updated_at: at,
        })
        check(r.error)
        return testCase
      })
      res.status(201).json({ testCase: saved })
    }),
  )
  app.put(
    '/api/requirements/test-cases/:id',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const row = await one(user, String(req.params.id))
      const { matrix, owners } = await matrixFor(user, row.matrix_id, 'write')
      const fields = cleanTestCase(req.body?.testCase, matrix)
      owner(fields.ownerId, owners)
      const saved = await locked(`${user.organizationId}:${matrix.id}`, async () => {
        const current = await one(user, row.id)
        if (Number(req.body?.revision) !== Number(current.data.revision))
          throw new TestCaseError(
            'Someone changed this test case since you opened it. Close it and open it again to see their changes.',
            409,
          )
        const code = fields.code || current.code
        if (code.toLowerCase() !== current.code.toLowerCase()) {
          const taken = (await casesOf(user, matrix.id)).some(
            other => other.id !== current.id && other.code.toLowerCase() === code.toLowerCase(),
          )
          if (taken) throw new TestCaseError(`${code} is already used in this RTM.`, 409)
        }
        const at = now()
        const testCase: RtmTestCase = {
          ...current.data,
          ...fields,
          code,
          id: current.id,
          matrixId: matrix.id,
          revision: Number(current.data.revision || 1) + 1,
          updatedAt: at,
          updatedBy: user.id,
          updatedByName: name(user),
        }
        const r = await db
          .from('tenant_test_cases')
          .update({ code, data: testCase, updated_at: at })
          .eq('tenant_id', user.organizationId)
          .eq('id', current.id)
        check(r.error)
        return testCase
      })
      res.json({ testCase: saved })
    }),
  )
  app.delete(
    '/api/requirements/test-cases/:id',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const row = await one(user, String(req.params.id))
      await matrixFor(user, row.matrix_id, 'write')
      const r = await db.from('tenant_test_cases').delete().eq('tenant_id', user.organizationId).eq('id', row.id)
      check(r.error)
      res.json({ ok: true })
    }),
  )
  /**
   * Many test cases at once, from an imported sheet (read and matched in the browser). Every case is checked here
   * again. One whose ID is already used in the RTM is left out and listed; a blank ID gets the next TC-number.
   */
  app.post(
    '/api/requirements/test-cases/import',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrix } = await matrixFor(user, req.body?.matrixId, 'write')
      const given = req.body?.testCases
      if (!Array.isArray(given) || !given.length) throw new TestCaseError('There are no test cases to import.')
      if (given.length > TEST_CASE_LIMITS.import)
        throw new TestCaseError(`Import at most ${TEST_CASE_LIMITS.import} test cases at a time.`)
      const cleaned = given.map((input: any, index: number) => {
        try {
          return { fields: cleanTestCase({ ...input, ownerId: '' }, matrix), index }
        } catch (error) {
          if (error instanceof TestCaseError) return { error: error.message, index }
          throw error
        }
      })
      const result = await locked(`${user.organizationId}:${matrix.id}`, async () => {
        const existing = await casesOf(user, matrix.id)
        const codes = existing.map(row => row.code)
        const taken = new Set(codes.map(code => code.toLowerCase()))
        if (existing.length + cleaned.length > TEST_CASE_LIMITS.perMatrix)
          throw new TestCaseError(`An RTM can hold at most ${TEST_CASE_LIMITS.perMatrix} test cases.`)
        const at = now()
        const skipped: { index: number; reason: string }[] = []
        const rows: any[] = []
        for (const item of cleaned) {
          if ('error' in item) {
            skipped.push({ index: item.index, reason: item.error as string })
            continue
          }
          const fields = item.fields!
          if (fields.code && taken.has(fields.code.toLowerCase())) {
            skipped.push({ index: item.index, reason: `${fields.code} is already used in this RTM.` })
            continue
          }
          const code = fields.code || nextTestCaseCode(codes)
          codes.push(code)
          taken.add(code.toLowerCase())
          const testCase: RtmTestCase = {
            ...fields,
            code,
            id: randomUUID(),
            matrixId: matrix.id,
            revision: 1,
            createdAt: at,
            createdBy: user.id,
            createdByName: name(user),
            updatedAt: at,
            updatedBy: user.id,
            updatedByName: name(user),
          }
          rows.push({
            tenant_id: user.organizationId,
            id: testCase.id,
            matrix_id: matrix.id,
            code,
            data: testCase,
            updated_at: at,
          })
        }
        if (rows.length) check((await db.from('tenant_test_cases').insert(rows)).error)
        return { created: rows.length, skipped }
      })
      res.json(result)
    }),
  )
}
