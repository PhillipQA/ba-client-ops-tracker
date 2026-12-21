import assert from 'node:assert/strict'
import test from 'node:test'
import { assertFsdGrounding, PROPOSED_PREFIX } from '../server/documents/fsd-grounding'
import { FSD_ENOUGH_DETAILS, fsdDetailCoverage } from '../src/features/documents/fsd-readiness'

const requirement = (id: string, module: any) => ({
  id,
  module,
  requirement: 'R',
  evidence: [{ sourceId: 'SRC-001', quote: 'q' }],
})

test('content without a requirement link becomes a labelled proposal, never a stated fact', () => {
  const preview: any = {
    gaps: [],
    conflicts: [],
    sections: [
      {
        id: 'functional',
        title: '4. Functional Requirements',
        sourceIds: [],
        blocks: [
          { type: 'paragraph', text: 'FR-001 computes the gift count.', requirementIds: ['REQ-001'] },
          { type: 'paragraph', text: 'Show an error when the amount is blank.', requirementIds: [] },
          { type: 'paragraph', text: 'Proposed — needs confirmation: cashier may retry.', requirementIds: [] },
          { type: 'paragraph', text: 'Invented link.', requirementIds: ['REQ-999'] },
          { type: 'table', headers: ['Rule', 'Detail'], rows: [['Blank', 'Error']], requirementIds: [] },
          { type: 'paragraph', text: 'Sends the total to POS.', requirementIds: ['REQ-002'] },
          { type: 'paragraph', text: 'TBD — Pending information', requirementIds: [] },
        ],
      },
    ],
  }
  // REQ-002 belongs to another module and POS is not selected: both are fine now.
  assertFsdGrounding(preview, [requirement('REQ-001', 'MMS Report'), requirement('REQ-002', 'POS Feature')] as any, [
    'MMS Report',
  ])
  const blocks = preview.sections[0].blocks
  assert.equal(blocks[0].text, 'FR-001 computes the gift count.', 'a linked fact is untouched')
  assert.equal(blocks[1].text, `${PROPOSED_PREFIX} Show an error when the amount is blank.`)
  assert.equal(blocks[2].text, 'Proposed — needs confirmation: cashier may retry.', 'labelled once')
  assert.equal(blocks[3].text, `${PROPOSED_PREFIX} Invented link.`, 'a link to no requirement is dropped')
  assert.deepEqual(blocks[3].requirementIds, [])
  assert.equal(blocks[4].headers[0], '(Proposed) Rule')
  assert.equal(blocks[5].text, 'Sends the total to POS.', 'another module’s requirement may be cited')
  assert.equal(blocks[6].text, 'TBD — Pending information')
  assert.equal(preview.gaps.length, 4, 'each proposal is listed to confirm')
  assert.ok(preview.gaps.every((gap: string) => /^Functional Requirements: confirm the proposed content/.test(gap)))
  assert.deepEqual(preview.sections[0].sourceIds, ['SRC-001'])

  // Running it again (the download re-checks the preview) changes nothing.
  const again = structuredClone(preview)
  assertFsdGrounding(again, [requirement('REQ-001', 'MMS Report'), requirement('REQ-002', 'POS Feature')] as any, [
    'MMS Report',
  ])
  assert.deepEqual(
    again.sections[0].blocks.map((b: any) => b.text || b.headers[0]),
    preview.sections[0].blocks.map((b: any) => b.text || b.headers[0]),
  )
})

test(`the preview can be generated once ${FSD_ENOUGH_DETAILS}% of the details are found`, () => {
  const source = (id: string, analysis: any) => ({ id, name: id, kind: 'brd', text: 'x', analysis }) as any
  const review = (over: any = {}) => ({
    readability: 'readable',
    complete: true,
    summary: '',
    gaps: [],
    requirements: [{ id: 'R1', module: 'MMS Report', requirement: 'r', evidence: [] }],
    ...over,
  })
  // One BRD, partly readable (signature images), with requirements for the one selected module: 95%.
  const brd = fsdDetailCoverage([source('S1', review({ readability: 'partial' }))], ['MMS Report'])
  assert.deepEqual(brd, { percent: 95, enough: true })
  // An unreadable second file and a failed upload pull it under 80%.
  const weak = fsdDetailCoverage(
    [source('S1', review({ readability: 'partial' })), source('S2', review({ readability: 'unreadable' }))],
    ['MMS Report'],
    undefined,
    [{ id: 'u', name: 'Broken.docx', reason: 'Damaged' }],
  )
  assert.deepEqual(weak, { percent: 48, enough: false })
  // Nothing reviewed yet: not enough.
  assert.equal(fsdDetailCoverage([source('S1', undefined)], ['MMS Report']).enough, false)
})
