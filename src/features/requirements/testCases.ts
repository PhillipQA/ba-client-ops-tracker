// RTM test cases (Phase 1 of "RTM for QA"): test cases written or imported under an RTM, each linked to one or more of
// its requirements, with numbered steps and an expected result per step. They are kept in their own table
// (tenant_test_cases), not in the workspace save. Shared by the browser (form, import, coverage) and the server (it
// validates every save with cleanTestCase). Pure: no React, no Node.
import type { Requirement, RtmMatrix } from './rtm'

export const TEST_CASE_TYPES = ['Functional', 'Regression', 'Smoke', 'UAT', 'Negative'] as const
export const TEST_CASE_PRIORITIES = ['Critical', 'High', 'Medium', 'Low'] as const
export const TEST_CASE_STATUSES = ['Draft', 'Ready', 'Retired'] as const
export type TestCaseType = (typeof TEST_CASE_TYPES)[number]
export type TestCasePriority = (typeof TEST_CASE_PRIORITIES)[number]
export type TestCaseStatus = (typeof TEST_CASE_STATUSES)[number]
export const TEST_CASE_LIMITS = {
  code: 40,
  title: 300,
  text: 5000,
  step: 2000,
  steps: 50,
  requirements: 50,
  links: 10,
  link: 500,
  perMatrix: 2000,
  import: 500,
} as const

export type TestCaseStep = { action: string; expected: string }
/** What a person writes; the server adds the ID, the record fields and, when it is left blank, the code. */
export type TestCaseFields = {
  code: string
  title: string
  requirementIds: string[]
  type: TestCaseType
  priority: TestCasePriority
  status: TestCaseStatus
  preconditions: string
  testData: string
  steps: TestCaseStep[]
  ownerId: string
  /** Where the case came from: merge requests, issues or commits (https links). Cases saved before have none. */
  sourceLinks?: string[]
}
export type RtmTestCase = TestCaseFields & {
  id: string
  matrixId: string
  revision: number
  createdAt: string
  createdBy: string
  createdByName: string
  updatedAt: string
  updatedBy: string
  updatedByName: string
}

export class TestCaseError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message)
  }
}

const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
export function text(value: unknown, label: string, max: number, multiline = false) {
  if (value !== undefined && value !== null && typeof value !== 'string')
    throw new TestCaseError(`${label} must be text.`)
  const raw = String(value ?? '').replace(/\r\n?/g, '\n')
  const out = multiline
    ? raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+$/, '')
    : raw
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
  if (out.length > max) throw new TestCaseError(`${label} can be at most ${max} characters.`)
  return out
}
export const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T, label: string): T => {
  if (value === undefined || value === null || value === '') return fallback
  const found = allowed.find(option => option.toLowerCase() === String(value).trim().toLowerCase())
  if (!found) throw new TestCaseError(`${label} must be one of: ${allowed.join(', ')}.`)
  return found
}

/**
 * The fields of a test case, checked: a title, known type, priority and status, requirements of this RTM, and steps
 * with an action or an expected result. A case marked Ready needs at least one step. The code may be blank (the
 * server gives the next TC-number).
 */
export function cleanTestCase(input: any, matrix: Pick<RtmMatrix, 'requirements'>): TestCaseFields {
  if (!input || typeof input !== 'object') throw new TestCaseError('Test case details are missing.')
  const code = text(input.code, 'Test case ID', TEST_CASE_LIMITS.code)
  if (code && !CODE.test(code))
    throw new TestCaseError('Use letters, numbers, dots, dashes or underscores in the test case ID, like TC-001.')
  const title = text(input.title, 'The title', TEST_CASE_LIMITS.title)
  if (!title) throw new TestCaseError('Give the test case a title.')
  const known = new Set(matrix.requirements.map(r => r.id))
  if (input.requirementIds !== undefined && !Array.isArray(input.requirementIds))
    throw new TestCaseError('Requirements must be a list.')
  const requirementIds = [...new Set((input.requirementIds || []).map((id: unknown) => String(id)))] as string[]
  if (requirementIds.length > TEST_CASE_LIMITS.requirements)
    throw new TestCaseError(`Link at most ${TEST_CASE_LIMITS.requirements} requirements to one test case.`)
  if (requirementIds.some(id => !known.has(id)))
    throw new TestCaseError('A linked requirement is not in this RTM. Reopen the RTM and pick it again.')
  if (input.steps !== undefined && !Array.isArray(input.steps)) throw new TestCaseError('Steps must be a list.')
  const steps = ((input.steps || []) as any[])
    .map((step, index) => ({
      action: text(step?.action, `Step ${index + 1} action`, TEST_CASE_LIMITS.step, true),
      expected: text(step?.expected, `Step ${index + 1} expected result`, TEST_CASE_LIMITS.step, true),
    }))
    .filter(step => step.action || step.expected)
  if (steps.length > TEST_CASE_LIMITS.steps) throw new TestCaseError(`A test case can have at most 50 steps.`)
  const status = pick(input.status, TEST_CASE_STATUSES, 'Draft', 'Status')
  if (status === 'Ready' && !steps.some(step => step.action && step.expected))
    throw new TestCaseError('A Ready test case needs at least one step with an action and an expected result.')
  return {
    code,
    title,
    requirementIds,
    type: pick(input.type, TEST_CASE_TYPES, 'Functional', 'Type'),
    priority: pick(input.priority, TEST_CASE_PRIORITIES, 'Medium', 'Priority'),
    status,
    preconditions: text(input.preconditions, 'Preconditions', TEST_CASE_LIMITS.text, true),
    testData: text(input.testData, 'Test data', TEST_CASE_LIMITS.text, true),
    steps,
    ownerId: text(input.ownerId, 'Owner', 100),
    sourceLinks: cleanSourceLinks(input.sourceLinks),
  }
}

/** Source links: https addresses (a merge request, issue or commit), each once, at most 10. Blank lines are dropped. */
export function cleanSourceLinks(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new TestCaseError('Source links must be a list.')
  const out: string[] = []
  for (const item of value) {
    const link = text(item, 'A source link', TEST_CASE_LIMITS.link)
    if (!link) continue
    let url: URL
    try {
      url = new URL(link)
    } catch {
      throw new TestCaseError(`“${link.slice(0, 80)}” is not a web address. Paste the full https:// link.`)
    }
    if (url.protocol !== 'https:')
      throw new TestCaseError('Source links must start with https://, like a GitLab merge request link.')
    if (!out.includes(url.href)) out.push(url.href)
  }
  if (out.length > TEST_CASE_LIMITS.links)
    throw new TestCaseError(`A test case can have at most ${TEST_CASE_LIMITS.links} source links.`)
  return out
}

/** A short name for a source link: “!142” for a GitLab merge request, “#57” for an issue, else the host and path. */
export function sourceLinkLabel(link: string) {
  try {
    const url = new URL(link)
    const path = url.pathname.replace(/\/+$/, '')
    const gitlab = /\/-\/(merge_requests|issues|commit)\/([^/]+)/.exec(path)
    const github = /\/(pull|issues|commit)\/([^/]+)$/.exec(path)
    const repo = path.split('/-/')[0].split('/').filter(Boolean).slice(-1)[0] || url.host
    if (gitlab) {
      const [, kind, id] = gitlab
      if (kind === 'commit') return `${repo} @${id.slice(0, 8)}`
      return `${repo} ${kind === 'merge_requests' ? '!' : '#'}${id.slice(0, 20)}`
    }
    if (github) {
      const [, kind, id] = github
      const name = path.split('/').filter(Boolean)[1] || url.host
      return `${name} ${kind === 'commit' ? '@' : '#'}${id.slice(0, kind === 'commit' ? 8 : 20)}`
    }
    return `${url.host}${path}`.slice(0, 80)
  } catch {
    return link.slice(0, 80)
  }
}

/** The next free TC-number after the highest one used in this RTM: TC-001, TC-002… */
export function nextTestCaseCode(codes: Iterable<string>) {
  let highest = 0
  for (const code of codes) {
    const match = /^TC-(\d{1,6})$/i.exec(code.trim())
    if (match) highest = Math.max(highest, Number(match[1]))
  }
  return `TC-${String(highest + 1).padStart(3, '0')}`
}

/** Sort codes the way people read them: TC-2 before TC-10. */
export const byCode = (a: { code: string }, b: { code: string }) =>
  a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' })

/**
 * Coverage by test cases. A requirement with sub-requirements is covered through them, so only requirements without
 * children are checked. Retired cases don't count.
 */
export function testCaseCoverage(matrix: Pick<RtmMatrix, 'requirements'>, cases: readonly RtmTestCase[]) {
  const active = cases.filter(item => item.status !== 'Retired')
  const parents = new Set(matrix.requirements.map(r => r.parentId).filter(Boolean))
  const leaves = matrix.requirements.filter(r => !parents.has(r.id))
  const linked = new Set(active.flatMap(item => item.requirementIds))
  const uncovered = leaves.filter(r => !linked.has(r.id))
  return {
    active: active.length,
    checked: leaves.length,
    covered: leaves.length - uncovered.length,
    uncovered,
    unlinked: active.filter(item => !item.requirementIds.length).length,
  }
}
/** The active test cases of one requirement and its sub-requirements. */
export function casesForRequirement(
  matrix: Pick<RtmMatrix, 'requirements'>,
  requirementId: string,
  cases: readonly RtmTestCase[],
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
  return cases.filter(item => item.requirementIds.some(id => ids.has(id))).sort(byCode)
}

// Import from Excel or CSV ------------------------------------------------------------------------------------------

export const IMPORT_FIELDS = [
  { key: 'code', label: 'Test case ID', names: ['tc id', 'test case id', 'id', 'case id', 'tc no', 'tc', 'tc number'] },
  {
    key: 'title',
    label: 'Title',
    names: ['title', 'scenario', 'test case', 'test case title', 'test scenario', 'name', 'summary', 'description'],
  },
  {
    key: 'requirements',
    label: 'Requirement',
    names: ['requirement', 'requirements', 'requirement reference', 'requirement id', 'req', 'req id', 'rtm id'],
  },
  { key: 'type', label: 'Type', names: ['type', 'test type', 'category'] },
  { key: 'priority', label: 'Priority', names: ['priority'] },
  {
    key: 'preconditions',
    label: 'Preconditions',
    names: ['preconditions', 'pre-conditions', 'precondition', 'prerequisites'],
  },
  { key: 'steps', label: 'Steps', names: ['steps', 'test steps', 'step', 'procedure', 'actions', 'action'] },
  {
    key: 'expected',
    label: 'Expected result',
    names: ['expected result', 'expected results', 'expected', 'expected outcome'],
  },
  { key: 'testData', label: 'Test data', names: ['test data', 'data', 'input data'] },
] as const
export type ImportField = (typeof IMPORT_FIELDS)[number]['key']
export type ImportMapping = Record<ImportField, number>

const headerName = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
/** Which column holds each field, from the header row; -1 where no column matches. */
export function guessImportMapping(header: string[]): ImportMapping {
  const names = header.map(cell => headerName(String(cell || '')))
  const used = new Set<number>()
  const mapping = {} as ImportMapping
  for (const field of IMPORT_FIELDS) {
    const index = field.names
      .map(name => names.findIndex((cell, i) => !used.has(i) && cell === headerName(name)))
      .find(i => i >= 0)
    mapping[field.key] = index ?? -1
    if (index !== undefined && index >= 0) used.add(index)
  }
  return mapping
}

/** Lines of a cell split into items: "1. Open\n2. Log in" gives two; unnumbered lines give one item each. */
export function splitNumbered(value: string) {
  const lines = value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
  const numbered = /^(?:step\s*)?\d{1,3}\s*[.):-]\s*/i
  if (!lines.some(line => numbered.test(line))) return lines
  const items: string[] = []
  for (const line of lines)
    if (numbered.test(line) || !items.length) items.push(line.replace(numbered, ''))
    else items[items.length - 1] += `\n${line}`
  return items
}
/** Steps from a Steps cell and an Expected result cell: paired by number, or the whole expected result on the last. */
export function stepsFromCells(stepsCell: string, expectedCell: string): TestCaseStep[] {
  const actions = splitNumbered(stepsCell || '')
  const expectedText = (expectedCell || '').trim()
  const numberedExpected = /^\s*(?:step\s*)?\d{1,3}\s*[.):-]/im.test(expectedText)
  const expected = numberedExpected ? splitNumbered(expectedText) : expectedText ? [expectedText] : []
  if (!actions.length) return expected.length ? [{ action: '', expected: expected.join('\n') }] : []
  const last = actions.length - 1
  // Numbered results pair with the steps by position (any extra ones join the last step); one block of text is the
  // result of the last step.
  return actions.map((action, i) => ({
    action,
    expected: numberedExpected
      ? i < last
        ? expected[i] || ''
        : expected.slice(i).join('\n')
      : i === last
        ? expected.join('\n')
        : '',
  }))
}

const typeFrom = (value: string): TestCaseType => {
  const found = TEST_CASE_TYPES.find(type => type.toLowerCase() === value.trim().toLowerCase())
  if (found) return found
  if (/regress/i.test(value)) return 'Regression'
  if (/smoke|sanity/i.test(value)) return 'Smoke'
  if (/uat|acceptance/i.test(value)) return 'UAT'
  if (/negative|error|invalid/i.test(value)) return 'Negative'
  return 'Functional'
}
const priorityFrom = (value: string): TestCasePriority => {
  const found = TEST_CASE_PRIORITIES.find(p => p.toLowerCase() === value.trim().toLowerCase())
  if (found) return found
  if (/urgent|blocker|p0|p1/i.test(value)) return 'Critical'
  if (/p2/i.test(value)) return 'High'
  if (/p4|minor|trivial/i.test(value)) return 'Low'
  return 'Medium'
}

/**
 * Test cases from imported rows (the first row is the header). Requirement references are matched to this RTM's
 * requirement codes (REQ-001) or titles; rows without a title are skipped. Problems are listed by sheet row number.
 */
export function rowsToTestCases(
  rows: string[][],
  mapping: ImportMapping,
  matrix: Pick<RtmMatrix, 'requirements'>,
): { cases: Partial<TestCaseFields>[]; problems: string[] } {
  const cell = (row: string[], field: ImportField) => {
    const index = mapping[field]
    return index >= 0 ? String(row[index] ?? '').trim() : ''
  }
  const byCodeOrTitle = new Map<string, Requirement>()
  for (const r of matrix.requirements) {
    byCodeOrTitle.set(r.code.toLowerCase(), r)
    byCodeOrTitle.set(r.title.trim().toLowerCase(), r)
  }
  const cases: Partial<TestCaseFields>[] = []
  const problems: string[] = []
  rows.slice(1).forEach((row, i) => {
    const line = i + 2
    if (!row.some(value => String(value ?? '').trim())) return
    const title = cell(row, 'title').replace(/\s+/g, ' ').slice(0, TEST_CASE_LIMITS.title)
    if (!title) return void problems.push(`Row ${line}: no title, so it was left out.`)
    const refs = cell(row, 'requirements')
    const requirementIds: string[] = []
    const unknown: string[] = []
    const whole = byCodeOrTitle.get(refs.toLowerCase())
    if (whole) requirementIds.push(whole.id)
    else
      for (const ref of refs
        .split(/[,;\n]+|\s+(?=[A-Za-z]+-\d)/)
        .map(value => value.trim())
        .filter(Boolean)) {
        const found = byCodeOrTitle.get(ref.toLowerCase())
        if (found) requirementIds.push(found.id)
        else unknown.push(ref)
      }
    if (unknown.length)
      problems.push(
        `Row ${line}: ${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not in this RTM; link it later.`,
      )
    cases.push({
      code: cell(row, 'code').replace(/\s+/g, '').slice(0, TEST_CASE_LIMITS.code),
      title,
      requirementIds: [...new Set(requirementIds)],
      type: typeFrom(cell(row, 'type')),
      priority: priorityFrom(cell(row, 'priority')),
      status: 'Draft',
      preconditions: cell(row, 'preconditions').slice(0, TEST_CASE_LIMITS.text),
      testData: cell(row, 'testData').slice(0, TEST_CASE_LIMITS.text),
      steps: stepsFromCells(cell(row, 'steps'), cell(row, 'expected'))
        .slice(0, TEST_CASE_LIMITS.steps)
        .map(step => ({
          action: step.action.slice(0, TEST_CASE_LIMITS.step),
          expected: step.expected.slice(0, TEST_CASE_LIMITS.step),
        })),
      ownerId: '',
    })
  })
  if (cases.length > TEST_CASE_LIMITS.import)
    problems.push(`Only the first ${TEST_CASE_LIMITS.import} test cases can be imported at once.`)
  return { cases: cases.slice(0, TEST_CASE_LIMITS.import), problems }
}
