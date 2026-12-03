// Release readiness (Phase 4 of "RTM for QA"): one page per release of an RTM that answers "can we ship?" from what
// Phases 1–3 collected: test cases, the latest results in the release's runs, and open defects. Exit criteria are set
// per release and checked automatically; a Go or No-go sign-off is recorded with who gave it and what the page showed.
// Kept in the release's own record (tenant_releases.data), so no database update. Pure: no React, no Node.
import type { RtmMatrix } from './rtm'
import { TestCaseError, testCaseCoverage, text, type RtmTestCase } from './testCases'
import { latestResults, requirementVerdict, type ResultLine, type TestRelease } from './testRuns'
import { DEFECT_SEVERITIES, isOpenDefect, type DefectSeverity, type RtmDefect } from './defects'

export const CRITERION_IDS = [
  'critical-defects',
  'major-defects',
  'pass-rate',
  'critical-cases-run',
  'requirements-passed',
] as const
export type CriterionId = (typeof CRITERION_IDS)[number]
/** An exit criterion of a release: switched on or off, with a number where it takes one. */
export type ExitCriterion = { id: CriterionId; on: boolean; value: number }
export const DEFAULT_CRITERIA: ExitCriterion[] = [
  { id: 'critical-defects', on: true, value: 0 },
  { id: 'major-defects', on: false, value: 0 },
  { id: 'pass-rate', on: true, value: 95 },
  { id: 'critical-cases-run', on: true, value: 0 },
  { id: 'requirements-passed', on: false, value: 0 },
]
/** Which criteria take a number, and its bounds. */
const BOUNDS: Partial<Record<CriterionId, [number, number]>> = {
  'critical-defects': [0, 999],
  'major-defects': [0, 999],
  'pass-rate': [0, 100],
}
export const criterionLabel = (criterion: ExitCriterion) =>
  ({
    'critical-defects': `At most ${criterion.value} open Critical defect${criterion.value === 1 ? '' : 's'}`,
    'major-defects': `At most ${criterion.value} open Major defect${criterion.value === 1 ? '' : 's'}`,
    'pass-rate': `Pass rate at least ${criterion.value}%`,
    'critical-cases-run': 'Every Critical-priority test case run',
    'requirements-passed': 'No requirement at risk',
  })[criterion.id]
const NAMES: Record<CriterionId, string> = {
  'critical-defects': 'Open Critical defects',
  'major-defects': 'Open Major defects',
  'pass-rate': 'Pass rate',
  'critical-cases-run': 'Critical-priority cases run',
  'requirements-passed': 'Requirements at risk',
}
export const takesValue = (id: CriterionId) => Boolean(BOUNDS[id])

export type Signoff = {
  id: string
  decision: 'Go' | 'No-go'
  note: string
  at: string
  byId: string
  byName: string
  /** What the page said when it was given. */
  ready: boolean
  summary: string
}
/** A release with its readiness settings. */
export type ReleaseRecord = TestRelease & { criteria?: ExitCriterion[]; signoffs?: Signoff[]; revision?: number }

/** The full list of criteria, in their fixed order, as they may be saved. */
export function cleanCriteria(input: unknown): ExitCriterion[] {
  const given = Array.isArray(input) ? input : []
  return DEFAULT_CRITERIA.map(fallback => {
    const found = given.find(item => item && typeof item === 'object' && item.id === fallback.id) as
      | Record<string, unknown>
      | undefined
    if (!found) return { ...fallback, on: false }
    const bounds = BOUNDS[fallback.id]
    let value = 0
    if (bounds) {
      value = Number(found.value)
      if (!Number.isInteger(value) || value < bounds[0] || value > bounds[1])
        throw new TestCaseError(`${NAMES[fallback.id]}: use a whole number from ${bounds[0]} to ${bounds[1]}.`)
    }
    return { id: fallback.id, on: found.on === true, value }
  })
}
export function cleanSignoff(input: unknown) {
  const v = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  if (v.decision !== 'Go' && v.decision !== 'No-go') throw new TestCaseError('Choose Go or No-go.')
  const note = text(v.note, 'Note', 2000, true)
  if (v.decision === 'No-go' && !note) throw new TestCaseError('Say why it is a No-go.')
  return { decision: v.decision, note } as { decision: Signoff['decision']; note: string }
}

export type Readiness = ReturnType<typeof releaseReadiness>
/**
 * How the release stands: requirement coverage, the latest result of each active case in the release's runs, open
 * defects, requirements at risk, and each exit criterion checked. `lines` are the results of the release's runs only.
 */
export function releaseReadiness(
  input: {
    matrix: Pick<RtmMatrix, 'requirements'>
    cases: readonly RtmTestCase[]
    lines: readonly ResultLine[]
    defects: readonly RtmDefect[]
  },
  criteria: readonly ExitCriterion[] = DEFAULT_CRITERIA,
) {
  const { matrix, cases, lines, defects } = input
  const active = cases.filter(item => item.status !== 'Retired')
  const latest = latestResults(lines)
  const byStatus = { Passed: [] as string[], Failed: [] as string[], Blocked: [] as string[], Skipped: [] as string[] }
  const notRun: string[] = []
  for (const item of active) {
    const status = latest.get(item.id)?.status
    if (status === 'Passed' || status === 'Failed' || status === 'Blocked' || status === 'Skipped')
      byStatus[status].push(item.id)
    else notRun.push(item.id)
  }
  const executed = byStatus.Passed.length + byStatus.Failed.length + byStatus.Blocked.length
  const passRate = executed ? Math.round((byStatus.Passed.length / executed) * 1000) / 10 : null

  const parents = new Set(matrix.requirements.map(r => r.parentId).filter(Boolean))
  const leaves = matrix.requirements.filter(r => !parents.has(r.id))
  const covered = testCaseCoverage(matrix, active)
  const atRisk: { id: string; code: string; title: string; reason: string; rank: number }[] = []
  let ran = 0,
    passed = 0
  for (const r of leaves) {
    const verdict = requirementVerdict(matrix, r.id, active, latest)
    if (verdict) ran++
    if (verdict?.status === 'Passed') {
      passed++
      continue
    }
    // Worst first: failed, blocked, partly passed, not run, no test case.
    const [rank, reason] = covered.uncovered.some(u => u.id === r.id)
      ? [4, 'No test case']
      : !verdict
        ? [3, 'Not run in this release']
        : verdict.status === 'Failed'
          ? [0, `Failed (${verdict.failed} of ${verdict.total} cases)`]
          : verdict.status === 'Blocked'
            ? [1, `Blocked (${verdict.blocked} of ${verdict.total} cases)`]
            : [2, `${verdict.passed} of ${verdict.total} cases passed`]
    atRisk.push({ id: r.id, code: r.code, title: r.title, reason: String(reason), rank: Number(rank) })
  }
  atRisk.sort((a, b) => a.rank - b.rank)

  const open = defects.filter(defect => isOpenDefect(defect.status))
  const openBySeverity = Object.fromEntries(
    DEFECT_SEVERITIES.map(severity => [severity, open.filter(defect => defect.severity === severity).length]),
  ) as Record<DefectSeverity, number>
  const serious = open.filter(defect => defect.severity === 'Critical' || defect.severity === 'Major')

  const criticalCases = active.filter(item => item.priority === 'Critical')
  const criticalNotRun = criticalCases.filter(item => notRun.includes(item.id))
  const checks = criteria
    .filter(criterion => criterion.on)
    .map(criterion => {
      const label = criterionLabel(criterion)
      switch (criterion.id) {
        case 'critical-defects':
          return {
            id: criterion.id,
            label,
            met: openBySeverity.Critical <= criterion.value,
            detail: `${openBySeverity.Critical} open`,
          }
        case 'major-defects':
          return {
            id: criterion.id,
            label,
            met: openBySeverity.Major <= criterion.value,
            detail: `${openBySeverity.Major} open`,
          }
        case 'pass-rate':
          return {
            id: criterion.id,
            label,
            met: passRate !== null && passRate >= criterion.value,
            detail: passRate === null ? 'Nothing run yet' : `${passRate}%`,
          }
        case 'critical-cases-run':
          return {
            id: criterion.id,
            label,
            met: !criticalNotRun.length,
            detail: criticalCases.length
              ? `${criticalCases.length - criticalNotRun.length} of ${criticalCases.length} run`
              : 'No Critical-priority cases',
          }
        default:
          return { id: criterion.id, label, met: !atRisk.length, detail: `${atRisk.length} at risk` }
      }
    })
  return {
    coverage: { requirements: leaves.length, withCase: covered.covered, run: ran, passed },
    results: {
      total: active.length,
      passed: byStatus.Passed,
      failed: byStatus.Failed,
      blocked: byStatus.Blocked,
      skipped: byStatus.Skipped,
      notRun,
      passRate,
    },
    defects: { open: open.length, bySeverity: openBySeverity, serious },
    atRisk,
    checks,
    ready: checks.every(check => check.met),
  }
}

/** One line for a sign-off record: what the page said ("4 of 5 criteria met · pass rate 96% · 1 open Critical"). */
export function readinessSummary(readiness: Readiness) {
  const met = readiness.checks.filter(check => check.met).length
  return [
    readiness.checks.length ? `${met} of ${readiness.checks.length} exit criteria met` : 'No exit criteria set',
    readiness.results.passRate === null ? 'nothing run' : `pass rate ${readiness.results.passRate}%`,
    `${readiness.defects.open} open defect${readiness.defects.open === 1 ? '' : 's'}`,
    `${readiness.atRisk.length} requirement${readiness.atRisk.length === 1 ? '' : 's'} at risk`,
  ].join(' · ')
}
