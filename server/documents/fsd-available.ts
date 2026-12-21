import { fsdReadiness, suggestedFsdSectionInput } from '../../src/features/documents/fsd-readiness'
import type { FsdSectionId, FsdSource, FsdModule, FsdBlock, FsdFeature } from '../../src/features/documents/fsd-model'
import { IntegrationError } from '../integrations/tenant-integrations'

/** Failed uploads are diagnostics, never empty requirement sources. */
export function unavailableFsdInputs(value: unknown): { id: string; name: string; reason: string }[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 20)
    throw new IntegrationError('Keep at most 20 unavailable upload records; dismiss older records before continuing.')
  const records = value.map(item => {
    if (
      !item ||
      ['id', 'name', 'reason'].some(
        key =>
          typeof item[key] !== 'string' ||
          !item[key].trim() ||
          item[key].length > (key === 'reason' ? 2000 : 200) ||
          /[\u0000-\u001f]/.test(item[key]),
      )
    )
      throw new IntegrationError('Invalid unavailable upload record.')
    return { id: item.id.trim(), name: item.name.trim(), reason: item.reason.trim() }
  })
  if (new Set(records.map(item => item.id)).size !== records.length)
    throw new IntegrationError('Duplicate unavailable upload record.')
  return records
}

export function fsdInputCoverage(
  sources: FsdSource[],
  selected: FsdSource[],
  requirements: { evidence: { sourceId: string }[] }[],
  failures: { name: string; reason: string }[],
) {
  const contributing = new Set(requirements.flatMap(r => r.evidence.map(e => e.sourceId)))
  return [
    ...sources.map(source => {
      const included = selected.some(s => s.id === source.id)
      const unavailable = source.analysisError || !source.analysis || source.analysis.readability === 'unreadable'
      return {
        name: source.name,
        status: !included
          ? 'Excluded by section mapping'
          : unavailable
            ? 'Skipped — no readable successful review'
            : contributing.has(source.id)
              ? source.analysis!.readability === 'partial' || !source.analysis!.complete
                ? 'Partially used — verified facts retained'
                : 'Contributed supported requirements'
              : 'Reviewed — no relevant requirements',
        reason: !included
          ? 'Reassign to an included section to use this source.'
          : unavailable
            ? source.analysisError || 'Replace the source or retry review.'
            : source.analysis!.gaps.join('; '),
      }
    }),
    ...failures.map(f => ({ name: f.name, status: 'Upload unavailable — skipped', reason: f.reason })),
  ]
}

export function pendingFsdSection(id: FsdSectionId, title: string) {
  return {
    id,
    title,
    sourceIds: [],
    blocks: [
      {
        type: 'paragraph' as const,
        text: `TBD — Pending information for ${title.replace(/^[\d.]+\s*/, '')}. Add relevant notes or supporting evidence to complete this section.`,
        requirementIds: [],
      },
    ],
  }
}

/** Keep the chosen template structure even when a sparse model reply omits sections. */
/** A table's rows made to fit its headers: short rows padded with blanks, extra cells kept in the last column. */
function fitRows(headers: unknown[], rows: unknown[]) {
  const valid = rows.filter(Array.isArray) as unknown[][]
  return valid.map(row => {
    const cells = row.map(cell => (cell == null ? '' : String(cell)))
    if (cells.length > headers.length)
      return [...cells.slice(0, headers.length - 1), cells.slice(headers.length - 1).join(' / ')]
    return [...cells, ...Array(headers.length - cells.length).fill('')]
  })
}

/**
 * Fixes small slips in the AI's preview instead of failing it: sections it should not have written (unknown or
 * unchecked) are left out, a section written twice is joined into one, a missing section becomes TBD, empty blocks
 * are dropped, and table rows are fitted to their headers. Then every selected section gets the template's required
 * tables, with TBD where the sources say nothing.
 */
export function completeAvailableSections(value: any, sections: readonly (readonly [FsdSectionId, string])[]) {
  if (!Array.isArray(value?.sections))
    throw new IntegrationError('The AI returned an invalid preview. Retry generation; your sources are retained.', 422)
  const written = new Map<string, any>()
  for (const section of value.sections) {
    if (!section || !sections.some(([expected]) => expected === section.id)) continue
    const blocks = (Array.isArray(section.blocks) ? section.blocks : [])
      .filter((b: any) => b && (b.type === 'paragraph' ? String(b.text || '').trim() : b.type === 'table'))
      .map((b: any) =>
        b.type === 'table' && Array.isArray(b.headers) && Array.isArray(b.rows)
          ? { ...b, rows: fitRows(b.headers, b.rows) }
          : b,
      )
      .filter((b: any) => b.type !== 'table' || (Array.isArray(b.headers) && b.headers.length && b.rows?.length))
    const earlier = written.get(section.id)
    written.set(
      section.id,
      earlier
        ? {
            ...earlier,
            blocks: [...earlier.blocks, ...blocks],
            sourceIds: [...(earlier.sourceIds || []), ...(section.sourceIds || [])],
          }
        : { ...section, blocks },
    )
  }
  return {
    ...value,
    gaps: Array.isArray(value.gaps) ? value.gaps.slice(0, 200) : [],
    conflicts: Array.isArray(value.conflicts) ? value.conflicts.slice(0, 200) : [],
    sections: sections.map(([id, title]) => {
      const section = written.get(id)
      if (!section || !section.blocks.length) return pendingFsdSection(id, title)
      // Structural tables can be supplied without guessing their missing values.
      if (!Array.isArray(section.blocks) || !section.blocks.length) return section
      const blocks = [...section.blocks]
      const whollyPending =
        blocks.length === 1 && blocks[0]?.type === 'paragraph' && /^TBD\b/i.test(blocks[0].text || '')
      if (whollyPending) return section
      if (
        id === 'acceptance' &&
        !blocks.some(b => b?.type === 'table' && b.headers?.length === 3 && /ac.*id/i.test(b.headers[0]))
      )
        blocks.push({
          type: 'table',
          headers: ['AC ID', 'Scenario / Condition', 'Expected Result / Pass Criteria'],
          rows: [['TBD — Pending information', 'TBD — Scenario to confirm', 'TBD — Expected result to confirm']],
          requirementIds: [],
        })
      if (['mms', 'report', 'lynexus', 'pos'].includes(id)) {
        const refs = [
          ...new Set<string>(blocks.flatMap(b => (Array.isArray(b?.requirementIds) ? b.requirementIds : []))),
        ]
        const labels = [
          'PROCESS NAME',
          'SCENARIO',
          'SUB SCENARIO',
          'PROCESS SCOPE',
          'PROCESS DESCRIPTION',
          'PROCESS INPUT',
          'PROCESS FLOW',
          'PROCESS OUTPUT',
        ]
        for (let i = 0; i < blocks.length; i++) {
          const block = blocks[i]
          if (
            block?.type === 'table' &&
            block.headers?.length === 2 &&
            Array.isArray(block.rows) &&
            block.rows.every((r: any) => Array.isArray(r) && r.length === 2 && typeof r[0] === 'string')
          ) {
            const missing = labels.filter(
              label => !block.rows.some((r: string[]) => r[0].trim().toUpperCase() === label),
            )
            blocks[i] = {
              ...block,
              rows: [...block.rows, ...missing.map(label => [label, 'TBD — Pending information'])],
            }
          }
        }
        if (!blocks.some(b => b?.type === 'table' && b.headers?.length === 2))
          blocks.push({
            type: 'table',
            headers: ['Field', 'Specification'],
            rows: labels.map(label => [label, 'TBD — Pending information']),
            requirementIds: refs,
          })
        const columns =
          id === 'report'
            ? ['Column Name', 'Data Type', 'Size / Length', 'Business Rule / Constraint', 'Sample Value']
            : ['Field Name', 'Module', 'Data Type', 'Length', 'Null / Mandatory', 'Business Rule / Constraint']
        if (!blocks.some(b => b?.type === 'table' && b.headers?.length === columns.length))
          blocks.push({
            type: 'table',
            headers: columns,
            rows: [columns.map(() => 'TBD — Pending information')],
            requirementIds: [],
          })
      }
      return { ...section, blocks: blocks as FsdBlock[] }
    }),
  }
}

export function availableFsdGaps(
  sources: FsdSource[],
  modules: FsdModule[],
  existing: string[],
  sections: { id: string; title: string; blocks: FsdBlock[] }[],
  features?: FsdFeature[],
) {
  const notes = [...existing]
  for (const issue of fsdReadiness(sources, modules, features))
    notes.push(`${issue.title}: ${issue.missing} What to add: ${issue.add}`.slice(0, 2000))
  for (const section of sections)
    if (
      !['history', 'acknowledgement', 'references'].includes(section.id) &&
      section.blocks.some(b =>
        b.type === 'paragraph' ? /^TBD\b/i.test(b.text) : b.rows.some(row => row.some(cell => /^TBD\b/i.test(cell))),
      )
    )
      notes.push(`${section.title}: pending information. What to add: ${suggestedFsdSectionInput(section.id)}`)
  const unique = [...new Set(notes)]
  // Preserve every issue without producing an export that cannot be validated.
  if (unique.length > 100)
    throw new IntegrationError(
      'This draft has more than 100 review items. Split the feature into smaller documents so all pending information remains visible.',
      422,
    )
  return unique
}
