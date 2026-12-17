/**
 * An Excel workbook (.xlsx/.xlsm) as source text for AI review: every sheet as a table, rows of cells joined by
 * " | " with a "---" rule after the first row, and each calculated cell's formula beside its value ("880 [= B2-C2]"),
 * so the calculations in a computation sheet can be read, not only their results. Nothing is dropped; the caller
 * checks the total length.
 */
import type PizZip from 'pizzip'

type Parse = (xml: string) => Document
const browserParse: Parse = xml => new DOMParser().parseFromString(xml, 'application/xml')

const elements = (root: Document | Element, name: string) =>
  Array.from(root.getElementsByTagName('*')).filter(element => element.localName === name)
const textOf = (element: Element) => element.textContent || ''
const everyText = () => true
/** The text of every <t> under `root` (that `keep` accepts), joined. */
function joinedText(root: Document | Element, keep: (element: Element) => boolean = everyText) {
  return elements(root, 't').filter(keep).map(textOf).join('')
}
/** Phonetic guides (rPh) repeat a shared string in another script; only the text itself counts. */
const notPhonetic = (element: Element) => element.parentElement?.localName !== 'rPh'

function child(parent: Element, name: string) {
  return Array.from(parent.children).find(element => element.localName === name)
}
/** An attribute whatever its prefix (r:id, x:r…). */
const attribute = (element: Element, name: string) =>
  element.getAttribute(name) ??
  Array.from(element.attributes).find(item => item.localName === name.split(':').pop())?.value ??
  ''

/** "AB12" → column number 28 (1-based). */
export function columnNumber(ref: string) {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() || ''
  return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0)
}

const cellText = (value: string) => value.replace(/\s+/g, ' ').replace(/\|/g, '/').trim()

/** A cell's shown value by its type: a shared string, TRUE/FALSE, inline text, else its stored value. */
function cellValue(cell: Element, type: string, stored: string, shared: string[]) {
  if (type === 's') return shared[Number(stored)] ?? ''
  if (type === 'b') return stored === '1' ? 'TRUE' : 'FALSE'
  if (type === 'inlineStr') return joinedText(child(cell, 'is') || cell)
  return stored
}

export function xlsxText(zip: PizZip, parse: Parse = browserParse): string {
  const read = (path: string) => {
    const file = zip.file(path)
    if (!file) return undefined
    const xml = parse(file.asText())
    if (elements(xml, 'parsererror').length) throw new Error('damaged spreadsheet')
    return xml
  }
  const workbook = read('xl/workbook.xml')
  if (!workbook) throw new Error('invalid spreadsheet')
  const relations = new Map<string, string>()
  const rels = read('xl/_rels/workbook.xml.rels')
  for (const relation of rels ? elements(rels, 'Relationship') : []) {
    const target = attribute(relation, 'Target')
    relations.set(attribute(relation, 'Id'), target.startsWith('/') ? target.slice(1) : `xl/${target}`)
  }
  const shared: string[] = []
  const strings = read('xl/sharedStrings.xml')
  if (strings) {
    for (const item of elements(strings, 'si')) shared.push(joinedText(item, notPhonetic))
  }

  const out: string[] = []
  for (const sheet of elements(workbook, 'sheet')) {
    const name = attribute(sheet, 'name') || 'Sheet'
    const path = relations.get(attribute(sheet, 'r:id'))
    const xml = path ? read(path) : undefined
    const hidden = attribute(sheet, 'state') && attribute(sheet, 'state') !== 'visible' ? ' (hidden)' : ''
    if (!xml) {
      out.push(
        `[Sheet: ${name}${hidden}]\n[Extraction warning: this sheet could not be read; check it in the original.]`,
      )
      continue
    }
    // Shared formulas: the first cell holds the formula; the others say "like" that cell, shifted.
    const sharedFormulas = new Map<string, string>()
    const rows: { number: number; cells: Map<number, string> }[] = []
    let firstColumn = Number.POSITIVE_INFINITY
    let lastColumn = 0
    for (const row of elements(xml, 'row')) {
      const cells = new Map<number, string>()
      for (const cell of Array.from(row.children).filter(element => element.localName === 'c')) {
        const ref = attribute(cell, 'r')
        let value = cellValue(cell, attribute(cell, 't'), child(cell, 'v')?.textContent ?? '', shared)
        const formula = child(cell, 'f')
        if (formula) {
          const text = (formula.textContent || '').trim()
          const group = attribute(formula, 'si')
          if (text && group) sharedFormulas.set(group, ref)
          const shown = text || (group && sharedFormulas.get(group) ? `like ${sharedFormulas.get(group)}` : '')
          if (shown) value = `${value} [= ${shown}]`.trim()
        }
        value = cellText(value)
        if (!value) continue
        const column = columnNumber(ref) || cells.size + 1
        cells.set(column, value)
        firstColumn = Math.min(firstColumn, column)
        lastColumn = Math.max(lastColumn, column)
      }
      if (cells.size) rows.push({ number: Number(attribute(row, 'r')) || rows.length + 1, cells })
    }
    if (!rows.length) {
      out.push(`[Sheet: ${name}${hidden}]\n(empty)`)
      continue
    }
    const width = lastColumn - firstColumn + 1
    const columns = Array.from({ length: width }, (_, i) => firstColumn + i)
    const lines = rows.map(row => `| ${columns.map(column => row.cells.get(column) || '').join(' | ')} |`)
    const rule = `| ${Array.from({ length: width }, () => '---').join(' | ')} |`
    out.push([`[Sheet: ${name}${hidden}]`, lines[0], rule, ...lines.slice(1)].join('\n'))
  }
  if (!out.length) throw new Error('no sheets found')
  return out.join('\n\n')
}
