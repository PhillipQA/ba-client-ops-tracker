import type { Express } from 'express'
import { TestCaseError, type RtmTestCase } from '../../src/features/requirements/testCases'
import type { ResultLine, TestRun } from '../../src/features/requirements/testRuns'
import type { RtmDefect } from '../../src/features/requirements/defects'
import type { ReleaseRecord } from '../../src/features/requirements/releaseReadiness'
import type { RtmMatrix } from '../../src/features/requirements/rtm'
import { ACTIVITY_DAYS, isOutcome, rtmQaRow, type QaEvent } from '../../src/features/requirements/qaDashboard'
import { rtmRouteKit, type RtmRouteDeps, type RtmUser } from './rtm-routes'

/**
 * QA dashboard, RTM part (Requirements & Traceability › QA dashboard): one line per RTM the person may see, worked out
 * from its test cases, every result, runs, releases and defects (Phases 1–4), and the tests of the last days for the
 * activity chart. Reads only; no database update. Archived RTMs are left out.
 */
const UNAVAILABLE = 'The QA dashboard is unavailable right now. Try again in a moment.'
const MISSING_TABLE =
  'The QA dashboard needs database update schema v49. Ask whoever manages the database to run database/migrations/schema-v49-rtm-test-runs.sql.'

export function registerRtmQaDashboardRoutes(app: Express, deps: RtmRouteDeps) {
  const { db } = deps
  const { who, scope, route, visibleMatrices } = rtmRouteKit(deps, UNAVAILABLE)
  const now = () => (deps.now ? deps.now() : new Date())
  const check = (error: any) => {
    if (!error) return
    if (error.code === '42P01') throw new TestCaseError(MISSING_TABLE, 503)
    throw new TestCaseError(UNAVAILABLE, 503)
  }
  /** Every row of a table for the account, grouped by RTM. */
  async function byMatrix<T>(user: RtmUser, table: string, columns: string, shape: (row: any) => T, optional = false) {
    const r = await db.from(table).select(columns).eq('tenant_id', user.organizationId)
    if (r.error && optional) return null
    check(r.error)
    const out = new Map<string, T[]>()
    for (const row of r.data || []) {
      const key = String(row.matrix_id)
      if (!out.has(key)) out.set(key, [])
      out.get(key)!.push(shape(row))
    }
    return out
  }

  app.get(
    '/api/requirements/qa-dashboard',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrices } = await visibleMatrices(user)
      const shown = (matrices as RtmMatrix[]).filter(matrix => matrix.status !== 'Archived')
      const [cases, lines, runs, releases, defects] = await Promise.all([
        byMatrix<RtmTestCase>(user, 'tenant_test_cases', 'id,code,matrix_id,data', row => ({
          ...row.data,
          id: row.id,
          code: row.code,
        })),
        byMatrix<ResultLine>(
          user,
          'tenant_test_results',
          'run_id,case_id,matrix_id,status,at:data->executedAt,by:data->executedByName',
          row => ({
            runId: String(row.run_id),
            caseId: String(row.case_id),
            status: row.status,
            executedAt: String(row.at ?? row.data?.executedAt ?? ''),
            by: String(row.by ?? row.data?.executedByName ?? ''),
          }),
        ),
        byMatrix<Pick<TestRun, 'id' | 'releaseId'>>(user, 'tenant_test_runs', 'id,matrix_id,release_id', row => ({
          id: String(row.id),
          releaseId: String(row.release_id || row.data?.releaseId || ''),
        })),
        byMatrix<ReleaseRecord>(user, 'tenant_releases', 'id,matrix_id,name,data', row => ({
          ...row.data,
          id: row.id,
          matrixId: row.matrix_id,
          name: row.name,
        })),
        // Before the v50 database update there are no defects to count.
        byMatrix<RtmDefect>(
          user,
          'tenant_defects',
          'id,code,matrix_id,data',
          row => ({ ...row.data, id: row.id }),
          true,
        ),
      ])
      const of = <T>(map: Map<string, T[]> | null, id: string) => map?.get(id) || []
      const rtms = shown.map(matrix =>
        rtmQaRow({
          matrix,
          cases: of(cases, matrix.id),
          lines: of(lines, matrix.id),
          runs: of(runs, matrix.id),
          releases: of(releases, matrix.id),
          defects: of(defects, matrix.id),
        }),
      )
      // The tests of the last days (one more than shown, for time zones ahead of the server's), for the chart.
      const since = new Date(now().getTime() - (ACTIVITY_DAYS + 1) * 86_400_000).toISOString()
      const events: QaEvent[] = shown.flatMap(matrix =>
        of(lines, matrix.id)
          .filter(line => isOutcome(line.status) && line.executedAt >= since)
          .map(line => ({ at: line.executedAt, outcome: line.status as QaEvent['outcome'], source: matrix.id })),
      )
      res.json({ rtms, events, defectsAvailable: Boolean(defects) })
    }),
  )
}
