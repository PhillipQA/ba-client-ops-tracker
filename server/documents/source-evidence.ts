import { IntegrationError } from '../integrations/tenant-integrations'

export type SourceEvidence = { sourceId: string; quote: string }

/**
 * Text as compared for quotes: the same characters in any case, whatever the whitespace, with typographic quotes,
 * apostrophes, dashes and the ellipsis read as their plain forms. A quote copied from a Word file ("don’t", "2–3")
 * still matches when the AI writes it plainly ("don't", "2-3"), but a changed word, number or negation never does.
 * Table cell separators ("|") and header rules ("---") count as spaces, so a quote across cells of a row matches,
 * and a word hyphenated across a line break ("Per-" / "Threshold") reads as one ("Per-Threshold").
 */
export const normalizedEvidence = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/(\S)-[ \t]*\r?\n\s*(?=\S)/g, '$1-')
    .replace(/[\u2018\u2019\u201a\u201b\u2032`]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[•▪◦●|]/g, ' ')
    .replace(/(^|\s)-{3,}(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

/**
 * Whether a quote is in the source. A quote may skip text with "..." (as people quote): each piece must then appear
 * in the source, in order. Pieces under 4 characters ("a", "or") are too short to prove anything and do not count.
 */
export function quoteFound(sourceText: string, quote: string) {
  const source = normalizedEvidence(sourceText)
  const pieces = normalizedEvidence(quote)
    .split(/\s*\.\.\.\s*/)
    .map(piece => piece.trim())
    .filter(piece => piece.length >= 4)
  if (!pieces.length) return false
  let from = 0
  for (const piece of pieces) {
    const at = source.indexOf(piece, from)
    if (at < 0) return false
    from = at + piece.length
  }
  return true
}

export function validateEvidence(
  value: unknown,
  sources: { id: string; text: string }[],
  label: string,
): SourceEvidence[] {
  if (!Array.isArray(value) || !value.length || value.length > 20)
    throw new IntegrationError(`${label} needs source excerpts. Regenerate the requirement map.`, 422)
  return value.map(entry => {
    const source = sources.find(source => source.id === entry?.sourceId)
    if (
      !source ||
      typeof entry.quote !== 'string' ||
      !entry.quote.trim() ||
      entry.quote.length > 4000 ||
      !quoteFound(source.text, entry.quote)
    ) {
      throw new IntegrationError(
        `${label} contains an unknown source or an excerpt not found in that source. Regenerate it.`,
        422,
      )
    }
    return { sourceId: source.id, quote: entry.quote.trim() }
  })
}
