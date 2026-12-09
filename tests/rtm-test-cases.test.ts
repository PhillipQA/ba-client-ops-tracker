import test from 'node:test'
import assert from 'node:assert/strict'
import {
  casesForRequirement,
  cleanTestCase,
  guessImportMapping,
  nextTestCaseCode,
  rowsToTestCases,
  sourceLinkLabel,
  splitNumbered,
  stepsFromCells,
  testCaseCoverage,
  type RtmTestCase,
} from '../src/features/requirements/testCases'
import { TEST_CASE_COLUMNS } from '../src/features/documents/testcase-model'

const requirement = (id: string, code: string, title: string, parentId = '') => ({ id, code, title, parentId }) as any
const matrix = {
  requirements: [
    requirement('r1', 'REQ-001', 'Cashier login'),
    requirement('r2', 'REQ-002', 'Lock after wrong PINs', 'r1'),
    requirement('r3', 'REQ-003', 'Discounts'),
    requirement('r4', 'REQ-004', 'Receipts'),
  ],
}
const saved = (over: Partial<RtmTestCase>): RtmTestCase =>
  ({
    id: 'c',
    matrixId: 'm',
    code: 'TC-001',
    title: 'Case',
    requirementIds: [],
    type: 'Functional',
    priority: 'Medium',
    status: 'Draft',
    preconditions: '',
    testData: '',
    steps: [],
    ownerId: '',
    revision: 1,
    createdAt: '',
    createdBy: '',
    createdByName: '',
    updatedAt: '',
    updatedBy: '',
    updatedByName: '',
    ...over,
  }) as RtmTestCase

test('a test case is checked: title, known values, RTM requirements, steps; Ready needs a full step', () => {
  const clean = cleanTestCase(
    {
      code: ' TC-010 ',
      title: '  Lock the cashier   after 5 wrong PINs ',
      requirementIds: ['r2', 'r2'],
      type: 'negative',
      priority: 'high',
      steps: [
        { action: 'Enter a wrong PIN 5 times', expected: 'The account locks' },
        { action: '', expected: '' },
      ],
    },
    matrix,
  )
  assert.equal(clean.code, 'TC-010')
  assert.equal(clean.title, 'Lock the cashier after 5 wrong PINs')
  assert.deepEqual(clean.requirementIds, ['r2'])
  assert.equal(clean.type, 'Negative')
  assert.equal(clean.priority, 'High')
  assert.equal(clean.status, 'Draft')
  assert.equal(clean.steps.length, 1, 'empty steps are dropped')
  assert.throws(() => cleanTestCase({ title: '' }, matrix), /title/)
  assert.throws(() => cleanTestCase({ title: 'X', code: 'TC 1' }, matrix), /letters, numbers/)
  assert.throws(() => cleanTestCase({ title: 'X', requirementIds: ['elsewhere'] }, matrix), /not in this RTM/)
  assert.throws(() => cleanTestCase({ title: 'X', type: 'Exploratory' }, matrix), /Type must be one of/)
  assert.throws(
    () => cleanTestCase({ title: 'X', status: 'Ready', steps: [{ action: 'Do it', expected: '' }] }, matrix),
    /Ready test case needs/,
  )
  assert.equal(
    cleanTestCase({ title: 'X', status: 'Ready', steps: [{ action: 'Do it', expected: 'Done' }] }, matrix).status,
    'Ready',
  )
  assert.throws(() => cleanTestCase({ title: 'X', steps: 'one' }, matrix), /Steps must be a list/)
})

test('source links: https only, each once, at most 10; old cases without them still save', () => {
  const mr = 'https://gitlab.com/iripple/bxi/-/merge_requests/142'
  const clean = cleanTestCase({ title: 'X', sourceLinks: [` ${mr} `, mr, '', 'https://gitlab.com/iripple/bxi/-/issues/57'] }, matrix)
  assert.deepEqual(clean.sourceLinks, [mr, 'https://gitlab.com/iripple/bxi/-/issues/57'])
  assert.deepEqual(cleanTestCase({ title: 'X' }, matrix).sourceLinks, [])
  assert.throws(() => cleanTestCase({ title: 'X', sourceLinks: ['http://gitlab.local/a'] }, matrix), /https:\/\//)
  assert.throws(() => cleanTestCase({ title: 'X', sourceLinks: ['javascript:alert(1)'] }, matrix), /https:\/\//)
  assert.throws(() => cleanTestCase({ title: 'X', sourceLinks: ['merge request 142'] }, matrix), /not a web address/)
  assert.throws(() => cleanTestCase({ title: 'X', sourceLinks: mr }, matrix), /must be a list/)
  const many = Array.from({ length: 11 }, (_, i) => `https://gitlab.com/a/b/-/issues/${i + 1}`)
  assert.throws(() => cleanTestCase({ title: 'X', sourceLinks: many }, matrix), /at most 10/)

  assert.equal(sourceLinkLabel(mr), 'bxi !142')
  assert.equal(sourceLinkLabel('https://gitlab.com/iripple/bxi/-/issues/57'), 'bxi #57')
  assert.equal(sourceLinkLabel('https://gitlab.com/iripple/bxi/-/commit/0123456789abcdef'), 'bxi @01234567')
  assert.equal(sourceLinkLabel('https://github.com/PhillipQA/app/pull/12'), 'app #12')
  assert.equal(sourceLinkLabel('https://example.com/spec/'), 'example.com/spec')
})

test('the next TC-number follows the highest one; other codes are ignored', () => {
  assert.equal(nextTestCaseCode([]), 'TC-001')
  assert.equal(nextTestCaseCode(['TC-001', 'TC-009', 'LOGIN-1', 'tc-012']), 'TC-013')
  assert.equal(nextTestCaseCode(['TC-999']), 'TC-1000')
})

test('coverage counts requirements without sub-requirements; retired cases do not count', () => {
  const cases = [
    saved({ id: 'a', requirementIds: ['r2'] }),
    saved({ id: 'b', requirementIds: ['r3'], status: 'Retired' }),
    saved({ id: 'c', requirementIds: [] }),
  ]
  const coverage = testCaseCoverage(matrix, cases)
  assert.equal(coverage.checked, 3, 'REQ-001 has a sub-requirement, so it is covered through it')
  assert.equal(coverage.covered, 1)
  assert.deepEqual(
    coverage.uncovered.map(r => r.code),
    ['REQ-003', 'REQ-004'],
  )
  assert.equal(coverage.active, 2)
  assert.equal(coverage.unlinked, 1)
  assert.deepEqual(
    casesForRequirement(matrix, 'r1', cases).map(c => c.id),
    ['a'],
    'a requirement shows the cases of its sub-requirements',
  )
})

test('import: the Document Creation test case workbook maps column for column', () => {
  const header = TEST_CASE_COLUMNS.map(column => column.label)
  const mapping = guessImportMapping(header)
  const at = (label: string) => header.indexOf(label)
  assert.equal(mapping.code, at('TC ID'))
  assert.equal(mapping.title, at('Scenario'))
  assert.equal(mapping.requirements, at('Requirement Reference'))
  assert.equal(mapping.steps, at('Steps'))
  assert.equal(mapping.expected, at('Expected Result'))
  assert.equal(mapping.preconditions, at('Preconditions'))
  assert.equal(mapping.testData, at('Test Data'))
  assert.equal(mapping.priority, at('Priority'))
  assert.equal(mapping.type, at('Type'))
  assert.equal(guessImportMapping(['Notes', 'Owner']).title, -1)
})

test('import: numbered steps become steps, paired with numbered results or ending with the result', () => {
  assert.deepEqual(splitNumbered('1. Open the POS\n2) Enter the PIN\ncontinued here\n3 - Press OK'), [
    'Open the POS',
    'Enter the PIN\ncontinued here',
    'Press OK',
  ])
  assert.deepEqual(splitNumbered('Open the POS\nEnter the PIN'), ['Open the POS', 'Enter the PIN'])
  assert.deepEqual(stepsFromCells('1. Open\n2. Log in', '1. Login screen\n2. Home screen'), [
    { action: 'Open', expected: 'Login screen' },
    { action: 'Log in', expected: 'Home screen' },
  ])
  assert.deepEqual(stepsFromCells('1. Open\n2. Log in', 'The home screen shows.'), [
    { action: 'Open', expected: '' },
    { action: 'Log in', expected: 'The home screen shows.' },
  ])
  assert.deepEqual(stepsFromCells('1. Open', '1. A\n2. B'), [{ action: 'Open', expected: 'A\nB' }])
  assert.deepEqual(stepsFromCells('', 'Only a result'), [{ action: '', expected: 'Only a result' }])
})

test('import: rows become Draft cases; requirements match by ID or title; problems name the sheet row', () => {
  const rows = [
    ['TC ID', 'Scenario', 'Requirement Reference', 'Steps', 'Expected Result', 'Priority', 'Type'],
    ['TC-1', 'Lock after 5 wrong PINs', 'REQ-002', '1. Wrong PIN x5', 'Locked', 'P1', 'Negative test'],
    ['', 'Discount on total', 'Discounts, REQ-099', 'Apply 20%', 'Total is lower', 'Low', ''],
    ['', '', 'REQ-001', 'x', 'y', '', ''],
    ['', '', '', '', '', '', ''],
    ['TC-3', 'Two refs', 'REQ-001 REQ-004', 'Do', 'Done', '', 'Smoke'],
  ]
  const { cases, problems } = rowsToTestCases(rows, guessImportMapping(rows[0]), matrix)
  assert.equal(cases.length, 3)
  assert.deepEqual(cases[0].requirementIds, ['r2'])
  assert.equal(cases[0].priority, 'Critical')
  assert.equal(cases[0].type, 'Negative')
  assert.equal(cases[0].status, 'Draft')
  assert.deepEqual(cases[1].requirementIds, ['r3'])
  assert.equal(cases[1].code, '')
  assert.deepEqual(cases[2].requirementIds, ['r1', 'r4'])
  assert.equal(cases[2].type, 'Smoke')
  assert.deepEqual(problems, [
    'Row 3: REQ-099 is not in this RTM; link it later.',
    'Row 4: no title, so it was left out.',
  ])
  for (const item of cases) assert.doesNotThrow(() => cleanTestCase(item, matrix))
})
