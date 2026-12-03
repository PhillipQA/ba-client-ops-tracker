// RTM defects (Phase 3 of "RTM for QA"): a bug raised from a failed or blocked test case in a run, tied to the case,
// its requirements and the run, and followed until a retest passes. Kept in their own table (tenant_defects), not in
// the workspace save. Shared by the browser and the server (it checks every save with cleanDefect). Pure: no React, no
// Node.
import type { RtmMatrix } from './rtm'
import { pick, TEST_CASE_PRIORITIES, TestCaseError, text, type RtmTestCase, type TestCasePriority } from './testCases'
import { RUN_ENVIRONMENTS, type CaseResult, type RunEnvironment, type TestResult, type TestRun } from './testRuns'

export const DEFECT_SEVERITIES = ['Critical', 'Major', 'Minor', 'Trivial'] as const
export const DEFECT_STATUSES = ['Open', 'In Progress', 'Fixed', 'Retest', 'Closed', 'Reopened', "Won't fix"] as const
export type DefectSeverity = (typeof DEFECT_SEVERITIES)[number]
export type DefectStatus = (typeof DEFECT_STATUSES)[number]
export const DEFECT_LIMITS = {
  title: 300,
  text: 5000,
  build: 80,
  links: 50,
  requirements: 50,
  perMatrix: 5000,
} as const
/** Still to be dealt with: not closed and not set aside. */
export const isOpenDefect = (status: DefectStatus) => status !== 'Closed' && status !== "Won't fix"
/** Waiting for a retest: a passing retest closes it, a failing one reopens it. */
export const awaitsRetest = (status: DefectStatus) => status === 'Fixed' || status === 'Retest'

/** A failed case in a run that the defect was seen in. */
export type DefectLink = { caseId: string; runId: string }
export type DefectFields = {
  title: string
  severity: DefectSeverity
  priority: TestCasePriority
  status: DefectStatus
  stepsToReproduce: string
  expected: string
  actual: string
  environment: RunEnvironment | ''
  build: string
  assigneeId: string
  requirementIds: string[]
  links: DefectLink[]
}
export type DefectEvent = { at: string; byName: string; summary: string }
export type RtmDefect = DefectFields & {
  id: string
  code: string
  matrixId: string
  revision: number
  history: DefectEvent[]
  createdAt: string
  createdBy: string
  createdByName: string
  updatedAt: string
  updatedBy: string
  updatedByName: string
}

/**
 * A defect as it may be saved. `known` holds what its links may point at in the RTM: requirement ids, test case ids
 * and run ids; `people` the user ids it may be assigned to.
 */
export function cleanDefect(
  input: unknown,
  known: { requirements: ReadonlySet<string>; cases: ReadonlySet<string>; runs: ReadonlySet<string> },
  people?: ReadonlySet<string>,
): DefectFields {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TestCaseError('Fill in the defect.')
  const v = input as Record<string, unknown>
  const title = text(v.title, 'Title', DEFECT_LIMITS.title)
  if (!title) throw new TestCaseError('Give the defect a title.')
  const requirementIds = [...new Set((Array.isArray(v.requirementIds) ? v.requirementIds : []).map(String))]
  if (requirementIds.length > DEFECT_LIMITS.requirements)
    throw new TestCaseError(`A defect can be linked to at most ${DEFECT_LIMITS.requirements} requirements.`)
  if (requirementIds.some(id => !known.requirements.has(id)))
    throw new TestCaseError('A linked requirement is no longer in this RTM. Choose the requirements again.')
  const seen = new Set<string>()
  const links: DefectLink[] = []
  for (const item of Array.isArray(v.links) ? v.links : []) {
    const link = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    const caseId = String(link.caseId || ''),
      runId = String(link.runId || '')
    if (!known.cases.has(caseId) || (runId && !known.runs.has(runId)))
      throw new TestCaseError('A linked test case or run was deleted. Remove that link and save again.')
    if (seen.has(`${caseId}|${runId}`)) continue
    seen.add(`${caseId}|${runId}`)
    links.push({ caseId, runId })
  }
  if (links.length > DEFECT_LIMITS.links)
    throw new TestCaseError(`A defect can be linked to at most ${DEFECT_LIMITS.links} test cases.`)
  const assigneeId = typeof v.assigneeId === 'string' ? v.assigneeId : ''
  if (assigneeId && people && !people.has(assigneeId))
    throw new TestCaseError('Assign the defect to one of this account’s users.')
  const environment = v.environment ? pick(v.environment, RUN_ENVIRONMENTS, 'SIT', 'Environment') : ''
  return {
    title,
    severity: pick(v.severity, DEFECT_SEVERITIES, 'Major', 'Severity'),
    priority: pick(v.priority, TEST_CASE_PRIORITIES, 'Medium', 'Priority'),
    status: pick(v.status, DEFECT_STATUSES, 'Open', 'Status'),
    stepsToReproduce: text(v.stepsToReproduce, 'Steps to reproduce', DEFECT_LIMITS.text, true),
    expected: text(v.expected, 'Expected result', DEFECT_LIMITS.text, true),
    actual: text(v.actual, 'Actual result', DEFECT_LIMITS.text, true),
    environment,
    build: text(v.build, 'Build', DEFECT_LIMITS.build),
    assigneeId,
    requirementIds,
    links,
  }
}

/** DEF-001, DEF-002…: one past the highest DEF-number used in the RTM. */
export function nextDefectCode(codes: readonly string[]) {
  const highest = codes.reduce((max, code) => {
    const match = /^DEF-(\d+)$/i.exec(code)
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  return `DEF-${String(highest + 1).padStart(3, '0')}`
}

/** A new defect filled in from a failed (or blocked) case in a run: its steps up to the first step that did not pass. */
export function defectFromResult(
  run: Pick<TestRun, 'id' | 'name' | 'build' | 'environment'>,
  testCase: Pick<RtmTestCase, 'id' | 'code' | 'title' | 'priority' | 'requirementIds' | 'preconditions' | 'steps'>,
  result: Pick<TestResult, 'steps' | 'note'> | undefined,
): DefectFields {
  const marks = result?.steps || []
  const index = Math.max(
    0,
    marks.findIndex(step => step.mark === 'Fail' || step.mark === 'Blocked'),
  )
  const failed = testCase.steps[index]
  const steps = testCase.steps.slice(0, index + 1).map((step, i) => `${i + 1}. ${step.action}`)
  return {
    title: `${testCase.code}: ${failed?.action || testCase.title}`.slice(0, DEFECT_LIMITS.title),
    severity: 'Major',
    priority: testCase.priority,
    status: 'Open',
    stepsToReproduce: [testCase.preconditions && `Preconditions: ${testCase.preconditions}`, ...steps]
      .filter(Boolean)
      .join('\n'),
    expected: failed?.expected || '',
    actual: marks[index]?.actual || result?.note || '',
    environment: run.environment,
    build: run.build,
    assigneeId: '',
    requirementIds: testCase.requirementIds,
    links: [{ caseId: testCase.id, runId: run.id }],
  }
}

/** What changed between two versions of a defect, for its history ("Status: Open → Fixed"). */
export function defectChanges(before: DefectFields, after: DefectFields, names: (id: string) => string = id => id) {
  const out: string[] = []
  const field = (label: string, a: string, b: string) => {
    if (a !== b) out.push(`${label}: ${a || '—'} → ${b || '—'}`)
  }
  field('Status', before.status, after.status)
  field('Severity', before.severity, after.severity)
  field('Priority', before.priority, after.priority)
  if (before.assigneeId !== after.assigneeId)
    out.push(after.assigneeId ? `Assigned to ${names(after.assigneeId)}` : 'Unassigned')
  field('Build', before.build, after.build)
  if (before.title !== after.title) out.push('Title changed')
  if (
    before.stepsToReproduce !== after.stepsToReproduce ||
    before.expected !== after.expected ||
    before.actual !== after.actual
  )
    out.push('Details changed')
  if (JSON.stringify(before.links) !== JSON.stringify(after.links)) out.push('Linked test cases changed')
  if (JSON.stringify(before.requirementIds) !== JSON.stringify(after.requirementIds))
    out.push('Linked requirements changed')
  return out
}

/**
 * The retest loop: after a new result for one of the defect's cases, a defect waiting for a retest closes once every
 * linked case's latest result passed; a failing retest reopens it, even a closed one, so one bug keeps its history.
 * Undefined when nothing changes.
 */
export function defectAfterResult(
  defect: Pick<RtmDefect, 'status' | 'links'>,
  caseId: string,
  status: CaseResult,
  latest: ReadonlyMap<string, Pick<{ status: CaseResult }, 'status'>>,
): { status: DefectStatus; summary: string } | undefined {
  if (!defect.links.some(link => link.caseId === caseId)) return undefined
  if (status === 'Failed' && (awaitsRetest(defect.status) || defect.status === 'Closed'))
    return { status: 'Reopened', summary: 'Reopened: the retest failed' }
  if (status === 'Passed' && awaitsRetest(defect.status)) {
    const cases = [...new Set(defect.links.map(link => link.caseId))]
    if (cases.every(id => (id === caseId ? status : latest.get(id)?.status) === 'Passed'))
      return { status: 'Closed', summary: 'Closed: the retest passed' }
  }
  return undefined
}

/** The open defects of a requirement and its sub-requirements. */
export function defectsForRequirement(
  matrix: Pick<RtmMatrix, 'requirements'>,
  requirementId: string,
  defects: readonly RtmDefect[],
) {
  const ids = new Set([requirementId])
  let grew = true
  while (grew) {
    grew = false
    for (const r of matrix.requirements)
      if (r.parentId && ids.has(r.parentId) && !ids.has(r.id)) {
        ids.add(r.id)
        grew = true
      }
  }
  return defects.filter(defect => isOpenDefect(defect.status) && defect.requirementIds.some(id => ids.has(id)))
}
const SEVERITY_ORDER: Record<DefectSeverity, number> = { Critical: 0, Major: 1, Minor: 2, Trivial: 3 }
/** Open first, then by severity, then newest code first. */
export const byUrgency = (a: RtmDefect, b: RtmDefect) =>
  Number(isOpenDefect(b.status)) - Number(isOpenDefect(a.status)) ||
  SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
  b.code.localeCompare(a.code, undefined, { numeric: true })
