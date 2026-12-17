/**
 * Text from Word and PDF sources, keeping tables readable for AI review: a Word table's rows and header rule and its
 * calculated fields' formulas, and a PDF line's columns. Kept apart from the file reader (fsd-sources.ts) so it can be
 * tested without the browser-only PDF worker.
 */

/** A Word field's instruction, kept when it is a calculation ("=SUM(ABOVE)", "=B2*0.12"); other fields are dropped. */
const wordFormula = (instruction: string | null | undefined) => {
  const text = String(instruction || '').trim()
  return text.startsWith('=') ? `[formula: ${text}] ` : ''
}

/**
 * Preserve paragraph, hard-break and table boundaries in Word source text. A table becomes rows of cells joined by
 * " | ", with a "---" rule after its first (header) row, and a calculated field keeps its formula beside its result.
 */
export function wordText(node: Node): string {
  if (node.nodeType !== 1) return ''
  const element = node as Element,
    name = element.localName
  if (name === 't') return element.textContent || ''
  if (name === 'br' || name === 'cr') return '\n'
  if (name === 'tab') return '\t'
  if (name === 'instrText') return wordFormula(element.textContent)
  const content = Array.from(node.childNodes).map(wordText).join('')
  if (name === 'fldSimple')
    return wordFormula(element.getAttribute('w:instr') || element.getAttribute('instr')) + content
  if (name === 'tc') return content.trim().replace(/\n/g, ' / ') + ' | '
  if (name === 'tr') return '| ' + content.replace(/ \| $/, ' |') + '\n'
  if (name === 'tbl') {
    const rows = Array.from(node.childNodes)
      .map(wordText)
      .filter(row => row.trim())
    if (!rows.length) return '\n'
    const cells = rows[0].split(' | ').length
    const rule = `| ${Array.from({ length: cells }, () => '---').join(' | ')} |\n`
    return [rows[0], rule, ...rows.slice(1)].join('') + '\n'
  }
  if (name === 'p') return content + '\n'
  return content
}

type PdfTextItem = { str?: string; transform?: number[]; width?: number; height?: number }

/**
 * A PDF page's selectable text, line by line from the top, rebuilt from where each piece sits. Pieces on one line
 * that are far apart (a table's columns) are joined with " | ", so a row keeps its cells apart instead of running
 * together ("Gross Sales | 1,000 | VAT | 120"); pieces close together are joined with a space.
 */
export function pdfPageText(items: readonly unknown[]): string {
  const pieces = (items as PdfTextItem[])
    .filter(item => typeof item?.str === 'string' && item.str.trim() && Array.isArray(item.transform))
    .map(item => {
      const [, , , , x = 0, y = 0] = item.transform as number[]
      const size = Math.abs(item.height || 0) || Math.abs((item.transform as number[])[3] || 0) || 10
      const spaced = { before: /^\s/.test(item.str!), after: /\s$/.test(item.str!) }
      return { text: item.str!.trim(), x, y, end: x + Math.max(0, item.width || 0), size, spaced }
    })
  const lines: { y: number; size: number; pieces: typeof pieces }[] = []
  for (const piece of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find(candidate => Math.abs(candidate.y - piece.y) <= Math.max(2, candidate.size * 0.45))
    if (line) line.pieces.push(piece)
    else lines.push({ y: piece.y, size: piece.size, pieces: [piece] })
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map(line => {
      const sorted = line.pieces.sort((a, b) => a.x - b.x)
      return sorted
        .map((piece, i) => {
          if (!i) return piece.text
          const previous = sorted[i - 1]
          const gap = piece.x - previous.end
          // A piece's own trailing space is inside its width, so the next one starts right after it.
          const space = gap > line.size * 0.1 || previous.spaced.after || piece.spaced.before
          return (gap > Math.max(12, line.size * 1.5) ? ' | ' : space ? ' ' : '') + piece.text
        })
        .join('')
    })
    .join('\n')
}
