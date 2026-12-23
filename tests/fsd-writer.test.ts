import assert from 'node:assert/strict'
import test from 'node:test'
import PizZip from 'pizzip'
import {
  cleanFsdSections,
  coreInstructions,
  featureInstructions,
  markdownBlocks,
  parseFeaturePlan,
  parseOpenItems,
  readCoreReply,
  readFeatureReply,
  readOpenItemsReply,
  plainInline,
  sourcesForPrompt,
  splitParts,
  validateFsdWriteInput,
} from '../server/documents/fsd-writer'
import { renderFsdDocx } from '../server/documents/fsd-export'
import {
  assembleFsdDocument,
  emptyFsdDraft,
  fsdClientCode,
  mergeOpenItems,
  plannedFeatureNames,
  withFeatureRewritten,
  withOpenItems,
} from '../src/features/documents/fsd-model'

const details = { ...emptyFsdDraft().details, client: 'Good Shepherd', feature: 'BDO ECR', author: 'Phillip' }
const sources = [
  { id: 'SRC-001', name: 'BRD.pdf', kind: 'BRD' as const, text: 'The POS shall send the amount to the ECR.' },
  {
    id: 'SRC-002',
    name: 'Spec.pdf',
    kind: 'Supporting document' as const,
    text: 'Field 40 holds the amount in cents.',
  },
]
const input = {
  details,
  sources,
  focus: 'Plain.',
  instructions: '',
  featureNames: [] as string[],
  detail: 'concise' as const,
}

test('Markdown becomes headings, paragraphs, lists and tables, with cell line breaks kept', () => {
  const blocks = markdownBlocks(
    [
      '#### 5.1.1 Process Specification',
      'The **POS** sends the `amount`.',
      'Second line of the same paragraph.',
      '',
      '- first',
      '  - nested',
      '- (Proposed) retry once',
      '',
      '1. step one',
      '2. step two',
      '',
      '| Field | Specification |',
      '| :--- | --- |',
      '| PROCESS FLOW | 1. Send<br>2. Wait |',
      '| PIPE | a \\| b |',
      '| SHORT |',
    ].join('\n'),
  )
  assert.deepEqual(blocks[0], { type: 'heading', text: '5.1.1 Process Specification' })
  assert.deepEqual(blocks[1], {
    type: 'paragraph',
    text: 'The POS sends the amount.\nSecond line of the same paragraph.',
  })
  assert.deepEqual(blocks[2], { type: 'list', ordered: false, items: ['first', '– nested', '(Proposed) retry once'] })
  assert.deepEqual(blocks[3], { type: 'list', ordered: true, items: ['step one', 'step two'] })
  assert.deepEqual(blocks[4], {
    type: 'table',
    headers: ['Field', 'Specification'],
    rows: [
      ['PROCESS FLOW', '1. Send\n2. Wait'],
      ['PIPE', 'a | b'],
      ['SHORT', ''],
    ],
  })
})

test('a reply is split at its part markers, even inside a code fence', () => {
  const parts = splitParts('```markdown\n@@ summary\nHello\n@@ open-items\n- [Scope] What is out?\n```')
  assert.equal(parts.get('summary'), 'Hello')
  assert.deepEqual(parseOpenItems(parts.get('open-items'), 'General'), [{ section: 'Scope', question: 'What is out?' }])
})

test('markers written as headings or in bold still count, and a reply without markers is split at its headings', () => {
  const parts = splitParts('## @@ summary\nA\n**@@ open items**\n- Q one?')
  assert.equal(parts.get('summary'), 'A')
  assert.equal(parts.get('open-items'), '- Q one?')
  const core = readCoreReply(
    '# 1.1 Executive Summary\nCard payments.\n## 4. Functional Requirements\n| FR ID | Requirement |\n|---|---|\n| FR-01 | Send |\n## Features\n1. Card sale — pays',
    input,
  )
  assert.equal((core.sections[0].blocks[0] as any).text, 'Card payments.')
  assert.equal((core.sections[4].blocks[0] as any).rows[0][0], 'FR-01')
  assert.equal(core.features[0].name, 'Card sale')
})

test('the core reply never fails on a missing section: it is TBD and becomes an open item', () => {
  const core = readCoreReply(
    [
      '@@ summary',
      '## 1.1 Executive Summary',
      'Card payments go through the ECR [SRC-001].',
      '@@ features',
      '1. Card sale — sends the amount',
      '2. QR payment: pays by QR',
      '@@ open-items',
      '- [4. Functional Requirements] Which code does QR use?',
      'None',
    ].join('\n'),
    input,
  )
  assert.equal(core.sections.length, 9)
  assert.equal(core.sections[0].blocks.length, 1, 'the repeated title is dropped')
  assert.match((core.sections[1].blocks[0] as any).text, /^TBD/)
  assert.deepEqual(core.features, [
    { name: 'Card sale', summary: 'sends the amount' },
    { name: 'QR payment', summary: 'pays by QR' },
  ])
  assert.ok(core.openItems.some(i => i.question === 'Which code does QR use?'))
  assert.ok(core.openItems.some(i => i.section === '1.2 Scope Definition'))
  assert.throws(() => readCoreReply('   ', input), /empty/)
})

test('features named by the person are kept in their order, with summaries from the reply', () => {
  assert.deepEqual(parseFeaturePlan('1. QR payment — by QR\n2. Extra — ignored', ['Card sale', 'QR payment']), [
    { name: 'Card sale', summary: '' },
    { name: 'QR payment', summary: 'by QR' },
  ])
  assert.deepEqual(plannedFeatureNames('- Card sale\n\n2. card sale\nQR payment'), ['Card sale', 'QR payment'])
  // With no feature list in the reply, the document title stands in.
  assert.deepEqual(readCoreReply('@@ summary\nText', input).features, [{ name: 'BDO ECR', summary: '' }])
})

test('a feature reply without markers still counts, and an empty one is an error', () => {
  const result = readFeatureReply('#### 5.1.1 Process\nThe flow.', '5.1 Card sale')
  assert.equal(result.blocks[0].type, 'heading')
  assert.throws(() => readFeatureReply('@@ open-items\n- x?', '5.1 Card sale'), /no content/)
})

test('every source is sent whole, and the prompts ask for TBD instead of stopping', () => {
  const prompt = sourcesForPrompt(sources)
  assert.match(prompt, /===== SOURCE SRC-001 \| BRD\.pdf \| BRD =====\nThe POS shall send the amount to the ECR\./)
  assert.match(prompt, /Field 40 holds the amount in cents\./)
  const core = coreInstructions({ ...input, featureNames: ['Card sale'] })
  assert.match(core, /Never stop or refuse because information is missing/)
  assert.match(core, /1\. Card sale/)
  const feature = featureInstructions(
    input,
    { name: 'Card sale', summary: 'Sale' },
    0,
    [{ name: 'Card sale', summary: 'Sale' }],
    '| FR-01 |',
  )
  assert.match(feature, /GS-F01 Card sale/)
  assert.match(feature, /\| FR-01 \|/)
  assert.equal(fsdClientCode('Good Shepherd'), 'GS')
  assert.equal(fsdClientCode('jollibee'), 'JOLLIB')
})

test('input checks: details, at least one readable source, and the size limit', () => {
  assert.throws(() => validateFsdWriteInput({ details: { ...details, client: '' }, sources }), /Client is required/)
  assert.throws(() => validateFsdWriteInput({ details, sources: [] }), /at least one source/)
  assert.throws(
    () => validateFsdWriteInput({ details, sources: [{ id: 'S', name: 'Big', text: 'x'.repeat(200001) }] }),
    /longer than/,
  )
  const big = Array.from({ length: 2 }, (_, i) => ({
    id: `S${i}`,
    name: `S${i}`,
    kind: 'BRD',
    text: 'x'.repeat(160000),
  }))
  assert.throws(() => validateFsdWriteInput({ details, sources: big }), /limit is 300,000/)
  const ok = validateFsdWriteInput({ details, sources: [...sources, { id: 'E', name: 'Empty', text: '' }] })
  assert.equal(ok.sources.length, 2, 'empty sources are left out')
})

test('the document is assembled in template order, open items are merged and a feature can be rewritten', () => {
  const core = readCoreReply(
    '@@ summary\nS\n@@ functional\n| FR ID | Functional Requirement |\n|---|---|\n| FR-01 | Send |\n@@ open-items\n- [Scope] Which branch is first?\n- [Scope] which branch is FIRST?',
    input,
  )
  const document = assembleFsdDocument(details, sources, { ...core, provider: 'Claude', model: 'm' }, [
    {
      plan: { name: 'Card sale', summary: '' },
      result: { blocks: [{ type: 'paragraph', text: 'Sale' }], openItems: [] },
    },
    { plan: { name: 'QR payment', summary: '' }, error: 'timeout' },
  ])
  assert.deepEqual(
    document.sections.map(s => s.id),
    [
      'summary',
      'scope',
      'audience',
      'history',
      'business',
      'functional',
      'acceptance',
      'reference',
      'feature-1',
      'feature-2',
      'assumptions',
      'limitations',
      'open-items',
      'acknowledgement',
      'references',
    ],
  )
  assert.deepEqual(document.failedFeatures, ['QR payment'])
  assert.match((document.sections[9].blocks[0] as any).text, /could not be written \(timeout\)/)
  assert.equal(document.openItems.filter(i => /which branch/i.test(i.question)).length, 1, 'repeats are merged')
  const fixed = withFeatureRewritten(document, 1, {
    blocks: [{ type: 'paragraph', text: 'QR flow' }],
    openItems: [{ section: '5.2 QR payment', question: 'Which code?' }],
  })
  assert.deepEqual(fixed.failedFeatures, [])
  assert.equal((fixed.sections[9].blocks[0] as any).text, 'QR flow')
  assert.ok(fixed.openItems.some(i => i.question === 'Which code?'))
  assert.equal(
    fixed.openItems.map(i => i.id).join(),
    fixed.openItems.map((_, i) => `OI-${String(i + 1).padStart(2, '0')}`).join(),
  )
  assert.deepEqual(mergeOpenItems([{ section: 'A', question: ' ' }]), [])
})

test('the Word document holds every block type, and only known block shapes are exported', () => {
  const sections = cleanFsdSections([
    {
      id: 'feature-1',
      number: '5.1',
      title: 'Card sale',
      blocks: [
        { type: 'heading', text: '5.1.1 Process Specification' },
        {
          type: 'table',
          headers: ['Field', 'Specification'],
          rows: [['PROCESS NAME', 'GS-F01 Card sale'], ['ONLY ONE']],
        },
        { type: 'list', ordered: true, items: ['Send <amount>', 'Wait'] },
        { type: 'paragraph', text: 'TBD — QR code' },
        { type: 'script', text: 'dropped' },
      ],
    },
  ])
  assert.equal(sections[0].blocks.length, 4)
  assert.deepEqual((sections[0].blocks[1] as any).rows[1], ['ONLY ONE', ''])
  const docx = renderFsdDocx(details, sections, Buffer.from('png'))
  const xml = new PizZip(docx).file('word/document.xml')!.asText()
  assert.match(xml, /5\.1 Card sale/)
  assert.match(xml, /5\. Software Features/)
  assert.match(xml, /GS-F01 Card sale/)
  assert.match(
    xml,
    /1\.<\/w:t><\/w:r><w:r><w:tab\/><\/w:r><w:r><w:rPr><\/w:rPr><w:t xml:space="preserve">Send &lt;amount&gt;/,
  )
  assert.match(xml, /TBD — QR code/)
  assert.throws(() => cleanFsdSections([]), /no sections/)
})

test('concise writing: facts once, one main process table plus exceptions, a shared reference', () => {
  const core = coreInstructions(input)
  assert.match(core, /State each fact ONCE/)
  assert.match(core, /about 20 pages/)
  assert.match(core, /@@ reference\n4\.2 Interface and Data Reference/)
  const plan = [{ name: 'Card sale', summary: '' }]
  const concise = featureInstructions(input, plan[0], 0, plan, '| FR-01 |', '| Field | 40 |', ['Which QR code?'])
  assert.match(concise, /ONE table \| Exception \| Handling \|/)
  assert.match(concise, /Interface and data reference \(section 4\.2\):\n\| Field \| 40 \|/)
  assert.match(concise, /do not raise them again\):\n- Which QR code\?/)
  const detailed = featureInstructions({ ...input, detail: 'detailed' }, plan[0], 0, plan, '')
  assert.match(detailed, /One table per scenario/)
  assert.equal(validateFsdWriteInput({ details, sources }).detail, 'concise')
  assert.equal(validateFsdWriteInput({ details, sources, detail: 'detailed' }).detail, 'detailed')
})

test('merged open items are read with owner and topic, and replace the list', () => {
  const items = readOpenItemsReply(
    '| Owner | Topic | Open item |\n|---|---|---|\n| BDO | QR | Which QR code and fields? |\n| Client | Tender | May tenders be mixed? |',
  )
  assert.deepEqual(items[0], { section: 'QR', question: 'Which QR code and fields?', owner: 'BDO' })
  assert.deepEqual(readOpenItemsReply('Sorry, no table.'), [])
  const core = readCoreReply(
    '@@ summary\nS\n@@ open-items\n- [Scope] One question here?\n- [Scope] Another question here?',
    input,
  )
  const document = assembleFsdDocument(details, sources, { ...core, provider: 'p', model: 'm' }, [])
  const merged = withOpenItems(document, items)
  assert.equal(merged.openItems.length, 2)
  const table = merged.sections.find(s => s.id === 'open-items')!.blocks[1] as any
  assert.deepEqual(table.headers, ['ID', 'Owner', 'Topic', 'Open item'])
  assert.deepEqual(table.rows[0], ['OI-01', 'BDO', 'QR', 'Which QR code and fields?'])
})

test('a masked value of asterisks survives, while bold and italic markers are removed', () => {
  assert.equal(plainInline('****'), '****')
  assert.equal(
    plainInline('returns V3399001 and ****; see **FR-09** and *note*'),
    'returns V3399001 and ****; see FR-09 and note',
  )
})
