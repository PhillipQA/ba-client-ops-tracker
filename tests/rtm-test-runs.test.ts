import test from 'node:test'
import assert from 'node:assert/strict'
import {
  matrixCoverage,
  newPhases,
  requirementAttention,
  stageResult,
  type Requirement,
  type RtmMatrix,
  type RtmStore,
} from '../src/features/requirements/rtm'
import { defaultTaskSettings } from '../src/app/data'
import type { RtmTestCase } from '../src/features/requirements/testCases'
import {
  caseResult,
  cleanResult,
  cleanRun,
  latestResults,
  matrixVerdicts,
  requirementVerdict,
  retestCaseIds,
  retestName,
  runnable,
  runProgress,
  type ResultLine,
} from '../src/features/requirements/testRuns'
import type { WorkItem } from '../src/shared/types'

const requirement = (id: string, code: string, parentId = ''): Requirement => ({
  id,
  code,
  title: code,
  description: '',
  parentId,
  environment: 'UAT',
  priority: 'High',
  revision: 1,
  needsReview: false,
  phases: newPhases(),
})
const matrix: RtmMatrix = {
  id: 'm',
  name: 'POS 4.2',
  clientId: 'c',
  projectId: 'p',
  enhancement: '',
  contract: '',
  version: '4.2',
  ownerId: '',
  environment: 'UAT',
  status: 'Active',
  revision: 1,
  nextRequirementNumber: 4,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  history: [],
  requirements: [requirement('r1', 'REQ-001'), requirement('r2', 'REQ-002'), requirement('r3', 'REQ-003', 'r2')],
}
const store = (items: WorkItem[] = []): RtmStore => ({
  rtms: [matrix],
  clients: [{ id: 'c', name: 'Goldwing', contact: '', email: '', status: 'Active', health: 'Good', notes: '' }],
  projects: [{ id: 'p', name: 'POS', status: 'Active', targetDate: '', summary: '' }],
  items,
  accounts: [],
  taskSettings: defaultTaskSettings,
})
const testCase = (id: string, requirementIds: string[], more: Partial<RtmTestCase> = {}): RtmTestCase => ({
  id,
  code: id.toUpperCase(),
  title: id,
  requirementIds,
  type: 'Functional',
  priority: 'High',
  status: 'Ready',
  preconditions: '',
  testData: '',
  steps: [{ action: 'Do it', expected: 'It works' }],
  ownerId: '',
  matrixId: 'm',
  revision: 1,
  createdAt: '',
  createdBy: '',
  createdByName: '',
  updatedAt: '',
  updatedBy: '',
  updatedByName: '',
  ...more,
})
const line = (caseId: string, status: ResultLine['status'], executedAt: string, runId = 'run-1'): ResultLine => ({
  runId,
  caseId,
  status,
  executedAt,
  by: 'Ana',
})

test('a case result follows its steps: fail, then blocked, then passed once every step is marked', () => {
  assert.equal(caseResult([]), 'Not run')
  assert.equal(caseResult([{ mark: '' }, { mark: '' }]), 'Not run')
  assert.equal(caseResult([{ mark: 'Pass' }, { mark: '' }]), 'In progress')
  assert.equal(caseResult([{ mark: 'Pass' }, { mark: 'Blocked' }, { mark: 'Fail' }]), 'Failed')
  assert.equal(caseResult([{ mark: 'Pass' }, { mark: 'Blocked' }, { mark: '' }]), 'Blocked')
  assert.equal(caseResult([{ mark: 'Pass' }, { mark: 'Skip' }]), 'Passed')
  assert.equal(caseResult([{ mark: 'Skip' }, { mark: 'Skip' }]), 'Skipped')
})

test('a run needs a name and runnable cases; dates, environment and testers are checked', () => {
  const allowed = new Set(['a', 'b'])
  const people = new Set(['u1'])
  const run = cleanRun(
    {
      name: '  Sprint 12   regression ',
      release: '4.2',
      build: 'B135',
      environment: 'uat',
      startDate: '2026-12-04',
      endDate: '2026-12-05',
      caseIds: ['a', 'b', 'a'],
      testers: { a: 'u1', b: '', zzz: 'u1' },
    },
    allowed,
    people,
  )
  assert.deepEqual(run, {
    name: 'Sprint 12 regression',
    release: '4.2',
    build: 'B135',
    environment: 'UAT',
    startDate: '2026-12-04',
    endDate: '2026-12-05',
    caseIds: ['a', 'b'],
    testers: { a: 'u1' },
  })
  const base = { name: 'Run', caseIds: ['a'] }
  assert.throws(() => cleanRun({ ...base, name: ' ' }, allowed), /name/)
  assert.throws(() => cleanRun({ ...base, caseIds: [] }, allowed), /at least one/)
  assert.throws(() => cleanRun({ ...base, caseIds: ['c'] }, allowed), /retired, have no steps/)
  assert.throws(() => cleanRun({ ...base, startDate: '2026-12-05', endDate: '2026-12-04' }, allowed), /before/)
  assert.throws(() => cleanRun({ ...base, startDate: '2026-02-30' }, allowed), /date/)
  assert.throws(() => cleanRun({ ...base, environment: 'Moon' }, allowed), /Environment/)
  assert.throws(() => cleanRun({ ...base, testers: { a: 'stranger' } }, allowed, people), /testers/)
  assert.equal(cleanRun(base, allowed).environment, 'SIT')
  assert.equal(runnable(testCase('x', [], { status: 'Retired' })), false)
  assert.equal(runnable(testCase('x', [], { steps: [] })), false)
  assert.equal(runnable(testCase('x', [], { status: 'Draft' })), true)
})

test('a result needs a mark or none per step of the case as it is now', () => {
  const steps = [
    { action: 'Scan', expected: 'Beep' },
    { action: 'Pay', expected: 'Receipt' },
  ]
  assert.deepEqual(
    cleanResult({ steps: [{ mark: 'pass' }, { mark: 'Fail', actual: 'No receipt\r\nprinted ' }], note: 'B135' }, steps),
    {
      steps: [
        { mark: 'Pass', actual: '' },
        { mark: 'Fail', actual: 'No receipt\nprinted' },
      ],
      note: 'B135',
      status: 'Failed',
    },
  )
  assert.throws(
    () => cleanResult({ steps: [{ mark: 'Pass' }] }, steps),
    (e: any) => e.status === 409 && /changed/.test(e.message),
  )
  assert.throws(() => cleanResult({ steps: [{ mark: 'Maybe' }, { mark: '' }] }, steps), /Step mark/)
})

test('the latest finished result of a case wins; unfinished ones do not count', () => {
  const latest = latestResults([
    line('a', 'Failed', '2026-12-01T01:00:00Z', 'run-1'),
    line('a', 'Passed', '2026-12-02T01:00:00Z', 'run-2'),
    line('a', 'In progress', '2026-12-03T01:00:00Z', 'run-3'),
    line('b', 'Not run', '2026-12-03T01:00:00Z', 'run-3'),
  ])
  assert.equal(latest.get('a')?.runId, 'run-2')
  assert.equal(latest.has('b'), false)
})

test('a requirement verdict comes from its active cases, sub-requirements included', () => {
  const cases = [
    testCase('a', ['r1']),
    testCase('b', ['r1']),
    testCase('c', ['r3']),
    testCase('old', ['r1'], { status: 'Retired' }),
  ]
  const latest = latestResults([line('a', 'Passed', '1'), line('old', 'Failed', '1')])
  assert.deepEqual(requirementVerdict(matrix, 'r1', cases, latest), {
    status: 'In Progress',
    passed: 1,
    failed: 0,
    blocked: 0,
    skipped: 0,
    notRun: 1,
    total: 2,
  })
  assert.equal(requirementVerdict(matrix, 'r2', cases, latest), undefined, 'no case of REQ-002 or REQ-003 ran')
  const all = matrixVerdicts(matrix, cases, [
    line('a', 'Passed', '1'),
    line('b', 'Passed', '1'),
    line('c', 'Blocked', '1'),
  ])
  assert.equal(all.r1.status, 'Passed')
  assert.equal(all.r2.status, 'Blocked', 'a parent follows its sub-requirements')
  assert.equal(all.r3.status, 'Blocked')
  const failed = matrixVerdicts(matrix, cases, [line('a', 'Failed', '1'), line('b', 'Blocked', '1')])
  assert.equal(failed.r1.status, 'Failed')
})

test('the Testing stage follows the latest runs, with linked tasks and a manual override still counting', () => {
  const s = store()
  const req = matrix.requirements[0]
  const passed = {
    r1: { status: 'Passed' as const, passed: 2, failed: 0, blocked: 0, skipped: 0, notRun: 0, total: 2 },
  }
  const failed = { r1: { ...passed.r1, status: 'Failed' as const, passed: 1, failed: 1 } }
  assert.equal(stageResult(s, matrix, req, 'testing').status, 'Not Started', 'no run: as before')
  assert.equal(stageResult(s, matrix, req, 'testing', passed).status, 'Passed')
  assert.deepEqual(stageResult(s, matrix, req, 'testing', passed).run, passed.r1)
  assert.equal(stageResult(s, matrix, req, 'testing', failed).status, 'Failed')
  assert.equal(stageResult(s, matrix, req, 'development', failed).status, 'Not Started', 'only the Testing stage')
  const link = { matrixId: 'm', requirementId: 'r1', stage: 'testing' as const, includeSubtasks: false }
  const openTask = {
    id: 't1',
    title: 'Regression',
    status: 'In Progress',
    clientId: 'c',
    projectId: 'p',
    type: 'Task',
    waitingOn: 'Me',
    priority: 'Medium',
    owner: '',
    dateRaised: '2026-12-01',
    followUpDate: '',
    description: '',
    resolution: '',
    source: 'Internal',
    rtmLinks: [link],
  } as WorkItem
  assert.equal(stageResult(store([openTask]), matrix, req, 'testing', passed).status, 'In Progress', 'task still open')
  const blockedTask = { ...openTask, qaResult: 'Blocked' } as WorkItem
  assert.equal(stageResult(store([blockedTask]), matrix, req, 'testing', passed).status, 'Blocked')
  const overridden = {
    ...matrix,
    requirements: [
      {
        ...req,
        phases: {
          ...req.phases,
          testing: { ...req.phases.testing, override: { status: 'Passed' as const, reason: 'Waived' } },
        },
      },
    ],
  }
  assert.equal(stageResult(s, overridden, overridden.requirements[0], 'testing', failed).status, 'Passed')
  assert.equal(stageResult(s, overridden, overridden.requirements[0], 'testing', failed).automatic, 'Failed')
  assert.ok(
    !requirementAttention(s, matrix, req, passed).includes('No Testing reference or linked work'),
    'a run counts as testing evidence',
  )
  assert.ok(requirementAttention(s, matrix, req, failed).some(m => /Testing failed/.test(m)))
  const testing = matrixCoverage(s, matrix, { ...passed, r2: passed.r1 }).find(c => c.stage === 'testing')!
  assert.equal(testing.done, 2)
})

test('run progress, retest cases and retest names', () => {
  const lines = [
    line('a', 'Passed', '1'),
    line('b', 'Failed', '1'),
    line('c', 'Blocked', '1'),
    line('d', 'In progress', '1'),
    line('e', 'Skipped', '1'),
  ]
  assert.deepEqual(runProgress(['a', 'b', 'c', 'd', 'e', 'f'], lines), {
    passed: 1,
    failed: 1,
    blocked: 1,
    skipped: 1,
    notRun: 2,
    total: 6,
  })
  assert.deepEqual(retestCaseIds(['c', 'a', 'b'], lines), ['c', 'b'])
  assert.equal(retestName('Sprint 12', []), 'Sprint 12 retest')
  assert.equal(retestName('Sprint 12', ['sprint 12 retest']), 'Sprint 12 retest 2')
  assert.equal(retestName('Sprint 12 retest 2', ['Sprint 12 retest', 'Sprint 12 retest 2']), 'Sprint 12 retest 3')
})
