// RTM test runs (Phase 2 of "RTM for QA"): a run executes chosen test cases of an RTM against one build, and every
// result is kept. Runs belong to a release of the RTM (a version such as "4.2"); results are one per case per run, with
// a mark per step. Kept in their own tables (tenant_releases, tenant_test_runs, tenant_test_results), not in the
// workspace save. Shared by the browser and the server (it checks every save with cleanRun and cleanResult). Pure: no
// React, no Node.
import type { MatrixVerdicts, RtmMatrix, TestingVerdict } from './rtm'
import { casesForRequirement, pick, TestCaseError, text, type RtmTestCase, type TestCaseStep } from './testCases'

export const RUN_ENVIRONMENTS = ['SIT', 'UAT', 'Production'] as const
export const STEP_MARKS = ['Pass', 'Fail', 'Blocked', 'Skip'] as const
/** A case's result in a run, worked out from its step marks (caseResult). */
export const CASE_RESULTS = ['Not run', 'In progress', 'Passed', 'Failed', 'Blocked', 'Skipped'] as const
export type RunEnvironment = (typeof RUN_ENVIRONMENTS)[number]
export type StepMark = (typeof STEP_MARKS)[number]
export type CaseResult = (typeof CASE_RESULTS)[number]
export const RUN_LIMITS = {
  name: 200,
  release: 80,
  build: 80,
  note: 5000,
  actual: 5000,
  cases: 2000,
  evidence: 20,
} as const

/** What a person fills in for a run; the server adds the rest. `testers` maps a case id to the person running it. */
export type TestRunFields = {
  name: string
  release: string
  build: string
  environment: RunEnvironment
  startDate: string
  endDate: string
  caseIds: string[]
  testers: Record<string, string>
}
export type TestRun = TestRunFields & {
  id: string
  matrixId: string
  /** The release (tenant_releases) named by `release`; empty when the run has no release. */
  releaseId: string
  /** Closed runs take no more results until reopened. */
  status: 'Open' | 'Closed'
  /** The run whose failed and blocked cases this run retests. */
  retestOf: string
  revision: number
  createdAt: string
  createdBy: string
  createdByName: string
  updatedAt: string
  updatedBy: string
  updatedByName: string
}
export type TestRelease = {
  id: string
  matrixId: string
  name: string
  createdAt: string
  createdBy: string
  createdByName: string
}
export type StepResult = { mark: StepMark | ''; actual: string }
/** A file attached to a result, kept in the account's Google Drive. */
export type EvidenceFile = {
  id: string
  fileId: string
  name: string
  mimeType: string
  size: number
  addedAt: string
  addedByName: string
}
export type TestResult = {
  runId: string
  caseId: string
  matrixId: string
  status: CaseResult
  steps: StepResult[]
  note: string
  /** The case as it was run: its steps can change later. */
  snapshot: { code: string; title: string; preconditions: string; testData: string; steps: TestCaseStep[] }
  evidence: EvidenceFile[]
  revision: number
  executedAt: string
  executedBy: string
  executedByName: string
}
/** One result in short: for run progress, the latest result of each case, and a case's history. */
export type ResultLine = { runId: string; caseId: string; status: CaseResult; executedAt: string; by: string }

/** Any failed step fails the case; else any blocked step blocks it; else it passes once every step is marked. */
export function caseResult(steps: readonly Pick<StepResult, 'mark'>[]): CaseResult {
  const marks = steps.map(step => step.mark)
  if (marks.includes('Fail')) return 'Failed'
  if (marks.includes('Blocked')) return 'Blocked'
  if (!marks.some(Boolean)) return 'Not run'
  if (!marks.every(Boolean)) return 'In progress'
  return marks.every(mark => mark === 'Skip') ? 'Skipped' : 'Passed'
}
/** A finished result: one that counts as the case's latest result. */
export const isRecorded = (status: CaseResult) => ['Passed', 'Failed', 'Blocked', 'Skipped'].includes(status)
/** A case can be run when it is not retired and has steps. */
export const runnable = (testCase: Pick<RtmTestCase, 'status' | 'steps'>) =>
  testCase.status !== 'Retired' && testCase.steps.some(step => step.action.trim())

function day(value: unknown, label: string) {
  const raw = text(value, label, 10)
  if (!raw) return ''
  const parsed = new Date(`${raw}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw)
    throw new TestCaseError(`${label} must be a date.`)
  return raw
}

/**
 * A run as it may be saved. `allowed` holds the cases it may include: the RTM's runnable cases, plus (for a run being
 * edited) the cases already in it. `people`, when given, holds the user ids that may be testers.
 */
export function cleanRun(input: unknown, allowed: ReadonlySet<string>, people?: ReadonlySet<string>): TestRunFields {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TestCaseError('Fill in the run.')
  const v = input as Record<string, unknown>
  const name = text(v.name, 'Run name', RUN_LIMITS.name)
  if (!name) throw new TestCaseError('Give the run a name.')
  const startDate = day(v.startDate, 'Start date'),
    endDate = day(v.endDate, 'End date')
  if (startDate && endDate && endDate < startDate) throw new TestCaseError('The end date is before the start date.')
  if (!Array.isArray(v.caseIds) || !v.caseIds.length) throw new TestCaseError('Choose at least one test case to run.')
  const caseIds = [...new Set(v.caseIds.map(id => String(id)))]
  if (caseIds.length > RUN_LIMITS.cases) throw new TestCaseError(`A run can hold at most ${RUN_LIMITS.cases} cases.`)
  if (caseIds.some(id => !allowed.has(id)))
    throw new TestCaseError(
      'Some chosen test cases are retired, have no steps, or are no longer in this RTM. Choose the cases again.',
    )
  const given = v.testers && typeof v.testers === 'object' && !Array.isArray(v.testers) ? v.testers : {}
  const testers: Record<string, string> = {}
  for (const id of caseIds) {
    const person = (given as Record<string, unknown>)[id]
    if (person === undefined || person === null || person === '') continue
    if (typeof person !== 'string' || (people && !people.has(person)))
      throw new TestCaseError('Choose testers from this account’s users.')
    testers[id] = person
  }
  return {
    name,
    release: text(v.release, 'Release', RUN_LIMITS.release),
    build: text(v.build, 'Build', RUN_LIMITS.build),
    environment: pick(v.environment, RUN_ENVIRONMENTS, 'SIT', 'Environment'),
    startDate,
    endDate,
    caseIds,
    testers,
  }
}

/** A result as it may be saved, for a case with these steps: a mark (or none) and an actual result per step. */
export function cleanResult(input: unknown, steps: readonly TestCaseStep[]) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TestCaseError('Record a result.')
  const v = input as Record<string, unknown>
  if (!Array.isArray(v.steps) || v.steps.length !== steps.length)
    throw new TestCaseError('This test case changed since you opened it. Open it again to run its current steps.', 409)
  const marks = v.steps.map((step, index) => {
    const value = step && typeof step === 'object' ? (step as Record<string, unknown>) : {}
    const mark = value.mark === '' || value.mark === undefined ? '' : pick(value.mark, STEP_MARKS, 'Pass', 'Step mark')
    return { mark, actual: text(value.actual, `Step ${index + 1} actual result`, RUN_LIMITS.actual, true) }
  }) as StepResult[]
  return { steps: marks, note: text(v.note, 'Note', RUN_LIMITS.note, true), status: caseResult(marks) }
}

/** The latest finished result of each case, across all runs, by case id. */
export function latestResults(lines: readonly ResultLine[]) {
  const latest = new Map<string, ResultLine>()
  for (const line of lines) {
    if (!isRecorded(line.status)) continue
    const known = latest.get(line.caseId)
    if (!known || line.executedAt > known.executedAt) latest.set(line.caseId, line)
  }
  return latest
}

/**
 * What the latest results say about a requirement, from its active cases (its own and its sub-requirements'): Failed
 * when any failed, else Blocked when any is blocked, Passed when every case passed, else In Progress. None when no case
 * of it has run, so the Testing stage keeps its linked tasks or status as set.
 */
export function requirementVerdict(
  matrix: Pick<RtmMatrix, 'requirements'>,
  requirementId: string,
  cases: readonly RtmTestCase[],
  latest: ReadonlyMap<string, Pick<ResultLine, 'status'>>,
): TestingVerdict | undefined {
  const active = casesForRequirement(matrix, requirementId, cases).filter(item => item.status !== 'Retired')
  const count = { passed: 0, failed: 0, blocked: 0, skipped: 0 }
  for (const item of active) {
    const status = latest.get(item.id)?.status
    if (status === 'Passed') count.passed++
    else if (status === 'Failed') count.failed++
    else if (status === 'Blocked') count.blocked++
    else if (status === 'Skipped') count.skipped++
  }
  const ran = count.passed + count.failed + count.blocked + count.skipped
  if (!ran) return undefined
  return {
    status: count.failed
      ? 'Failed'
      : count.blocked
        ? 'Blocked'
        : count.passed === active.length
          ? 'Passed'
          : 'In Progress',
    ...count,
    notRun: active.length - ran,
    total: active.length,
  }
}
/** Every requirement's verdict for one RTM; requirements with no case run are left out. */
export function matrixVerdicts(
  matrix: Pick<RtmMatrix, 'requirements'>,
  cases: readonly RtmTestCase[],
  lines: readonly ResultLine[],
): MatrixVerdicts {
  const latest = latestResults(lines)
  const out: MatrixVerdicts = {}
  for (const requirement of matrix.requirements) {
    const verdict = requirementVerdict(matrix, requirement.id, cases, latest)
    if (verdict) out[requirement.id] = verdict
  }
  return out
}

export type RunProgress = Record<'passed' | 'failed' | 'blocked' | 'skipped' | 'notRun', number> & { total: number }
/** How far a run is: its cases by result (In progress counts as not run). */
export function runProgress(caseIds: readonly string[], lines: readonly Pick<ResultLine, 'caseId' | 'status'>[]) {
  const status = new Map(lines.map(line => [line.caseId, line.status]))
  const progress: RunProgress = { passed: 0, failed: 0, blocked: 0, skipped: 0, notRun: 0, total: caseIds.length }
  for (const id of caseIds) {
    const value = status.get(id)
    if (value === 'Passed') progress.passed++
    else if (value === 'Failed') progress.failed++
    else if (value === 'Blocked') progress.blocked++
    else if (value === 'Skipped') progress.skipped++
    else progress.notRun++
  }
  return progress
}
/** The cases of a run to retest: those that failed or are blocked in it, in run order. */
export function retestCaseIds(caseIds: readonly string[], lines: readonly Pick<ResultLine, 'caseId' | 'status'>[]) {
  const again = new Set(
    lines.filter(line => line.status === 'Failed' || line.status === 'Blocked').map(line => line.caseId),
  )
  return caseIds.filter(id => again.has(id))
}
/** "4.2 retest", "4.2 retest 2"…: a name for a retest run not yet used in the RTM. */
export function retestName(name: string, used: readonly string[]) {
  const base = `${name.replace(/ retest(?: \d+)?$/i, '')} retest`
  const taken = new Set(used.map(item => item.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base.slice(0, RUN_LIMITS.name)
  for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`.slice(0, RUN_LIMITS.name)
}
