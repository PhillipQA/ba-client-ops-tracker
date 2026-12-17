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

type PdfTextItem = { str?: string; transform?: number[]; width?: number; height?: number; hasEOL?: boolean }

/**
 * A PDF page's selectable text, in the order the PDF holds it. That order keeps each table cell's text together, even
 * when it wraps over several lines (rebuilding lines by position would interleave a wrapped cell with its row's other
 * cells). Pieces on one line that are far apart (a table's columns) are joined with " | ", so a row's cells stay
 * apart ("Gross Sales | 1,000 | VAT | 120"); close pieces with a space, or nothing inside a word; a new line starts
 * where the text moves to another line.
 */
export function pdfPageText(items: readonly unknown[]): string {
  let text = ''
  let previous: { x: number; y: number; end: number; size: number; after: boolean; eol: boolean } | undefined
  for (const item of items as PdfTextItem[]) {
    if (typeof item?.str !== 'string' || !item.str.trim() || !Array.isArray(item.transform)) {
      // A blank piece can still mark the end of a line.
      if (previous && item?.hasEOL) previous.eol = true
      continue
    }
    const [, , , d = 0, x = 0, y = 0] = item.transform
    const size = Math.abs(item.height || 0) || Math.abs(d) || 10
    const piece = item.str.trim()
    if (!previous) text = piece
    else {
      const sameLine = !previous.eol && Math.abs(y - previous.y) <= Math.max(2, previous.size * 0.45)
      const gap = x - previous.end
      const space = gap > previous.size * 0.1 || previous.after || /^\s/.test(item.str)
      const separator = !sameLine ? '\n' : gap > Math.max(12, previous.size * 1.5) ? ' | ' : space ? ' ' : ''
      text += separator + piece
    }
    previous = { x, y, end: x + Math.max(0, item.width || 0), size, after: /\s$/.test(item.str), eol: !!item.hasEOL }
  }
  return text
}
