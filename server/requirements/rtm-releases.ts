import { randomUUID } from 'node:crypto'
import type { Express } from 'express'
import { TestCaseError, type RtmTestCase } from '../../src/features/requirements/testCases'
import type { ResultLine, TestRun } from '../../src/features/requirements/testRuns'
import type { RtmDefect } from '../../src/features/requirements/defects'
import {
  cleanCriteria,
  cleanSignoff,
  DEFAULT_CRITERIA,
  readinessSummary,
  releaseReadiness,
  type ReleaseRecord,
  type Signoff,
} from '../../src/features/requirements/releaseReadiness'
import { rtmRouteKit, type RtmRouteDeps, type RtmUser } from './rtm-routes'

/**
 * Release readiness (Requirements & Traceability › Release readiness): a release of an RTM with its runs and their
 * results, its exit criteria, and Go / No-go sign-offs. Kept in the release's row of tenant_releases (schema v49), so
 * no database update. Who may see or change it follows the RTM (see rtm-routes).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const UNAVAILABLE = 'Release readiness is unavailable right now. Try again in a moment.'
const MISSING_TABLE =
  'Release readiness needs database update schema v49. Ask whoever manages the database to run database/migrations/schema-v49-rtm-test-runs.sql.'

export function registerRtmReleaseRoutes(app: Express, deps: RtmRouteDeps) {
  const { db } = deps
  const { now, who, name, scope, route, locked, matrixFor } = rtmRouteKit(deps, UNAVAILABLE)
  const check = (error: any) => {
    if (!error) return
    if (error.code === '42P01') throw new TestCaseError(MISSING_TABLE, 503)
    throw new TestCaseError(UNAVAILABLE, 503)
  }
  async function oneRelease(user: RtmUser, id: string) {
    if (!UUID.test(id)) throw new TestCaseError('Release not found.', 404)
    const r = await db
      .from('tenant_releases')
      .select('id,matrix_id,name,data')
      .eq('tenant_id', user.organizationId)
      .eq('id', id)
      .maybeSingle()
    check(r.error)
    if (!r.data) throw new TestCaseError('Release not found. It may have been deleted.', 404)
    const release = { ...r.data.data, id: r.data.id, matrixId: r.data.matrix_id, name: r.data.name } as ReleaseRecord
    return {
      ...release,
      criteria: release.criteria || DEFAULT_CRITERIA,
      signoffs: release.signoffs || [],
      revision: release.revision || 0,
    }
  }
  /** The release's runs, their results in short, and what the readiness page is worked out from. */
  async function evidence(user: RtmUser, release: ReleaseRecord) {
    const [runs, results, cases, defects] = await Promise.all([
      db
        .from('tenant_test_runs')
        .select('id,data')
        .eq('tenant_id', user.organizationId)
        .eq('matrix_id', release.matrixId),
      db
        .from('tenant_test_results')
        .select('run_id,case_id,status,at:data->executedAt,by:data->executedByName')
        .eq('tenant_id', user.organizationId)
        .eq('matrix_id', release.matrixId),
      db
        .from('tenant_test_cases')
        .select('id,code,data')
        .eq('tenant_id', user.organizationId)
        .eq('matrix_id', release.matrixId),
      db
        .from('tenant_defects')
        .select('id,code,data')
        .eq('tenant_id', user.organizationId)
        .eq('matrix_id', release.matrixId),
    ])
    check(runs.error)
    check(results.error)
    check(cases.error)
    const mine = ((runs.data || []) as { id: string; data: TestRun }[])
      .map(row => ({ ...row.data, id: row.id }))
      .filter(run => run.releaseId === release.id)
    const ids = new Set(mine.map(run => run.id))
    const lines: ResultLine[] = ((results.data || []) as any[])
      .filter(row => ids.has(String(row.run_id)))
      .map(row => ({
        runId: String(row.run_id),
        caseId: String(row.case_id),
        status: row.status,
        executedAt: String(row.at ?? row.data?.executedAt ?? ''),
        by: String(row.by ?? row.data?.executedByName ?? ''),
      }))
    return {
      runs: mine.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      lines,
      cases: ((cases.data || []) as { id: string; code: string; data: RtmTestCase }[]).map(row => ({
        ...row.data,
        id: row.id,
        code: row.code,
      })),
      // Before the v50 database update there are no defects to count.
      defects: defects.error
        ? []
        : ((defects.data || []) as { id: string; code: string; data: RtmDefect }[]).map(row => ({
            ...row.data,
            id: row.id,
            code: row.code,
          })),
      defectsAvailable: !defects.error,
    }
  }
  async function saveRelease(user: RtmUser, release: ReleaseRecord) {
    const { id, matrixId, name: title, ...data } = release
    const r = await db
      .from('tenant_releases')
      .update({ data: { ...data, id, matrixId, name: title }, updated_at: now() })
      .eq('tenant_id', user.organizationId)
      .eq('id', id)
    check(r.error)
  }

  app.get(
    '/api/requirements/releases/:id',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const release = await oneRelease(user, String(req.params.id))
      await matrixFor(user, release.matrixId, 'read')
      const { runs, lines, defectsAvailable } = await evidence(user, release)
      res.json({ release, runs, lines, defectsAvailable })
    }),
  )
  app.put(
    '/api/requirements/releases/:id/criteria',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const found = await oneRelease(user, String(req.params.id))
      await matrixFor(user, found.matrixId, 'write')
      const criteria = cleanCriteria(req.body?.criteria)
      const saved = await locked(`${user.organizationId}:${found.matrixId}:runs`, async () => {
        const current = await oneRelease(user, found.id)
        if (Number(req.body?.revision || 0) !== current.revision)
          throw new TestCaseError('Someone changed this release since you opened it. Open it again.', 409)
        const release = { ...current, criteria, revision: current.revision + 1 }
        await saveRelease(user, release)
        return release
      })
      res.json({ release: saved })
    }),
  )
  /** Go or No-go, with what the page said at that moment (worked out here, not taken from the browser). */
  app.post(
    '/api/requirements/releases/:id/signoff',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const found = await oneRelease(user, String(req.params.id))
      const { matrix } = await matrixFor(user, found.matrixId, 'write')
      const decision = cleanSignoff(req.body)
      const saved = await locked(`${user.organizationId}:${found.matrixId}:runs`, async () => {
        const current = await oneRelease(user, found.id)
        const { lines, cases, defects } = await evidence(user, current)
        const readiness = releaseReadiness({ matrix, cases, lines, defects }, current.criteria)
        const signoff: Signoff = {
          id: randomUUID(),
          ...decision,
          at: now(),
          byId: user.id,
          byName: name(user),
          ready: readiness.ready,
          summary: readinessSummary(readiness),
        }
        const release = {
          ...current,
          signoffs: [signoff, ...current.signoffs].slice(0, 200),
          revision: current.revision + 1,
        }
        await saveRelease(user, release)
        return release
      })
      res.status(201).json({ release: saved })
    }),
  )
}
