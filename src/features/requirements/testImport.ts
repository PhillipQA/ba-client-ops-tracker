// Automated test results imported into a test run (RTM › Test runs › Import results): a JUnit XML report (written by
// most test tools: Playwright, Cypress, Jest, pytest, JUnit, TestNG, Selenium suites…) or a Playwright JSON report is
// read in the browser, each automated test is matched to a test case of the RTM (by the case's code in the test's name,
// such as "TC-004", else by the case's title), and the matched ones become a new run with one result per case. Pure:
// shared by the browser and the server.
import { TestCaseError, text, type RtmTestCase, type TestCaseStep } from './testCases'
import { RUN_LIMITS, runnable, type StepResult } from './testRuns'

export const IMPORT_LIMITS = { fileBytes: 10 * 1024 * 1024, tests: 5000, message: 2000 } as const
export type AutomatedStatus = 'Passed' | 'Failed' | 'Skipped'
/** One automated test from a report. `name` is its full name (suite › test). */
export type AutomatedTest = { name: string; status: AutomatedStatus; message: string; durationMs: number }

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const decode = (value: string) =>
  value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (whole, code: string) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole
      const n = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1))
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''
    })
const attributes = (raw: string) => {
  const out: Record<string, string> = {}
  for (const match of raw.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g))
    out[match[1].toLowerCase()] = decode(match[3] ?? match[4] ?? '')
  return out
}
const oneLine = (value: string, max: number) => value.replace(/\s+/g, ' ').trim().slice(0, max)
const seconds = (value: string | undefined) => {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : 0
}

/** The tests of a JUnit XML report: each <testcase>, failed when it holds <failure> or <error>, skipped with <skipped>. */
export function parseJUnit(xml: string): AutomatedTest[] {
  const cleaned = xml.replace(/<!--[\s\S]*?-->/g, '')
  if (!/<testsuites?\b|<testcase\b/i.test(cleaned))
    throw new TestCaseError('This file is not a JUnit XML report: it has no <testcase> elements.')
  const out: AutomatedTest[] = []
  for (const match of cleaned.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/gi)) {
    const attrs = attributes(match[1])
    const body = match[2] || ''
    const name = oneLine([attrs.classname, attrs.name].filter(Boolean).join(' › '), 500)
    if (!name) continue
    const failure = body.match(/<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/i)
    const skipped = /<skipped\b/i.test(body)
    const message = failure
      ? oneLine(attributes(failure[2]).message || decode(failure[3] || '') || failure[1], IMPORT_LIMITS.message)
      : ''
    out.push({
      name,
      status: failure ? 'Failed' : skipped ? 'Skipped' : 'Passed',
      message,
      durationMs: seconds(attrs.time),
    })
  }
  return out
}

type PwResult = { status?: string; duration?: number; error?: { message?: string }; errors?: { message?: string }[] }
type PwTest = { status?: string; results?: PwResult[]; projectName?: string }
type PwSpec = { title?: string; tests?: PwTest[] }
type PwSuite = { title?: string; specs?: PwSpec[]; suites?: PwSuite[] }
// ANSI colour codes, as Playwright puts them in error messages.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g')
const plain = (value: unknown) => String(value ?? '').replace(ANSI, '')

/**
 * The tests of a Playwright JSON report (reporter: 'json'): each spec's test, by its outcome — expected and flaky pass,
 * skipped is skipped, anything else fails — with the last attempt's error.
 */
export function parsePlaywrightJson(json: unknown): AutomatedTest[] {
  const report = json && typeof json === 'object' ? (json as { suites?: PwSuite[] }) : {}
  if (!Array.isArray(report.suites)) throw new TestCaseError('This file is not a Playwright JSON report.')
  const out: AutomatedTest[] = []
  const walk = (suite: PwSuite, path: string[]) => {
    // A file's suite is titled with its path; it says nothing about the test.
    const title = String(suite.title || '')
    const here = title && !/\.(spec|test)\.[cm]?[jt]sx?$/i.test(title) ? [...path, title] : path
    for (const spec of suite.specs || [])
      for (const test of spec.tests || []) {
        const results = test.results || []
        const last = results[results.length - 1] || {}
        const status: AutomatedStatus =
          test.status === 'expected' || test.status === 'flaky'
            ? 'Passed'
            : test.status === 'skipped'
              ? 'Skipped'
              : 'Failed'
        const error = last.error?.message || last.errors?.[0]?.message || (status === 'Failed' ? last.status : '')
        out.push({
          name: oneLine([...here, spec.title || ''].filter(Boolean).join(' › '), 500),
          status,
          message: status === 'Failed' ? oneLine(plain(error), IMPORT_LIMITS.message) : '',
          durationMs: results.reduce((total, result) => total + (Number(result.duration) || 0), 0),
        })
      }
    for (const child of suite.suites || []) walk(child, here)
  }
  for (const suite of report.suites) walk(suite, [])
  return out
}

/** A report's tests, whichever kind the file is. */
export function parseReport(fileName: string, content: string): AutomatedTest[] {
  const body = content.replace(/^﻿/, '').trim()
  let tests: AutomatedTest[]
  if (body.startsWith('<')) tests = parseJUnit(body)
  else if (body.startsWith('{')) {
    let json: unknown
    try {
      json = JSON.parse(body)
    } catch {
      throw new TestCaseError(`${fileName} could not be read as JSON.`)
    }
    tests = parsePlaywrightJson(json)
  } else throw new TestCaseError('Choose a JUnit XML report (.xml) or a Playwright JSON report (.json).')
  if (!tests.length) throw new TestCaseError(`${fileName} has no tests in it.`)
  if (tests.length > IMPORT_LIMITS.tests)
    throw new TestCaseError(`${fileName} has more than ${IMPORT_LIMITS.tests} tests. Import a smaller report.`)
  return tests
}

const normal = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export type MatchedTest = AutomatedTest & { caseId: string; how: 'code' | 'title' | 'manual' | '' }
/**
 * Each automated test with the RTM's case it is for: a runnable case whose code appears in the test's name as a whole
 * word ("TC-004 refund…"), else one whose title is the test's own name or the end of it. Unmatched tests are listed,
 * not imported.
 */
export function matchTests(tests: readonly AutomatedTest[], cases: readonly RtmTestCase[]): MatchedTest[] {
  const usable = cases.filter(runnable)
  const byCode = usable
    .filter(item => item.code)
    .map(item => ({
      id: item.id,
      pattern: new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(item.code)}($|[^\\p{L}\\p{N}])`, 'iu'),
    }))
  const byTitle = usable.map(item => ({ id: item.id, title: normal(item.title) })).filter(item => item.title)
  return tests.map(test => {
    const code = byCode.find(item => item.pattern.test(test.name))
    if (code) return { ...test, caseId: code.id, how: 'code' as const }
    const name = normal(test.name)
    const last = normal(test.name.split('›').pop() || '')
    const title = byTitle.find(item => item.title === last || item.title === name || name.endsWith(` ${item.title}`))
    return title ? { ...test, caseId: title.id, how: 'title' as const } : { ...test, caseId: '', how: '' as const }
  })
}

export type ImportResult = { caseId: string; status: AutomatedStatus; note: string }
/**
 * One result per case from the matched tests: a case with several tests fails when any failed, is skipped when all
 * were skipped, and passes otherwise; its note names the tests and the first failure.
 */
export function importResults(matched: readonly MatchedTest[], source: string): ImportResult[] {
  const byCase = new Map<string, MatchedTest[]>()
  for (const test of matched) {
    if (!test.caseId) continue
    if (!byCase.has(test.caseId)) byCase.set(test.caseId, [])
    byCase.get(test.caseId)!.push(test)
  }
  return [...byCase.entries()].map(([caseId, tests]) => {
    const failed = tests.filter(test => test.status === 'Failed')
    const status: AutomatedStatus = failed.length
      ? 'Failed'
      : tests.every(test => test.status === 'Skipped')
        ? 'Skipped'
        : 'Passed'
    const names = tests.map(test => `${test.status}: ${test.name}`)
    const note = [
      `Automated, from ${source}.`,
      ...names.slice(0, 10),
      ...(names.length > 10 ? [`…and ${names.length - 10} more`] : []),
      ...(failed[0]?.message ? [`Error: ${failed[0].message}`] : []),
    ]
      .join('\n')
      .slice(0, RUN_LIMITS.note)
    return { caseId, status, note }
  })
}

/** An import as the server takes it: whole results for runnable cases of the RTM, one per case. */
export function cleanImport(input: unknown, cases: readonly RtmTestCase[]) {
  const v = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
  const source = text(v.source, 'Report name', 200)
  if (!Array.isArray(v.results) || !v.results.length)
    throw new TestCaseError('No automated test matched a test case of this RTM, so there is nothing to import.')
  if (v.results.length > RUN_LIMITS.cases) throw new TestCaseError(`At most ${RUN_LIMITS.cases} cases at a time.`)
  const allowed = new Map(cases.filter(runnable).map(item => [item.id, item]))
  const seen = new Set<string>()
  const results = v.results.map(item => {
    const entry = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    const caseId = String(entry.caseId || '')
    if (!allowed.has(caseId))
      throw new TestCaseError('Some matched test cases are retired, have no steps, or are no longer in this RTM.')
    if (seen.has(caseId)) throw new TestCaseError('A test case can have only one imported result.')
    seen.add(caseId)
    const status = entry.status
    if (status !== 'Passed' && status !== 'Failed' && status !== 'Skipped')
      throw new TestCaseError('An imported result must be Passed, Failed or Skipped.')
    return { caseId, status, note: text(entry.note, 'Note', RUN_LIMITS.note, true) } as ImportResult
  })
  return { source, results }
}

/**
 * The step marks an imported result is saved with, so the case's result reads the same as a manual one: every step
 * passed or skipped; for a failure the last step failed, with the error as what actually happened (the report doesn't
 * say which step failed, so the earlier steps are left unmarked).
 */
export function importedSteps(steps: readonly TestCaseStep[], result: ImportResult): StepResult[] {
  if (result.status === 'Passed') return steps.map(() => ({ mark: 'Pass', actual: '' }))
  if (result.status === 'Skipped') return steps.map(() => ({ mark: 'Skip', actual: '' }))
  const error = result.note.match(/^Error: (.*)$/m)?.[1] || 'The automated test failed.'
  return steps.map((_, index) =>
    index === steps.length - 1 ? { mark: 'Fail', actual: `Automated test failed: ${error}` } : { mark: '', actual: '' },
  )
}
