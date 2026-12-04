import { randomUUID } from 'node:crypto'
import type { Express } from 'express'
import type { RtmMatrix, MatrixVerdicts } from '../../src/features/requirements/rtm'
import { TestCaseError, type RtmTestCase } from '../../src/features/requirements/testCases'
import {
  caseResult,
  cleanResult,
  cleanRun,
  isRecorded,
  latestResults,
  matrixVerdicts,
  RUN_LIMITS,
  runnable,
  runProgress,
  type EvidenceFile,
  type ResultLine,
  type TestRelease,
  type TestResult,
  type TestRun,
} from '../../src/features/requirements/testRuns'
import type { DriveFiler } from '../integrations/google-drive'
import {
  evidenceBase64,
  normalizedEvidenceMimeType,
  safeEvidenceFileName,
  TASK_EVIDENCE_MAX_BYTES,
  TASK_EVIDENCE_MIME_TYPES,
} from '../tasks/evidence-files'
import { rtmRouteKit, type RtmRouteDeps, type RtmUser } from './rtm-routes'
import { settleDefects } from './rtm-defects'
import { cleanImport, importedSteps } from '../../src/features/requirements/testImport'

/**
 * RTM test runs (Requirements & Traceability › Test runs): runs of an RTM's test cases against a build, one result per
 * case per run, and what the latest results say about each requirement (its Testing stage). Rows of tenant_releases,
 * tenant_test_runs and tenant_test_results (schema v49). Who may see or change them follows the RTM (see rtm-routes);
 * recording results needs edit rights, like changing the RTM. Evidence files go to the account's Google Drive, under the
 * RTM's Client / Project folder.
 */
type Deps = RtmRouteDeps & { drive?: () => DriveFiler | undefined }
type RunRow = { id: string; matrix_id: string; release_id: string | null; data: TestRun }
type ResultRow = { run_id: string; case_id: string; status: string; data: TestResult }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const UNAVAILABLE = 'Test runs are unavailable right now. Try again in a moment.'
const MISSING_TABLE =
  'Test runs need database update schema v49. Ask whoever manages the database to run database/migrations/schema-v49-rtm-test-runs.sql.'

export function registerRtmTestRunRoutes(app: Express, deps: Deps) {
  const { db } = deps
  const { now, who, name, scope, canWrite, route, locked, matrixFor, visibleMatrices } = rtmRouteKit(deps, UNAVAILABLE)
  const check = (error: any) => {
    if (!error) return
    if (error.code === '42P01') throw new TestCaseError(MISSING_TABLE, 503)
    if (error.code === '23505') throw new TestCaseError('Someone else just added the same release. Try again.', 409)
    throw new TestCaseError(UNAVAILABLE, 503)
  }
  const id = (value: unknown, what: string) => {
    const text = String(value || '')
    if (!UUID.test(text)) throw new TestCaseError(`${what} not found.`, 404)
    return text
  }

  async function casesOf(user: RtmUser, matrixId?: string) {
    let query = db.from('tenant_test_cases').select('id,code,matrix_id,data').eq('tenant_id', user.organizationId)
    if (matrixId) query = query.eq('matrix_id', matrixId)
    const r = await query
    check(r.error)
    return ((r.data || []) as { id: string; code: string; matrix_id: string; data: RtmTestCase }[]).map(row => ({
      ...row.data,
      id: row.id,
      code: row.code,
      matrixId: row.matrix_id,
    }))
  }
  async function releasesOf(user: RtmUser, matrixId: string) {
    const r = await db
      .from('tenant_releases')
      .select('id,data')
      .eq('tenant_id', user.organizationId)
      .eq('matrix_id', matrixId)
    check(r.error)
    return ((r.data || []) as { id: string; data: TestRelease }[]).map(row => ({ ...row.data, id: row.id }))
  }
  async function runsOf(user: RtmUser, matrixId: string) {
    const r = await db
      .from('tenant_test_runs')
      .select('id,matrix_id,release_id,data')
      .eq('tenant_id', user.organizationId)
      .eq('matrix_id', matrixId)
    check(r.error)
    return ((r.data || []) as RunRow[]).map(row => ({ ...row.data, id: row.id }))
  }
  /** Results in short (no steps), for one RTM, one run, one case, or the whole account. */
  async function linesOf(user: RtmUser, filter: { matrixId?: string; runId?: string; caseId?: string } = {}) {
    let query = db
      .from('tenant_test_results')
      .select('run_id,case_id,matrix_id,status,at:data->executedAt,by:data->executedByName')
      .eq('tenant_id', user.organizationId)
    if (filter.matrixId) query = query.eq('matrix_id', filter.matrixId)
    if (filter.runId) query = query.eq('run_id', filter.runId)
    if (filter.caseId) query = query.eq('case_id', filter.caseId)
    const r = await query
    check(r.error)
    return ((r.data || []) as any[]).map(row => ({
      runId: String(row.run_id),
      caseId: String(row.case_id),
      matrixId: String(row.matrix_id),
      status: row.status,
      executedAt: String(row.at ?? row.data?.executedAt ?? ''),
      by: String(row.by ?? row.data?.executedByName ?? ''),
    })) as (ResultLine & { matrixId: string })[]
  }
  async function oneRun(user: RtmUser, runId: unknown) {
    const r = await db
      .from('tenant_test_runs')
      .select('id,matrix_id,release_id,data')
      .eq('tenant_id', user.organizationId)
      .eq('id', id(runId, 'Test run'))
      .maybeSingle()
    check(r.error)
    if (!r.data) throw new TestCaseError('Test run not found. It may have been deleted.', 404)
    const row = r.data as RunRow
    return { ...row.data, id: row.id, matrixId: row.matrix_id } as TestRun
  }
  async function oneResult(user: RtmUser, runId: string, caseId: string) {
    const r = await db
      .from('tenant_test_results')
      .select('run_id,case_id,status,data')
      .eq('tenant_id', user.organizationId)
      .eq('run_id', runId)
      .eq('case_id', caseId)
      .maybeSingle()
    check(r.error)
    return r.data ? ((r.data as ResultRow).data as TestResult) : null
  }
  async function oneCase(user: RtmUser, caseId: string, matrixId: string) {
    const r = await db
      .from('tenant_test_cases')
      .select('id,code,matrix_id,data')
      .eq('tenant_id', user.organizationId)
      .eq('id', caseId)
      .maybeSingle()
    check(r.error)
    if (!r.data || r.data.matrix_id !== matrixId)
      throw new TestCaseError('This test case was deleted. It cannot be run any more.', 404)
    return { ...r.data.data, id: r.data.id, code: r.data.code } as RtmTestCase
  }
  /** The run's release: found by name in the RTM, or added. None for a run without one. */
  async function releaseFor(user: RtmUser, matrixId: string, release: string, releases: TestRelease[]) {
    if (!release) return null
    const known = releases.find(item => item.name.toLowerCase() === release.toLowerCase())
    if (known) return known
    const added: TestRelease = {
      id: randomUUID(),
      matrixId,
      name: release,
      createdAt: now(),
      createdBy: user.id,
      createdByName: name(user),
    }
    check(
      (
        await db.from('tenant_releases').insert({
          tenant_id: user.organizationId,
          id: added.id,
          matrix_id: matrixId,
          name: added.name,
          data: added,
          updated_at: added.createdAt,
        })
      ).error,
    )
    return added
  }
  /** The run open for results, and the case in it, for someone who may change the RTM. */
  async function runCase(user: RtmUser, runId: unknown, caseId: unknown) {
    const run = await oneRun(user, runId)
    const { matrix } = await matrixFor(user, run.matrixId, 'write')
    if (run.status === 'Closed') throw new TestCaseError('This run is closed. Reopen it to record results.', 409)
    const testCaseId = id(caseId, 'Test case')
    if (!run.caseIds.includes(testCaseId)) throw new TestCaseError('This test case is not in this run.', 404)
    return { run, matrix, testCase: await oneCase(user, testCaseId, run.matrixId) }
  }
  const blankResult = (run: TestRun, testCase: RtmTestCase): TestResult => ({
    runId: run.id,
    caseId: testCase.id,
    matrixId: run.matrixId,
    status: 'Not run',
    steps: testCase.steps.map(() => ({ mark: '', actual: '' })),
    note: '',
    snapshot: snapshotOf(testCase),
    evidence: [],
    revision: 0,
    executedAt: '',
    executedBy: '',
    executedByName: '',
  })
  const snapshotOf = (testCase: RtmTestCase) => ({
    code: testCase.code,
    title: testCase.title,
    preconditions: testCase.preconditions,
    testData: testCase.testData,
    steps: testCase.steps,
  })
  async function writeResult(user: RtmUser, result: TestResult, existed: boolean) {
    const row = { matrix_id: result.matrixId, status: result.status, data: result, updated_at: now() }
    const r = existed
      ? await db
          .from('tenant_test_results')
          .update(row)
          .eq('tenant_id', user.organizationId)
          .eq('run_id', result.runId)
          .eq('case_id', result.caseId)
      : await db
          .from('tenant_test_results')
          .insert({ tenant_id: user.organizationId, run_id: result.runId, case_id: result.caseId, ...row })
    check(r.error)
  }
  /** A new open run of the RTM, with its release found by name or added. Call it inside the RTM's runs lock. */
  async function newRun(user: RtmUser, matrixId: string, fields: ReturnType<typeof cleanRun>, retestOf: string) {
    const release = await releaseFor(user, matrixId, fields.release, await releasesOf(user, matrixId))
    const at = now()
    const run: TestRun = {
      ...fields,
      release: release?.name || '',
      id: randomUUID(),
      matrixId: matrixId,
      releaseId: release?.id || '',
      status: 'Open',
      retestOf,
      revision: 1,
      createdAt: at,
      createdBy: user.id,
      createdByName: name(user),
      updatedAt: at,
      updatedBy: user.id,
      updatedByName: name(user),
    }
    check(
      (
        await db.from('tenant_test_runs').insert({
          tenant_id: user.organizationId,
          id: run.id,
          matrix_id: matrixId,
          release_id: release?.id || null,
          data: run,
          updated_at: at,
        })
      ).error,
    )
    return { run, release }
  }
  const drive = async (tenantId: string) => {
    const filer = deps.drive?.()
    if (!filer?.store || !filer.read || !filer.trash || !(await filer.ready(tenantId).catch(() => false)))
      throw new TestCaseError(
        'Evidence files are kept in the account’s Google Drive, which is not connected. Ask your administrator to connect it.',
        409,
      )
    return filer
  }

  app.get(
    '/api/requirements/test-runs',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrix } = await matrixFor(user, req.query.matrixId, 'read')
      const [releases, runs, lines] = await Promise.all([
        releasesOf(user, matrix.id),
        runsOf(user, matrix.id),
        linesOf(user, { matrixId: matrix.id }),
      ])
      res.json({
        releases: releases.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        runs: runs
          .map(run => ({
            ...run,
            progress: runProgress(
              run.caseIds,
              lines.filter(line => line.runId === run.id),
            ),
          }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        latest: Object.fromEntries(latestResults(lines)),
        canEdit: canWrite(user),
      })
    }),
  )
  app.get(
    '/api/requirements/test-runs/:id',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const run = await oneRun(user, req.params.id)
      await matrixFor(user, run.matrixId, 'read')
      const r = await db
        .from('tenant_test_results')
        .select('run_id,case_id,status,data')
        .eq('tenant_id', user.organizationId)
        .eq('run_id', run.id)
      check(r.error)
      res.json({ run, results: ((r.data || []) as ResultRow[]).map(row => row.data) })
    }),
  )
  app.post(
    '/api/requirements/test-runs',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrix, people } = await matrixFor(user, req.body?.matrixId, 'write')
      const cases = await casesOf(user, matrix.id)
      const fields = cleanRun(req.body?.run, new Set(cases.filter(runnable).map(item => item.id)), people)
      const saved = await locked(`${user.organizationId}:${matrix.id}:runs`, async () => {
        const runs = await runsOf(user, matrix.id)
        const retestOf = String(req.body?.retestOf || '')
        if (retestOf && !runs.some(run => run.id === retestOf))
          throw new TestCaseError('The run to retest was deleted.', 404)
        return newRun(user, matrix.id, fields, retestOf)
      })
      res.status(201).json(saved)
    }),
  )
  /**
   * Automated results (Import results): a new run of the matched cases with a result each, read from a JUnit XML or
   * Playwright JSON report in the browser (testImport.ts). Defects waiting for a retest of these cases close or reopen,
   * as for a result recorded by hand.
   */
  app.post(
    '/api/requirements/test-runs/import',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrix, people } = await matrixFor(user, req.body?.matrixId, 'write')
      const cases = await casesOf(user, matrix.id)
      const imported = cleanImport(req.body, cases)
      const fields = cleanRun(
        { ...(req.body?.run || {}), caseIds: imported.results.map(item => item.caseId), testers: {} },
        new Set(cases.filter(runnable).map(item => item.id)),
        people,
      )
      const saved = await locked(`${user.organizationId}:${matrix.id}:runs`, async () => {
        const created = await newRun(user, matrix.id, fields, '')
        const at = now()
        const results = imported.results.map(item => {
          const testCase = cases.find(one => one.id === item.caseId)!
          const steps = importedSteps(testCase.steps, item)
          const result: TestResult = {
            ...blankResult(created.run, testCase),
            steps,
            status: caseResult(steps),
            note: item.note,
            revision: 1,
            executedAt: at,
            executedBy: user.id,
            executedByName: name(user),
          }
          return result
        })
        for (let start = 0; start < results.length; start += 200)
          check(
            (
              await db.from('tenant_test_results').insert(
                results.slice(start, start + 200).map(result => ({
                  tenant_id: user.organizationId,
                  run_id: result.runId,
                  case_id: result.caseId,
                  matrix_id: result.matrixId,
                  status: result.status,
                  data: result,
                  updated_at: at,
                })),
              )
            ).error,
          )
        return { ...created, results }
      })
      // The retest loop, for the cases that defects are linked to.
      const linked = await db
        .from('tenant_defects')
        .select('id,data')
        .eq('tenant_id', user.organizationId)
        .eq('matrix_id', matrix.id)
      const watched = new Set<string>(
        linked.error
          ? []
          : (linked.data || []).flatMap((row: any) =>
              (Array.isArray(row.data?.links) ? row.data.links : []).map((link: any) => String(link?.caseId || '')),
            ),
      )
      const defects: Awaited<ReturnType<typeof settleDefects>> = []
      if (watched.size) {
        const latest = latestResults(await linesOf(user, { matrixId: matrix.id }))
        for (const result of saved.results)
          if (watched.has(result.caseId) && isRecorded(result.status))
            defects.push(
              ...(await settleDefects({
                db,
                tenantId: user.organizationId,
                matrixId: matrix.id,
                caseId: result.caseId,
                status: result.status,
                latest,
                byName: name(user),
                at: result.executedAt,
              })),
            )
      }
      res.status(201).json({
        run: saved.run,
        release: saved.release,
        counts: {
          passed: saved.results.filter(result => result.status === 'Passed').length,
          failed: saved.results.filter(result => result.status === 'Failed').length,
          skipped: saved.results.filter(result => result.status === 'Skipped').length,
        },
        defects,
      })
    }),
  )
  app.put(
    '/api/requirements/test-runs/:id',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const found = await oneRun(user, req.params.id)
      const { matrix, people } = await matrixFor(user, found.matrixId, 'write')
      const cases = await casesOf(user, matrix.id)
      const existing = new Set(cases.map(item => item.id))
      // Cases already in the run may stay, even if retired since; new ones must be runnable.
      const allowed = new Set([
        ...cases.filter(runnable).map(item => item.id),
        ...found.caseIds.filter(caseId => existing.has(caseId)),
      ])
      const fields = cleanRun(req.body?.run, allowed, people)
      const status = req.body?.status === 'Closed' || req.body?.status === 'Open' ? req.body.status : undefined
      const saved = await locked(`${user.organizationId}:${matrix.id}:runs`, async () => {
        const current = await oneRun(user, found.id)
        if (Number(req.body?.revision) !== Number(current.revision))
          throw new TestCaseError(
            'Someone changed this run since you opened it. Close it and open it again to see their changes.',
            409,
          )
        const kept = new Set(fields.caseIds)
        const recorded = new Set(
          (await linesOf(user, { runId: current.id })).filter(line => line.status !== 'Not run').map(l => l.caseId),
        )
        const dropped = current.caseIds.filter(caseId => !kept.has(caseId) && recorded.has(caseId))
        if (dropped.length) {
          const codes = dropped.map(caseId => cases.find(item => item.id === caseId)?.code || 'A deleted case')
          throw new TestCaseError(
            `${codes.join(', ')} already ${dropped.length === 1 ? 'has a result' : 'have results'} in this run, so ${dropped.length === 1 ? 'it stays' : 'they stay'}.`,
            409,
          )
        }
        const release = await releaseFor(user, matrix.id, fields.release, await releasesOf(user, matrix.id))
        const at = now()
        const run: TestRun = {
          ...current,
          ...fields,
          release: release?.name || '',
          releaseId: release?.id || '',
          status: status || current.status,
          revision: current.revision + 1,
          updatedAt: at,
          updatedBy: user.id,
          updatedByName: name(user),
        }
        const r = await db
          .from('tenant_test_runs')
          .update({ release_id: release?.id || null, data: run, updated_at: at })
          .eq('tenant_id', user.organizationId)
          .eq('id', run.id)
        check(r.error)
        return { run, release }
      })
      res.json(saved)
    }),
  )
  app.delete(
    '/api/requirements/test-runs/:id',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const run = await oneRun(user, req.params.id)
      await matrixFor(user, run.matrixId, 'write')
      const files = await locked(`${user.organizationId}:${run.matrixId}:runs`, async () => {
        const r = await db
          .from('tenant_test_results')
          .select('run_id,case_id,status,data')
          .eq('tenant_id', user.organizationId)
          .eq('run_id', run.id)
        check(r.error)
        const evidence = ((r.data || []) as ResultRow[]).flatMap(row => row.data?.evidence || [])
        check(
          (await db.from('tenant_test_results').delete().eq('tenant_id', user.organizationId).eq('run_id', run.id))
            .error,
        )
        check((await db.from('tenant_test_runs').delete().eq('tenant_id', user.organizationId).eq('id', run.id)).error)
        return evidence
      })
      // Its evidence files go to the Drive trash, where they can still be restored for a while.
      const filer = files.length ? await drive(user.organizationId).catch(() => null) : null
      if (filer) for (const file of files) await filer.trash!(user.organizationId, file.fileId).catch(() => undefined)
      res.json({ ok: true })
    }),
  )
  /** One case's result in a run: a mark and an actual result per step, and a note. */
  app.put(
    '/api/requirements/test-runs/:id/results/:caseId',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { run, testCase } = await runCase(user, req.params.id, req.params.caseId)
      const fields = cleanResult(req.body, testCase.steps)
      const saved = await locked(`${user.organizationId}:${run.id}`, async () => {
        const current = await oneResult(user, run.id, testCase.id)
        if (Number(req.body?.revision || 0) !== Number(current?.revision || 0))
          throw new TestCaseError(
            'Someone recorded a result for this case since you opened it. Open it again to see theirs.',
            409,
          )
        const result: TestResult = {
          ...(current || blankResult(run, testCase)),
          ...fields,
          snapshot: snapshotOf(testCase),
          evidence: current?.evidence || [],
          revision: Number(current?.revision || 0) + 1,
          executedAt: now(),
          executedBy: user.id,
          executedByName: name(user),
        }
        await writeResult(user, result, Boolean(current))
        return result
      })
      // The retest loop: defects waiting for a retest of this case close or reopen.
      const defects = isRecorded(saved.status)
        ? await settleDefects({
            db,
            tenantId: user.organizationId,
            matrixId: run.matrixId,
            caseId: testCase.id,
            status: saved.status,
            latest: latestResults(await linesOf(user, { matrixId: run.matrixId })),
            byName: name(user),
            at: saved.executedAt,
          })
        : []
      res.json({ result: saved, defects })
    }),
  )
  /** A screenshot or file for a case's result, kept in Drive under the RTM's Client / Project / test evidence folder. */
  app.post(
    '/api/requirements/test-runs/:id/results/:caseId/evidence',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { run, matrix, testCase } = await runCase(user, req.params.id, req.params.caseId)
      const fileName = safeEvidenceFileName(req.body?.fileName)
      const mimeType = normalizedEvidenceMimeType(req.body?.mimeType, fileName)
      if (!TASK_EVIDENCE_MIME_TYPES.has(mimeType)) throw new TestCaseError('This evidence file type is not supported.')
      let bytes: Buffer
      try {
        bytes = evidenceBase64(req.body?.dataBase64)
      } catch (error) {
        throw new TestCaseError((error as Error).message)
      }
      const before = await oneResult(user, run.id, testCase.id)
      if ((before?.evidence.length || 0) >= RUN_LIMITS.evidence)
        throw new TestCaseError(`A result can have at most ${RUN_LIMITS.evidence} evidence files.`)
      const filer = await drive(user.organizationId)
      const stored = await filer.store!({
        tenantId: user.organizationId,
        clientId: matrix.clientId,
        projectId: matrix.projectId,
        folders: [
          { key: `rtm-tests:${matrix.id}`, name: `${matrix.name} test evidence` },
          { key: `test-run:${run.id}`, name: run.name },
        ],
        name: fileName,
        mimeType,
        bytes,
      })
      const file: EvidenceFile = {
        id: randomUUID(),
        fileId: stored.fileId,
        name: fileName,
        mimeType,
        size: bytes.length,
        addedAt: now(),
        addedByName: name(user),
      }
      // A file does not change the result's revision, so a result being filled in meanwhile still saves.
      const saved = await locked(`${user.organizationId}:${run.id}`, async () => {
        const current = await oneResult(user, run.id, testCase.id)
        const result = current || blankResult(run, testCase)
        const next = { ...result, evidence: [...(result.evidence || []), file] }
        await writeResult(user, next, Boolean(current))
        return next
      })
      res.status(201).json({ result: saved, file })
    }),
  )
  app.delete(
    '/api/requirements/test-runs/:id/results/:caseId/evidence/:fileId',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { run, testCase } = await runCase(user, req.params.id, req.params.caseId)
      const removed = await locked(`${user.organizationId}:${run.id}`, async () => {
        const current = await oneResult(user, run.id, testCase.id)
        const file = current?.evidence.find(item => item.id === req.params.fileId)
        if (!current || !file) throw new TestCaseError('Evidence file not found.', 404)
        const next = { ...current, evidence: current.evidence.filter(item => item.id !== file.id) }
        await writeResult(user, next, true)
        return { next, file }
      })
      const filer = await drive(user.organizationId).catch(() => null)
      if (filer) await filer.trash!(user.organizationId, removed.file.fileId).catch(() => undefined)
      res.json({ result: removed.next })
    }),
  )
  app.get(
    '/api/requirements/test-runs/:id/results/:caseId/evidence/:fileId',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const run = await oneRun(user, req.params.id)
      await matrixFor(user, run.matrixId, 'read')
      const result = await oneResult(user, run.id, id(req.params.caseId, 'Test case'))
      const file = result?.evidence.find(item => item.id === req.params.fileId)
      if (!file) throw new TestCaseError('Evidence file not found.', 404)
      const filer = await drive(user.organizationId)
      const bytes = await filer.read!(user.organizationId, file.fileId, TASK_EVIDENCE_MAX_BYTES + 1024)
      res.setHeader('Content-Type', file.mimeType)
      res.setHeader(
        'Content-Disposition',
        `${file.mimeType.startsWith('image/') || file.mimeType === 'application/pdf' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      )
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.end(bytes)
    }),
  )
  /** A test case's results across runs, newest first. */
  app.get(
    '/api/requirements/test-cases/:id/results',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const caseId = id(req.params.id, 'Test case')
      const r = await db
        .from('tenant_test_cases')
        .select('id,matrix_id')
        .eq('tenant_id', user.organizationId)
        .eq('id', caseId)
        .maybeSingle()
      check(r.error)
      if (!r.data) throw new TestCaseError('Test case not found. It may have been deleted.', 404)
      const { matrix } = await matrixFor(user, r.data.matrix_id, 'read')
      const [lines, runs] = await Promise.all([linesOf(user, { caseId }), runsOf(user, matrix.id)])
      const byId = new Map(runs.map(run => [run.id, run]))
      res.json({
        history: lines
          .filter(line => line.status !== 'Not run' && byId.has(line.runId))
          .sort((a, b) => b.executedAt.localeCompare(a.executedAt))
          .map(line => {
            const run = byId.get(line.runId)!
            return {
              ...line,
              run: { name: run.name, release: run.release, build: run.build, environment: run.environment },
            }
          }),
      })
    }),
  )
  /**
   * What the latest results say about each requirement of every RTM this person can see: the Testing stage of the
   * matrix, the RTM list and the export follow it. Before the v48/v49 database updates there is nothing to say.
   */
  app.get(
    '/api/requirements/test-verdicts',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrices } = await visibleMatrices(user)
      let unavailable = ''
      const loaded = await Promise.all([casesOf(user), linesOf(user)]).catch(error => {
        if (!(error instanceof TestCaseError) || error.status !== 503) throw error
        unavailable = error.message
        return null
      })
      if (!loaded) return void res.json({ verdicts: {}, unavailable })
      const [cases, lines] = loaded
      const verdicts: Record<string, MatrixVerdicts> = {}
      for (const matrix of matrices as RtmMatrix[]) {
        const mine = lines.filter(line => line.matrixId === matrix.id)
        if (!mine.length) continue
        const found = matrixVerdicts(
          matrix,
          cases.filter(item => item.matrixId === matrix.id),
          mine,
        )
        if (Object.keys(found).length) verdicts[matrix.id] = found
      }
      res.json({ verdicts })
    }),
  )
}
