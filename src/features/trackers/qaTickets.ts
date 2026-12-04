// QA tracker for backlog tickets (RTM for QA, phase 6): a tracker made from the "QA ticket queue" template holds one
// row per ticket (a bug fix or small change from the team's queue), each row a task, so time logs and Seeds work as for
// any task. Its Test view runs a ticket through a short checklist; every test is kept in the row's history (as a
// "qa_test" change), and the row's QA status, build, retest count and last-tested date follow the outcome. Pure: shared
// by the browser and the server.
import { TrackerError, type Cell, type TrackerColumn, type TrackerRow } from './trackerModel'

export const QA_TEMPLATE_ID = 'qa-queue'
/** The QA statuses, in the order the Test view's queue lists them. */
export const QA_STATUSES = ['To retest', 'Ready for QA', 'Testing', 'Blocked', 'Failed', 'Passed'] as const
export type QaStatus = (typeof QA_STATUSES)[number]
export const QA_OUTCOMES = ['Passed', 'Failed', 'Blocked'] as const
export type QaOutcome = (typeof QA_OUTCOMES)[number]
export const CHECK_MARKS = ['Pass', 'Fail', 'Blocked'] as const
export type CheckMark = (typeof CHECK_MARKS)[number]
export const QA_ENVIRONMENTS = ['SIT', 'UAT', 'Staging', 'Production'] as const
export const QA_LIMITS = { checks: 30, check: 500, actual: 2000, build: 80, comment: 4000, perRow: 200 } as const

/** The QA template's columns, by their names (case is ignored); a column renamed away is simply not used. */
export const QA_COLUMN_NAMES = {
  ticket: 'Ticket',
  title: 'Title',
  type: 'Type',
  status: 'QA status',
  retests: 'Retests',
  build: 'Build',
  environment: 'Environment',
  developer: 'Developer',
  tester: 'Tester',
  readySince: 'Ready since',
  lastTested: 'Last tested',
  link: 'Ticket link',
  description: 'Description',
} as const
export type QaColumnKey = keyof typeof QA_COLUMN_NAMES
export function qaColumns(columns: readonly TrackerColumn[]) {
  const found = {} as Partial<Record<QaColumnKey, TrackerColumn>>
  for (const [key, name] of Object.entries(QA_COLUMN_NAMES) as [QaColumnKey, string][]) {
    const column = columns.find(item => item.name.trim().toLowerCase() === name.toLowerCase())
    if (column) found[key] = column
  }
  return found
}
/** A Choice cell's label (cells hold the option id), or the text of any other cell. */
export function cellText(column: TrackerColumn | undefined, cells: Record<string, Cell>) {
  if (!column) return ''
  const value = cells[column.id]
  if (value === null || value === undefined) return ''
  if (column.type === 'select') return column.options?.find(option => option.id === value)?.label || ''
  return Array.isArray(value) ? value.join(', ') : String(value)
}
/** The option id of a Choice column's label: what a cell is set to. */
export const optionId = (column: TrackerColumn | undefined, label: string) =>
  column?.options?.find(option => option.label.toLowerCase() === label.toLowerCase())?.id ?? null

export type QaCheck = { check: string; expected: string; mark: CheckMark | ''; actual: string }
export type QaTest = {
  id: string
  rowId: string
  outcome: QaOutcome
  build: string
  environment: string
  checks: QaCheck[]
  /** What was sent to (or meant for) the ticket: a comment the tester can copy. */
  comment: string
  /** 0 for the first test of the ticket, then 1, 2… */
  retest: number
  at: string
  byId: string
  byName: string
}

/** Checklists to start from, by ticket type. They are only a start: checks can be added, changed or removed. */
export const QA_CHECKLISTS: {
  id: string
  name: string
  types: string[]
  checks: { check: string; expected: string }[]
}[] = [
  {
    id: 'bug',
    name: 'Bug fix',
    types: ['bug'],
    checks: [
      {
        check: 'Repeat the reported steps on the build before the fix',
        expected: 'The bug happens, so it is confirmed',
      },
      { check: 'Repeat the reported steps on the fixed build', expected: 'The bug no longer happens' },
      { check: 'Try close variations: other data, users, screens', expected: 'They work too' },
      { check: 'Check the features around the fix', expected: 'They work as before' },
    ],
  },
  {
    id: 'change',
    name: 'Change',
    types: ['change', 'enhancement', 'feature'],
    checks: [
      { check: 'Do what the ticket describes', expected: 'The new behaviour works as described' },
      { check: 'Check what should stay the same', expected: 'Unchanged' },
      { check: 'Check messages, empty states and wrong input', expected: 'Clear messages; nothing breaks' },
      { check: 'Check on the browsers and screen sizes in use', expected: 'Looks and works the same' },
    ],
  },
  {
    id: 'smoke',
    name: 'Smoke test',
    types: [],
    checks: [
      { check: 'Open the app and sign in', expected: 'Signed in, home page loads' },
      { check: 'Run the main flow end to end', expected: 'Completes without errors' },
      { check: 'Watch for errors on screen', expected: 'None' },
    ],
  },
]
export const checklistFor = (type: string) =>
  QA_CHECKLISTS.find(list => list.types.includes(type.trim().toLowerCase())) || QA_CHECKLISTS[0]

/** Any failed check fails the ticket; else any blocked check blocks it; it passes once every check passed. */
export function outcomeOf(checks: readonly Pick<QaCheck, 'mark'>[]): QaOutcome | null {
  const marks = checks.map(check => check.mark)
  if (marks.includes('Fail')) return 'Failed'
  if (marks.includes('Blocked')) return 'Blocked'
  return marks.length && marks.every(mark => mark === 'Pass') ? 'Passed' : null
}

const clean = (value: unknown, label: string, max: number, multiline = false) => {
  if (value !== undefined && value !== null && typeof value !== 'string')
    throw new TrackerError(`${label} must be text.`)
  const raw = String(value ?? '').replace(/\r\n?/g, '\n')
  const out = multiline
    ? raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
    : raw
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
  if (out.length > max) throw new TrackerError(`${label} can be at most ${max} characters.`)
  return out
}
/** A test as it may be saved: whole checks, and an outcome that matches them. */
export function cleanQaTest(input: unknown) {
  const v = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  if (!Array.isArray(v.checks) || !v.checks.length) throw new TrackerError('Add at least one check.')
  if (v.checks.length > QA_LIMITS.checks) throw new TrackerError(`A test can have at most ${QA_LIMITS.checks} checks.`)
  const checks: QaCheck[] = v.checks.map((raw, index) => {
    const c = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const check = clean(c.check, `Check ${index + 1}`, QA_LIMITS.check)
    if (!check) throw new TrackerError(`Check ${index + 1} has no text.`)
    const mark = c.mark === '' || c.mark === undefined ? '' : String(c.mark)
    if (mark && !CHECK_MARKS.includes(mark as CheckMark))
      throw new TrackerError(`Check ${index + 1}: mark it Pass, Fail or Blocked.`)
    return {
      check,
      expected: clean(c.expected, `Check ${index + 1} expected result`, QA_LIMITS.check),
      mark: mark as QaCheck['mark'],
      actual: clean(c.actual, `Check ${index + 1} actual result`, QA_LIMITS.actual, true),
    }
  })
  const outcome = outcomeOf(checks)
  if (!outcome) throw new TrackerError('Mark every check, or fail or block one, before finishing.')
  return {
    outcome,
    checks,
    build: clean(v.build, 'Build', QA_LIMITS.build),
    environment: clean(v.environment, 'Environment', 40),
    comment: clean(v.comment, 'Comment', QA_LIMITS.comment, true),
  }
}

/** A comment for the ticket from the checks, ready to paste (no AI): what passed, or what failed and how. */
export function draftComment(test: {
  outcome: QaOutcome | null
  build: string
  environment: string
  retest: number
  checks: readonly QaCheck[]
}) {
  const where = [test.build && `build ${test.build}`, test.environment && `(${test.environment})`]
    .filter(Boolean)
    .join(' ')
  const what = `${test.retest ? `Retest ${test.retest}` : 'Tested'}${where ? ` on ${where}` : ''}`
  const line = (check: QaCheck) =>
    `- ${check.check}: ${check.actual || (check.mark === 'Pass' ? 'OK' : check.mark || 'not done')}${
      check.mark === 'Fail' && check.expected ? ` (expected: ${check.expected})` : ''
    }`
  if (test.outcome === 'Failed')
    return [`${what}: failed.`, ...test.checks.filter(c => c.mark === 'Fail').map(line), 'Reopening for a fix.'].join(
      '\n',
    )
  if (test.outcome === 'Blocked')
    return [
      `${what}: blocked.`,
      ...test.checks.filter(c => c.mark === 'Blocked').map(line),
      'Will test again once it is cleared.',
    ].join('\n')
  if (test.outcome === 'Passed')
    return [`${what}: passed.`, ...test.checks.map(check => `- ${check.check}: OK`)].join('\n')
  return ''
}

/** The row's cells after a test: QA status, build, environment, retests and the date it was tested. */
export function cellsAfterTest(
  columns: readonly TrackerColumn[],
  test: Pick<QaTest, 'outcome' | 'build' | 'environment' | 'retest'>,
  today: string,
) {
  const qa = qaColumns(columns)
  const cells: Record<string, Cell> = {}
  const status = optionId(qa.status, test.outcome)
  if (qa.status && status) cells[qa.status.id] = status
  if (qa.build && test.build) cells[qa.build.id] = test.build
  if (qa.environment && test.environment) {
    const env = qa.environment.type === 'select' ? optionId(qa.environment, test.environment) : test.environment
    if (env) cells[qa.environment.id] = env
  }
  if (qa.retests) cells[qa.retests.id] = test.retest
  if (qa.lastTested) cells[qa.lastTested.id] = today
  return cells
}

/** The Test view's queue: the rows by QA status, in queue order; rows without a known status go first, as Ready. */
export function qaQueue(columns: readonly TrackerColumn[], rows: readonly TrackerRow[]) {
  const qa = qaColumns(columns)
  const groups = QA_STATUSES.map(status => ({ status, rows: [] as TrackerRow[] }))
  for (const row of rows) {
    const status = (cellText(qa.status, row.cells) || 'Ready for QA') as QaStatus
    ;(groups.find(group => group.status === status) || groups[1]).rows.push(row)
  }
  return groups
}
/** Counts for the top of the Test view. */
export function qaCounts(columns: readonly TrackerColumn[], rows: readonly TrackerRow[]) {
  return Object.fromEntries(qaQueue(columns, rows).map(group => [group.status, group.rows.length])) as Record<
    QaStatus,
    number
  >
}
