// QA tests of backlog tickets (QA ticket queue trackers, Test view): every test of a ticket is kept in the row's
// history as a "qa_test" change (tenant_tracker_changes, no new table), so it lives and dies with the tracker. The row's
// QA status, build, retests and last-tested date are then saved by the browser like any edit, so the usual checks,
// automations and Sheet sync apply. See src/features/trackers/qaTickets.ts.
import { randomUUID } from 'node:crypto'
import type { Express } from 'express'
import { cleanQaTest, QA_LIMITS, type QaTest } from '../../src/features/trackers/qaTickets'
import { TrackerError } from '../../src/features/trackers/trackerModel'
import { UUID } from './tracker-common'
import type { TrackerCore } from './tracker-core'

const KIND = 'qa_test'

export function trackerQaTestRoutes(app: Express, core: TrackerCore) {
  const { scope, route, who, idParam, trackerRow, db, check, oneRow, now, readOnly } = core
  const out = (entry: any): QaTest => ({
    id: entry.id,
    rowId: String(entry.row_id || ''),
    outcome: entry.detail?.outcome,
    build: String(entry.detail?.build || ''),
    environment: String(entry.detail?.environment || ''),
    checks: Array.isArray(entry.detail?.checks) ? entry.detail.checks : [],
    comment: String(entry.detail?.comment || ''),
    retest: Number(entry.detail?.retest || 0),
    at: entry.created_at,
    byId: String(entry.actor_id || ''),
    byName: String(entry.actor_name || ''),
  })
  const testsOf = async (tenant: string, trackerId: string, rowId: string) => {
    const r = await db
      .from('tenant_tracker_changes')
      .select('id,row_id,actor_id,actor_name,kind,detail,created_at')
      .eq('tenant_id', tenant)
      .eq('tracker_id', trackerId)
      .eq('row_id', rowId)
      .eq('kind', KIND)
      .order('created_at', { ascending: false })
      .limit(QA_LIMITS.perRow)
    check(r.error)
    return (r.data || []).map(out)
  }

  app.get(
    '/api/trackers/:id/rows/:rowId/qa-tests',
    ...scope,
    route(async (req, res) => {
      const user = who(req),
        tenant = user.organizationId,
        id = idParam(req)
      await trackerRow(tenant, id, user)
      const rowId = String(req.params.rowId)
      if (!UUID.test(rowId)) throw new TrackerError('Row not found.', 404)
      res.json({ tests: await testsOf(tenant, id, rowId) })
    }),
  )
  /** A finished test of a ticket. Its number (first test, retest 1, 2…) is counted here, not taken from the browser. */
  app.post(
    '/api/trackers/:id/rows/:rowId/qa-tests',
    ...scope,
    route(async (req, res) => {
      const user = who(req),
        tenant = user.organizationId,
        id = idParam(req)
      if (readOnly(user)) throw new TrackerError('You can view this tracker but not change it.', 403)
      await trackerRow(tenant, id, user)
      const row = await oneRow(tenant, id, String(req.params.rowId))
      const test = cleanQaTest(req.body?.test)
      const earlier = await testsOf(tenant, id, row.id)
      if (earlier.length >= QA_LIMITS.perRow)
        throw new TrackerError(`A ticket can keep at most ${QA_LIMITS.perRow} tests.`)
      const entry = {
        id: randomUUID(),
        tenant_id: tenant,
        tracker_id: id,
        row_id: row.id,
        actor_id: user.id,
        actor_name: user.name,
        kind: KIND,
        detail: { ...test, retest: earlier.length },
        created_at: now(),
      }
      check((await db.from('tenant_tracker_changes').insert(entry)).error)
      res.status(201).json({ test: out(entry) })
    }),
  )
}
