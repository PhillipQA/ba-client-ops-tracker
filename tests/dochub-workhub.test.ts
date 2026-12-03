import test from 'node:test'
import assert from 'node:assert/strict'
import {
  daysBetween,
  filterHubDocs,
  guessDocHubKind,
  isDocHubKind,
  newWorkDates,
  signerCount,
  titleFromFileName,
  uploadFollowUpChoices,
  type HubDoc,
} from '../src/features/documents/docHubWork'
import {
  emptyLink,
  linkProblem,
  linkRequest,
  linkTaskChoices,
  parentTaskChoices,
} from '../src/features/work-hub/docHubLinks'

test('work made from an upload starts today and is followed up the next working day', () => {
  assert.deepEqual(newWorkDates('2026-12-03', 'upload'), { startDate: '2026-12-03', followUpDate: '2026-12-04' })
  // Friday, Saturday and Sunday are followed up on Monday.
  assert.equal(newWorkDates('2026-12-04', 'upload').followUpDate, '2026-12-07')
  assert.equal(newWorkDates('2026-12-05', 'upload').followUpDate, '2026-12-07')
  // Work made while tracking a document has no follow-up of its own: the document's usual 3 days fill it.
  assert.deepEqual(newWorkDates('2026-12-03', 'track'), { startDate: '2026-12-03', followUpDate: '' })
})

test('upload follow-up choices: the next working day first, then in 3 days', () => {
  const [next, three] = uploadFollowUpChoices('2026-12-04')
  assert.deepEqual([next.date, next.days], ['2026-12-07', 3])
  assert.deepEqual([three.date, three.days], ['2026-12-07', 3])
  const [thursdayNext] = uploadFollowUpChoices('2026-12-03')
  assert.deepEqual([thursdayNext.date, thursdayNext.days], ['2026-12-04', 1])
  assert.equal(daysBetween('2026-12-31', '2027-01-04'), 4)
})

test('the type is guessed from the file name and the title drops the extension', () => {
  assert.equal(guessDocHubKind('DRF-Acme-Main.pdf'), 'DRF')
  assert.equal(guessDocHubKind('UAT-signoff-Makati-T1.pdf'), 'Sign-Off')
  assert.equal(guessDocHubKind('Training Sign Off.docx'), 'Sign-Off')
  assert.equal(guessDocHubKind('Change request CR-104.docx'), 'Other')
  assert.equal(guessDocHubKind('hydrfoil-specs.pdf'), 'Other', 'letters inside a word are not a DRF')
  assert.equal(titleFromFileName('UAT-signoff-Makati-T1.pdf'), 'UAT-signoff-Makati-T1')
  assert.equal(isDocHubKind('Other'), true)
  assert.equal(isDocHubKind('Memo'), false)
})

test('the DocHub list filters by folder, sender, client and search, newest first', () => {
  const doc = (over: Partial<HubDoc>): HubDoc => ({
    id: 'd',
    kind: 'DRF',
    title: 'Doc',
    status: 'SENT',
    createdAt: '2026-12-01T00:00:00Z',
    signers: [],
    ...over,
  })
  const docs = [
    doc({ id: 'a', title: 'Go Live', createdBy: 'me', clientId: 'c1', createdAt: '2026-12-01T00:00:00Z' }),
    doc({ id: 'b', title: 'UAT', createdBy: 'ana', clientId: 'c2', createdAt: '2026-12-02T00:00:00Z' }),
    doc({ id: 'c', title: 'Old', status: 'COMPLETED', createdBy: 'me', clientId: 'c1' }),
    doc({ id: 'd', title: 'Signed by', signers: [{ name: 'Juan Santos', email: 'juan@client.ph' }] }),
  ]
  const base = {
    view: 'active' as const,
    search: '',
    mineOnly: false,
    clientId: '',
    userId: 'me',
    isArchived: (status: string) => status === 'COMPLETED',
  }
  const ids = (list: HubDoc[]) => list.map(item => item.id)
  assert.deepEqual(ids(filterHubDocs(docs, base)), ['b', 'a', 'd'])
  assert.deepEqual(ids(filterHubDocs(docs, { ...base, view: 'archive' })), ['c'])
  assert.deepEqual(ids(filterHubDocs(docs, { ...base, mineOnly: true })), ['a'])
  assert.deepEqual(ids(filterHubDocs(docs, { ...base, clientId: 'c2' })), ['b'])
  assert.deepEqual(ids(filterHubDocs(docs, { ...base, search: 'juan@' })), ['d'])
  assert.deepEqual(
    ids(filterHubDocs(docs, { ...base, search: 'makati', names: item => (item.id === 'a' ? ['Makati T1'] : []) })),
    ['a'],
  )
  assert.deepEqual(
    signerCount({
      signers: [{ signedAt: '2026-12-01' }, { status: 'FINALIZED' }, { status: 'CREATED' }, { removed: true }],
    }),
    { signed: 2, total: 3 },
  )
})

test('linking: the project’s open tasks and subtasks, open parents for a new subtask, and what is missing', () => {
  const scope = {
    clients: [{ id: 'c1', name: 'Acme' }],
    projects: [
      { id: 'p1', name: 'Makati T1', clientId: 'c1' },
      { id: 'p2', name: 'Other', clientId: 'c1' },
    ],
    items: [
      { id: 't1', title: 'Rollout', projectId: 'p1', clientId: 'c1', status: 'In Progress' },
      { id: 's1', title: 'Go Live', parentTaskId: 't1', status: 'In Progress' },
      { id: 's2', title: 'Done one', parentTaskId: 't1', status: 'Completed' },
      { id: 't2', title: 'Elsewhere', projectId: 'p2', clientId: 'c1', status: 'In Progress' },
      { id: 't3', title: 'Archived', projectId: 'p1', clientId: 'c1', status: 'In Progress', archived: true },
    ],
  } as any
  const isClosed = (status: string) => status === 'Completed'
  assert.deepEqual(
    linkTaskChoices(scope, 'p1', isClosed).map(choice => choice.value),
    ['', 't1', 's1'],
  )
  assert.deepEqual(
    parentTaskChoices(scope, 'p1', isClosed).map(choice => choice.value),
    ['', 't1'],
  )
  assert.deepEqual(linkTaskChoices(scope, '', isClosed).length, 1)
  assert.equal(linkProblem(emptyLink()), 'Choose the project.')
  assert.match(linkProblem({ mode: 'existing', projectId: 'p1', taskId: '' }), /task or subtask/)
  assert.equal(linkProblem({ mode: 'existing', projectId: 'p1', taskId: 't1' }), '')
  assert.match(linkProblem({ mode: 'subtask', projectId: 'p1', parentTaskId: '', title: 'X' }), /goes under/)
  assert.match(linkProblem({ mode: 'task', projectId: 'p1', title: ' ' }), /new task title/)
  assert.deepEqual(linkRequest({ mode: 'existing', projectId: 'p1', taskId: 't1' }, 'n', 'c1'), { taskId: 't1' })
  assert.deepEqual(linkRequest({ mode: 'task', projectId: 'p1', title: ' CR-104 ' }, 'n', 'c1'), {
    newTask: { id: 'n', kind: 'task', projectId: 'p1', clientId: 'c1', title: 'CR-104' },
  })
  assert.deepEqual(
    linkRequest({ mode: 'subtask', projectId: 'p1', parentTaskId: 't1', title: 'Sign-off' }, 'n', 'c1'),
    {
      newTask: { id: 'n', kind: 'subtask', parentTaskId: 't1', title: 'Sign-off' },
    },
  )
})
