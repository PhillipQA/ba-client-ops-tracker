// QA dashboard (Requirements & Traceability › QA dashboard): one page across every RTM a person can see and, for
// people with Trackers, every QA ticket queue. Pass rates, first-time pass, retests, open defects, the newest release
// of each RTM, and the last 14 days of testing. Worked out from what Phases 1–6 keep; nothing new is stored. Pure: no
// React, no Node.
import type { RtmMatrix } from './rtm'
import { testCaseCoverage, type RtmTestCase } from './testCases'
import { latestResults, requirementVerdict, type ResultLine, type TestRun } from './testRuns'
import { DEFECT_SEVERITIES, isOpenDefect, type DefectSeverity, type RtmDefect } from './defects'
import { DEFAULT_CRITERIA, releaseReadiness, type ReleaseRecord } from './releaseReadiness'
import { cellText, qaColumns, qaCounts, QA_STATUSES, type QaStatus } from '../trackers/qaTickets'
import type { TrackerColumn, TrackerRow } from '../trackers/trackerModel'

/** What counts as a test: a case's result or a ticket's test that passed, failed or was blocked (not skipped). */
export type QaOutcome = 'Passed' | 'Failed' | 'Blocked'
const OUTCOMES: readonly string[] = ['Passed', 'Failed', 'Blocked']
export const isOutcome = (status: unknown): status is QaOutcome => OUTCOMES.includes(String(status))
/** One test, for the activity chart: when, how it went, and what it belongs to (an RTM or a QA ticket queue). */
export type QaEvent = { at: string; outcome: QaOutcome; source: string }

/** Days of testing the dashboard shows. */
export const ACTIVITY_DAYS = 14
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null)

/**
 * First-time pass and retests, from every test of every item (a test case, or a ticket): an item passed first time
 * when its first test passed, and each test after an item's first is a retest.
 */
export function firstTimeAndRetests(tests: readonly { item: string; outcome: string; at: string }[]) {
  const first = new Map<string, { outcome: string; at: string }>()
  let count = 0
  for (const one of tests) {
    if (!isOutcome(one.outcome)) continue
    count++
    const known = first.get(one.item)
    if (!known || one.at < known.at) first.set(one.item, one)
  }
  const tested = first.size
  const firstPass = [...first.values()].filter(one => one.outcome === 'Passed').length
  return { tested, firstPass, firstTimePassRate: percent(firstPass, tested), retests: count - tested }
}

export type RtmQaRow = {
  id: string
  name: string
  clientId: string
  projectId: string
  status: string
  requirements: number
  withCase: number
  requirementsPassed: number
  cases: number
  passed: number
  failed: number
  blocked: number
  notRun: number
  /** Latest result of each active case: passed of those passed, failed or blocked. */
  passRate: number | null
  tested: number
  firstPass: number
  firstTimePassRate: number | null
  retests: number
  openDefects: number
  bySeverity: Record<DefectSeverity, number>
  /** The newest release: whether its exit criteria are met, and its last sign-off. */
  release: { id: string; name: string; ready: boolean; met: number; criteria: number; decision: string } | null
  lastTested: string
}

/** One RTM's line on the dashboard. `lines` are every result of the RTM, `runs` its runs (for the release's). */
export function rtmQaRow(input: {
  matrix: RtmMatrix
  cases: readonly RtmTestCase[]
  lines: readonly ResultLine[]
  runs: readonly Pick<TestRun, 'id' | 'releaseId'>[]
  releases: readonly ReleaseRecord[]
  defects: readonly RtmDefect[]
}): RtmQaRow {
  const { matrix, cases, lines, runs, releases, defects } = input
  const active = cases.filter(item => item.status !== 'Retired')
  const activeIds = new Set(active.map(item => item.id))
  const latest = latestResults(lines)
  const count = { Passed: 0, Failed: 0, Blocked: 0 }
  for (const item of active) {
    const status = latest.get(item.id)?.status
    if (status === 'Passed' || status === 'Failed' || status === 'Blocked') count[status]++
  }
  const run = active.filter(item => latest.has(item.id)).length
  const parents = new Set(matrix.requirements.map(r => r.parentId).filter(Boolean))
  const leaves = matrix.requirements.filter(r => !parents.has(r.id))
  const history = firstTimeAndRetests(
    lines
      .filter(line => activeIds.has(line.caseId))
      .map(line => ({ item: line.caseId, outcome: line.status, at: line.executedAt })),
  )
  const open = defects.filter(defect => isOpenDefect(defect.status))
  const newest = releases.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0]
  let release: RtmQaRow['release'] = null
  if (newest) {
    const own = new Set(runs.filter(item => item.releaseId === newest.id).map(item => item.id))
    const readiness = releaseReadiness(
      { matrix, cases, lines: lines.filter(line => own.has(line.runId)), defects },
      newest.criteria || DEFAULT_CRITERIA,
    )
    release = {
      id: newest.id,
      name: newest.name,
      ready: readiness.ready,
      met: readiness.checks.filter(check => check.met).length,
      criteria: readiness.checks.length,
      decision: newest.signoffs?.[0]?.decision || '',
    }
  }
  return {
    id: matrix.id,
    name: matrix.name,
    clientId: matrix.clientId || '',
    projectId: matrix.projectId || '',
    status: matrix.status,
    requirements: leaves.length,
    withCase: testCaseCoverage(matrix, active).covered,
    requirementsPassed: leaves.filter(r => requirementVerdict(matrix, r.id, active, latest)?.status === 'Passed')
      .length,
    cases: active.length,
    passed: count.Passed,
    failed: count.Failed,
    blocked: count.Blocked,
    notRun: active.length - run,
    passRate: percent(count.Passed, count.Passed + count.Failed + count.Blocked),
    ...history,
    openDefects: open.length,
    bySeverity: Object.fromEntries(
      DEFECT_SEVERITIES.map(severity => [severity, open.filter(defect => defect.severity === severity).length]),
    ) as Record<DefectSeverity, number>,
    release,
    lastTested: lines.reduce((last, line) => (line.executedAt > last ? line.executedAt : last), ''),
  }
}

export type QueueQaRow = {
  id: string
  name: string
  clientIds: string[]
  projectIds: string[]
  tickets: number
  byStatus: Record<QaStatus, number>
  /** Ready for QA and To retest: waiting for a tester. */
  waiting: number
  /** Days the longest-waiting ticket has been ready, from its Ready since date; null when none says. */
  oldestWaitingDays: number | null
  tested: number
  firstPass: number
  firstTimePassRate: number | null
  retests: number
  testedThisWeek: number
  lastTested: string
}

const DAY = 86_400_000
/** A QA ticket queue's line on the dashboard, from its rows and every test of them. */
export function queueQaRow(input: {
  tracker: { id: string; name: string; clientIds?: string[]; projectIds?: string[] }
  columns: readonly TrackerColumn[]
  rows: readonly TrackerRow[]
  tests: readonly { rowId: string; outcome: string; at: string }[]
  now: Date
}): QueueQaRow {
  const { tracker, columns, rows, tests, now } = input
  const byStatus = qaCounts(columns, rows)
  const qa = qaColumns(columns)
  const ids = new Set(rows.map(row => row.id))
  const mine = tests.filter(test => ids.has(test.rowId))
  const history = firstTimeAndRetests(mine.map(test => ({ item: test.rowId, outcome: test.outcome, at: test.at })))
  const ready = rows
    .filter(row => ['Ready for QA', 'To retest'].includes(cellText(qa.status, row.cells) || 'Ready for QA'))
    .map(row => Date.parse(cellText(qa.readySince, row.cells)))
    .filter(time => Number.isFinite(time))
  const weekAgo = now.getTime() - 7 * DAY
  return {
    id: tracker.id,
    name: tracker.name,
    clientIds: tracker.clientIds || [],
    projectIds: tracker.projectIds || [],
    tickets: rows.length,
    byStatus,
    waiting: byStatus['Ready for QA'] + byStatus['To retest'],
    oldestWaitingDays: ready.length ? Math.max(0, Math.floor((now.getTime() - Math.min(...ready)) / DAY)) : null,
    ...history,
    testedThisWeek: mine.filter(test => isOutcome(test.outcome) && Date.parse(test.at) >= weekAgo).length,
    lastTested: mine.reduce((last, test) => (test.at > last ? test.at : last), ''),
  }
}

/** The headline numbers across the RTMs and queues shown. */
export function qaTotals(rtms: readonly RtmQaRow[], queues: readonly QueueQaRow[]) {
  const sum = <T>(items: readonly T[], pick: (item: T) => number) =>
    items.reduce((total, item) => total + pick(item), 0)
  const passed = sum(rtms, r => r.passed),
    executed = sum(rtms, r => r.passed + r.failed + r.blocked)
  const tested = sum(rtms, r => r.tested) + sum(queues, q => q.tested)
  const firstPass = sum(rtms, r => r.firstPass) + sum(queues, q => q.firstPass)
  const withRelease = rtms.filter(r => r.release)
  return {
    passRate: percent(passed, executed),
    passed,
    executed,
    firstTimePassRate: percent(firstPass, tested),
    firstPass,
    tested,
    retests: sum(rtms, r => r.retests) + sum(queues, q => q.retests),
    openDefects: sum(rtms, r => r.openDefects),
    critical: sum(rtms, r => r.bySeverity.Critical),
    major: sum(rtms, r => r.bySeverity.Major),
    releasesReady: withRelease.filter(r => r.release!.ready).length,
    releases: withRelease.length,
    waiting: sum(queues, q => q.waiting),
    tickets: sum(queues, q => q.tickets),
  }
}

/** Worst first: failed cases, then blocked, then open Critical defects, then the rest by name. */
export const byConcern = (a: RtmQaRow, b: RtmQaRow) =>
  b.failed - a.failed ||
  b.blocked - a.blocked ||
  b.bySeverity.Critical - a.bySeverity.Critical ||
  a.name.localeCompare(b.name)

const pad = (n: number) => String(n).padStart(2, '0')
/** A date's day in the browser's time zone, as YYYY-MM-DD. */
export const localDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export type ActivityDay = { day: string; label: string } & Record<'passed' | 'failed' | 'blocked', number>
/** Tests per day for the last `days` days up to today (in the browser's time zone), oldest first. */
export function activityByDay(events: readonly Pick<QaEvent, 'at' | 'outcome'>[], today: Date, days = ACTIVITY_DAYS) {
  const out: ActivityDay[] = []
  for (let back = days - 1; back >= 0; back--) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back)
    out.push({
      day: localDay(date),
      label: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      passed: 0,
      failed: 0,
      blocked: 0,
    })
  }
  const index = new Map(out.map((day, position) => [day.day, position]))
  for (const event of events) {
    const time = new Date(event.at)
    if (!isOutcome(event.outcome) || Number.isNaN(time.getTime())) continue
    const position = index.get(localDay(time))
    if (position === undefined) continue
    const key = event.outcome === 'Passed' ? 'passed' : event.outcome === 'Failed' ? 'failed' : 'blocked'
    out[position][key]++
  }
  return out
}

/** The QA statuses as the dashboard lists them (re-exported for the page). */
export { QA_STATUSES }
