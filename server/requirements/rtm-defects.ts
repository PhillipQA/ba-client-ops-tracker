import { randomUUID } from 'node:crypto'
import type { Express } from 'express'
import {
  byUrgency,
  cleanDefect,
  defectAfterResult,
  defectChanges,
  DEFECT_LIMITS,
  nextDefectCode,
  type RtmDefect,
} from '../../src/features/requirements/defects'
import { TestCaseError } from '../../src/features/requirements/testCases'
import type { CaseResult } from '../../src/features/requirements/testRuns'
import { rtmRouteKit, type RtmRouteDeps, type RtmUser } from './rtm-routes'

/**
 * RTM defects (Requirements & Traceability › Defects): bugs raised from failed test cases, each a row of tenant_defects
 * (schema v50) under one RTM. Who may see or change them follows the RTM (see rtm-routes). A new result for a linked
 * case moves a defect waiting for a retest on (settleDefects, called by the test run routes).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const UNAVAILABLE = 'Defects are unavailable right now. Try again in a moment.'
const MISSING_TABLE =
  'Defects need database update schema v50. Ask whoever manages the database to run database/migrations/schema-v50-rtm-defects.sql.'
type Row = { id: string; matrix_id: string; code: string; data: RtmDefect }
const record = (row: Row): RtmDefect => ({ ...row.data, id: row.id, code: row.code, matrixId: row.matrix_id })

/**
 * After a result for a test case: the defects of its RTM that wait for a retest of it close (when every linked case
 * now passes) or reopen (when it failed). Returns the defects it changed; none before the v50 database update.
 */
export async function settleDefects(job: {
  db: any
  tenantId: string
  matrixId: string
  caseId: string
  status: CaseResult
  latest: ReadonlyMap<string, { status: CaseResult }>
  byName: string
  at: string
}) {
  const r = await job.db
    .from('tenant_defects')
    .select('id,matrix_id,code,data')
    .eq('tenant_id', job.tenantId)
    .eq('matrix_id', job.matrixId)
  if (r.error) return []
  const changed: RtmDefect[] = []
  for (const defect of ((r.data || []) as Row[]).map(record)) {
    const next = defectAfterResult(defect, job.caseId, job.status, job.latest)
    if (!next) continue
    const saved: RtmDefect = {
      ...defect,
      status: next.status,
      revision: defect.revision + 1,
      history: [{ at: job.at, byName: job.byName, summary: next.summary }, ...defect.history].slice(0, 500),
      updatedAt: job.at,
      updatedByName: job.byName,
    }
    const u = await job.db
      .from('tenant_defects')
      .update({ data: saved, updated_at: job.at })
      .eq('tenant_id', job.tenantId)
      .eq('id', defect.id)
    if (!u.error) changed.push(saved)
  }
  return changed
}

export function registerRtmDefectRoutes(app: Express, deps: RtmRouteDeps) {
  const { db } = deps
  const { now, who, name, scope, canWrite, route, locked, matrixFor } = rtmRouteKit(deps, UNAVAILABLE)
  const check = (error: any) => {
    if (!error) return
    if (error.code === '42P01') throw new TestCaseError(MISSING_TABLE, 503)
    if (error.code === '23505') throw new TestCaseError('That defect ID was just used. Try again.', 409)
    throw new TestCaseError(UNAVAILABLE, 503)
  }
  async function defectsOf(user: RtmUser, matrixId: string) {
    const r = await db
      .from('tenant_defects')
      .select('id,matrix_id,code,data')
      .eq('tenant_id', user.organizationId)
      .eq('matrix_id', matrixId)
    check(r.error)
    return ((r.data || []) as Row[]).map(record)
  }
  async function one(user: RtmUser, id: string) {
    if (!UUID.test(id)) throw new TestCaseError('Defect not found.', 404)
    const r = await db
      .from('tenant_defects')
      .select('id,matrix_id,code,data')
      .eq('tenant_id', user.organizationId)
      .eq('id', id)
      .maybeSingle()
    check(r.error)
    if (!r.data) throw new TestCaseError('Defect not found. It may have been deleted.', 404)
    return record(r.data as Row)
  }
  /** What a defect of this RTM may link to: its requirements, test cases and runs. */
  async function knownOf(user: RtmUser, matrix: { id: string; requirements: { id: string }[] }) {
    const ids = async (table: string) => {
      const r = await db.from(table).select('id').eq('tenant_id', user.organizationId).eq('matrix_id', matrix.id)
      check(r.error)
      return new Set(((r.data || []) as { id: string }[]).map(row => String(row.id)))
    }
    return {
      requirements: new Set(matrix.requirements.map(r => r.id)),
      cases: await ids('tenant_test_cases'),
      runs: await ids('tenant_test_runs'),
    }
  }
  const nameOf = (data: any) => (id: string) =>
    (Array.isArray(data?.accounts) ? data.accounts : []).find((a: any) => a?.id === id)?.name || 'someone'

  app.get(
    '/api/requirements/defects',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrix } = await matrixFor(user, req.query.matrixId, 'read')
      res.json({ defects: (await defectsOf(user, matrix.id)).sort(byUrgency), canEdit: canWrite(user) })
    }),
  )
  app.post(
    '/api/requirements/defects',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrix, people, data } = await matrixFor(user, req.body?.matrixId, 'write')
      const fields = cleanDefect(req.body?.defect, await knownOf(user, matrix), people)
      const saved = await locked(`${user.organizationId}:${matrix.id}:defects`, async () => {
        const existing = await defectsOf(user, matrix.id)
        if (existing.length >= DEFECT_LIMITS.perMatrix)
          throw new TestCaseError(`An RTM can hold at most ${DEFECT_LIMITS.perMatrix} defects.`)
        const at = now()
        const raised = typeof req.body?.raisedFrom === 'string' ? req.body.raisedFrom.slice(0, 300) : ''
        const defect: RtmDefect = {
          ...fields,
          id: randomUUID(),
          code: nextDefectCode(existing.map(item => item.code)),
          matrixId: matrix.id,
          revision: 1,
          history: [
            {
              at,
              byName: name(user),
              summary: `Raised${raised ? ` from ${raised}` : ''}${fields.assigneeId ? `, assigned to ${nameOf(data)(fields.assigneeId)}` : ''}`,
            },
          ],
          createdAt: at,
          createdBy: user.id,
          createdByName: name(user),
          updatedAt: at,
          updatedBy: user.id,
          updatedByName: name(user),
        }
        check(
          (
            await db.from('tenant_defects').insert({
              tenant_id: user.organizationId,
              id: defect.id,
              matrix_id: matrix.id,
              code: defect.code,
              data: defect,
              updated_at: at,
            })
          ).error,
        )
        return defect
      })
      res.status(201).json({ defect: saved })
    }),
  )
  app.put(
    '/api/requirements/defects/:id',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const found = await one(user, String(req.params.id))
      const { matrix, people, data } = await matrixFor(user, found.matrixId, 'write')
      const known = await knownOf(user, matrix)
      // Links to cases or runs deleted since may stay; new ones must exist.
      for (const link of found.links) {
        known.cases.add(link.caseId)
        if (link.runId) known.runs.add(link.runId)
      }
      for (const id of found.requirementIds) known.requirements.add(id)
      const fields = cleanDefect(req.body?.defect, known, people)
      const saved = await locked(`${user.organizationId}:${matrix.id}:defects`, async () => {
        const current = await one(user, found.id)
        if (Number(req.body?.revision) !== Number(current.revision))
          throw new TestCaseError(
            'Someone changed this defect since you opened it. Close it and open it again to see their changes.',
            409,
          )
        const at = now()
        const changes = defectChanges(current, fields, nameOf(data))
        const defect: RtmDefect = {
          ...current,
          ...fields,
          revision: current.revision + 1,
          history: [...changes.map(summary => ({ at, byName: name(user), summary })), ...current.history].slice(0, 500),
          updatedAt: at,
          updatedBy: user.id,
          updatedByName: name(user),
        }
        check(
          (
            await db
              .from('tenant_defects')
              .update({ data: defect, updated_at: at })
              .eq('tenant_id', user.organizationId)
              .eq('id', defect.id)
          ).error,
        )
        return defect
      })
      res.json({ defect: saved })
    }),
  )
  app.delete(
    '/api/requirements/defects/:id',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const found = await one(user, String(req.params.id))
      await matrixFor(user, found.matrixId, 'write')
      check((await db.from('tenant_defects').delete().eq('tenant_id', user.organizationId).eq('id', found.id)).error)
      res.json({ ok: true })
    }),
  )
}
