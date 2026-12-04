// QA dashboard, ticket part (Requirements & Traceability › QA dashboard): one line per QA ticket queue the person may
// see (trackers made from the "QA ticket queue" template, not archived), from its rows and the tests kept in their
// history (qa_test changes), and the tests of the last days for the activity chart. Reads only.
import type { Express } from 'express'
import { QA_TEMPLATE_ID } from '../../src/features/trackers/qaTickets'
import { splitClientIds, TRACKER_LIMITS } from '../../src/features/trackers/trackerModel'
import { ACTIVITY_DAYS, isOutcome, queueQaRow, type QaEvent } from '../../src/features/requirements/qaDashboard'
import type { TrackerCore } from './tracker-core'

/** At most this many queues are worked out; the newest first. */
const QUEUES = 50

export function trackerQaDashboardRoutes(app: Express, core: TrackerCore) {
  const { scope, route, who, db, check, workspace, trackerVisibleIn, rowOut, columnsOf } = core
  const now = () => new Date(core.now())

  app.get(
    '/api/tracker-qa-dashboard',
    ...scope,
    route(async (req, res) => {
      const user = who(req),
        tenant = user.organizationId
      const r = await db
        .from('tenant_trackers')
        .select('*')
        .eq('tenant_id', tenant)
        .eq('template', QA_TEMPLATE_ID)
        .order('updated_at', { ascending: false })
        .limit(QUEUES + 50)
      check(r.error)
      const shown = trackerVisibleIn(await workspace(tenant), user)
      const trackers = (r.data || [])
        .filter((row: any) => !row.archived_at && (!row.private || row.created_by === user.id) && shown(row))
        .slice(0, QUEUES)
      const today = now()
      const since = new Date(today.getTime() - (ACTIVITY_DAYS + 1) * 86_400_000).toISOString()
      const events: QaEvent[] = []
      const queues = await Promise.all(
        trackers.map(async (tracker: any) => {
          const [rows, changes] = await Promise.all([
            db
              .from('tenant_tracker_rows')
              .select('*')
              .eq('tenant_id', tenant)
              .eq('tracker_id', tracker.id)
              .limit(TRACKER_LIMITS.rows),
            db
              .from('tenant_tracker_changes')
              .select('row_id,detail,created_at')
              .eq('tenant_id', tenant)
              .eq('tracker_id', tracker.id)
              .eq('kind', 'qa_test')
              .limit(20_000),
          ])
          check(rows.error)
          check(changes.error)
          const columns = columnsOf(tracker)
          const tests = (changes.data || []).map((entry: any) => ({
            rowId: String(entry.row_id || ''),
            outcome: String(entry.detail?.outcome || ''),
            at: String(entry.created_at || ''),
          }))
          for (const test of tests)
            if (isOutcome(test.outcome) && test.at >= since)
              events.push({ at: test.at, outcome: test.outcome, source: tracker.id })
          return queueQaRow({
            tracker: {
              id: tracker.id,
              name: tracker.name,
              clientIds: splitClientIds(tracker.client_id),
              projectIds: splitClientIds(tracker.project_id),
            },
            columns,
            rows: (rows.data || []).map((row: any) => rowOut(row, columns)),
            tests,
            now: today,
          })
        }),
      )
      res.json({ queues, events })
    }),
  )
}
