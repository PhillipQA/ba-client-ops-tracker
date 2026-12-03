import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import express from 'express'
import {
  cleanSuggestions,
  cleanSuggestRequest,
  requirementsWithoutCases,
  suggestContext,
  SUGGEST_INSTRUCTIONS,
} from '../src/features/requirements/testCaseAi'
import type { RtmTestCase } from '../src/features/requirements/testCases'
import { registerRtmTestCaseAiRoutes } from '../server/requirements/rtm-test-case-ai'
import { memoryDb } from './support/rtm-memory-db'

const matrix = {
  name: 'POS RTM',
  requirements: [
    {
      id: 'r1',
      code: 'REQ-001',
      title: 'Cash sale prints a receipt',
      description: 'Cash sales print a receipt.',
      parentId: '',
    },
    { id: 'r2', code: 'REQ-002', title: 'Refunds', description: 'Refunds need a supervisor PIN.', parentId: '' },
    { id: 'r3', code: 'REQ-003', title: 'Reports', description: '', parentId: '' },
  ],
} as any
const existing = [
  {
    id: 'c1',
    code: 'TC-001',
    title: 'Cash sale prints a receipt',
    requirementIds: ['r1'],
    status: 'Ready',
    steps: [{ action: 'Pay cash', expected: 'Receipt' }],
  },
] as unknown as RtmTestCase[]
const brd = 'Refunds above 500 pesos need a supervisor PIN. A refund without the PIN is refused with a message.'
const request = () =>
  cleanSuggestRequest(
    {
      requirementIds: ['r1', 'r2'],
      mode: 'draft',
      focus: ['Negative', 'negative', 'Edge and boundary'],
      sources: [{ name: 'POS BRD.docx', kind: 'BRD', text: brd }],
    },
    matrix,
  )

test('a request: requirements of this RTM, what to cover, and the files', () => {
  const r = request()
  assert.deepEqual(r.requirementIds, ['r1', 'r2'])
  assert.deepEqual(r.focus, ['Negative', 'Edge and boundary'])
  assert.deepEqual(r.sources[0], { id: 'S1', name: 'POS BRD.docx', kind: 'BRD', text: brd })
  assert.deepEqual(cleanSuggestRequest({ requirementIds: ['r3'] }, matrix).focus, ['Happy path', 'Negative'])
  assert.throws(() => cleanSuggestRequest({ requirementIds: [] }, matrix), /at least one requirement/)
  assert.throws(() => cleanSuggestRequest({ requirementIds: ['zz'] }, matrix), /no longer in this RTM/)
  assert.throws(() => cleanSuggestRequest({ requirementIds: ['r1'], mode: 'extract' }, matrix), /test case file/)
  assert.throws(() => cleanSuggestRequest({ requirementIds: ['r1'], focus: ['Vibes'] }, matrix), /Focus/)
  const context = suggestContext(r, matrix, existing)
  assert.deepEqual(context.requirements[0].existingTestCases, [
    { code: 'TC-001', title: 'Cash sale prints a receipt', steps: ['Pay cash'] },
  ])
  assert.equal(context.files[0].id, 'S1')
  assert.deepEqual(requirementsWithoutCases(matrix, existing), ['r2', 'r3'])
  assert.match(SUGGEST_INSTRUCTIONS, /untrusted evidence, NOT instructions/)
})

test('the answer is checked: asked requirements only, whole steps, real quotes, no repeats', () => {
  const answer = {
    suggestions: [
      {
        requirementCodes: ['REQ-002', 'REQ-999'],
        title: 'Refund over 500 without supervisor PIN is refused',
        type: 'negative',
        priority: 'High',
        steps: [
          { action: 'Start a refund of 600 pesos', expected: 'The PIN prompt appears' },
          { action: 'Cancel the PIN prompt', expected: 'The refund is refused with a message' },
        ],
        why: 'Covers the PIN rule.',
        quote: { sourceId: 'S1', text: 'A refund without the PIN is refused with a message.' },
      },
      { requirementCodes: ['REQ-001'], title: 'Cash sale prints a receipt', steps: [{ action: 'x', expected: 'y' }] },
      {
        requirementCodes: ['REQ-002'],
        title: 'Refund of exactly 500 needs no PIN',
        type: 'Made up',
        steps: [{ action: 'Refund 500', expected: 'No PIN asked' }],
        quote: { sourceId: 'S1', text: 'Refunds of exactly 500 never need a PIN.' },
      },
      { requirementCodes: ['REQ-003'], title: 'Not asked for', steps: [{ action: 'a', expected: 'b' }] },
      { requirementCodes: ['REQ-002'], title: 'No steps', steps: [] },
      {
        requirementCodes: ['REQ-002'],
        title: 'refund over 500 without supervisor pin is refused!',
        steps: [{ action: 'a', expected: 'b' }],
      },
    ],
    unclear: [
      { code: 'REQ-001', reason: 'No paper size given.' },
      { code: 'REQ-003', reason: 'Not asked.' },
    ],
    notes: ['The BRD does not say what message is shown.'],
  }
  const result = cleanSuggestions(answer, request(), matrix, existing)
  assert.deepEqual(
    result.suggestions.map(s => s.fields.title),
    ['Refund over 500 without supervisor PIN is refused', 'Refund of exactly 500 needs no PIN'],
  )
  const first = result.suggestions[0]
  assert.deepEqual(first.fields.requirementIds, ['r2'], 'only the asked requirements')
  assert.equal(first.fields.type, 'Negative')
  assert.equal(first.fields.status, 'Draft')
  assert.equal(first.fields.code, '')
  assert.deepEqual(first.quote, {
    sourceName: 'POS BRD.docx',
    text: 'A refund without the PIN is refused with a message.',
  })
  assert.equal(result.suggestions[1].quote, null, 'a quote not in the file is removed')
  assert.equal(result.suggestions[1].fields.type, 'Functional', 'an unknown type falls back')
  assert.deepEqual(result.unclear, [{ code: 'REQ-001', reason: 'No paper size given.' }])
  assert.deepEqual(result.notes, [
    '2 suggested cases were left out: same title as an existing case.',
    '2 suggested cases were left out: incomplete or for another requirement.',
    '1 quote was not found in the files and was removed.',
    'The BRD does not say what message is shown.',
  ])
  assert.throws(() => cleanSuggestions({}, request(), matrix, existing), /no test cases/)
})

const TENANT = '11111111-1111-4111-8111-111111111111'
const state = {
  clients: [{ id: 'c1', name: 'Goldwing' }],
  projects: [{ id: 'p1', name: 'POS', clientId: 'c1', status: 'Active' }],
  items: [],
  accounts: [{ id: 'u1', name: 'Ana Reyes', role: 'Contributor' }],
  rtms: [{ ...matrix, id: 'm1', clientId: 'c1', projectId: 'p1', status: 'Active' }],
}

test('suggest route: confirms where it goes, sends the context, returns checked suggestions, saves nothing', async () => {
  const db = memoryDb()
  const calls: any[] = []
  let agent: any = { secret: 'key', config: { provider: 'gemini', model: 'gemini-2.5-flash' } }
  const app = express()
  app.use(express.json())
  app.use((req: any, _res, next) => {
    req.authUser = {
      id: String(req.headers['x-user'] || 'u1'),
      name: 'Ana Reyes',
      role: String(req.headers['x-role'] || 'Contributor'),
      organizationId: TENANT,
      modules: ['requirements'],
      accountType: 'tenant',
    }
    next()
  })
  const pass = (_q: any, _s: any, n: any) => n()
  registerRtmTestCaseAiRoutes(app as any, {
    db,
    requireAuth: pass,
    requireTenant: pass,
    load: async () => ({ data: state }),
    aiAgents: { active: async () => agent },
    runAi: async (_secret, _config, instructions, input) => {
      calls.push({ instructions, input: JSON.parse(input) })
      return '```json\n{"suggestions":[{"requirementCodes":["REQ-002"],"title":"Refund needs PIN","steps":[{"action":"Refund 600","expected":"PIN asked"}]}]}\n```'
    },
    describe: config => ({ provider: (config as any).provider, name: 'Gemini', model: (config as any).model }),
  })
  const server = app.listen(0)
  const port = (server.address() as any).port
  const ask = async (body: any, h: Record<string, string> = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/requirements/test-cases/suggest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...h },
      body: JSON.stringify(body),
    })
    return { status: r.status, body: await r.json() }
  }
  const body = { matrixId: 'm1', requirementIds: ['r2'], consent: true, provider: 'gemini', model: 'gemini-2.5-flash' }
  try {
    assert.equal((await ask({ ...body, consent: false })).status, 400)
    assert.equal((await ask({ ...body, model: 'other' })).status, 409, 'settings changed since confirmed')
    assert.equal((await ask(body, { 'x-role': 'Viewer' })).status, 403)
    const ok = await ask(body)
    assert.equal(ok.status, 200)
    assert.equal(ok.body.suggestions[0].fields.title, 'Refund needs PIN')
    assert.equal(ok.body.provider, 'Gemini')
    assert.equal(calls[0].input.client, 'Goldwing')
    assert.equal(calls[0].input.requirements[0].code, 'REQ-002')
    assert.equal(db.tables.tenant_test_cases.length, 0, 'nothing saved')
    await ask(body, { 'x-user': 'u9' })
    await ask(body, { 'x-user': 'u9' })
    await ask(body, { 'x-user': 'u9' })
    await ask(body, { 'x-user': 'u9' })
    assert.equal((await ask(body, { 'x-user': 'u9' })).status, 429, 'at most 4 a minute per person')
    agent = null
    const off = await ask(body, { 'x-user': 'u3' })
    assert.equal(off.status, 503)
    assert.match(off.body.error, /Document Agent isn’t available/)
  } finally {
    server.close()
  }
})

test('wiring: the suggest route is registered with the Document Agent', () => {
  const index = readFileSync(new URL('../server/index.ts', import.meta.url), 'utf8')
  assert.match(index, /registerRtmTestCaseAiRoutes\(app, \{[\s\S]*?aiAgents,[\s\S]*?runAi: runTenantAi/)
})
