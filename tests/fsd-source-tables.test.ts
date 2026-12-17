import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import PizZip from 'pizzip'
import { quoteFound } from '../server/documents/source-evidence'
import { pdfPageText, wordText } from '../src/features/documents/source-text'
import { columnNumber, xlsxText } from '../src/features/documents/spreadsheet-text'

const parse = (xml: string) => new new JSDOM('').window.DOMParser().parseFromString(xml, 'application/xml')
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

test('a PDF line keeps its table columns apart, and ordinary words together', () => {
  // y counts up from the bottom of the page; x across. Width covers the text (and any trailing space it carries).
  const item = (str: string, x: number, y: number, width: number) => ({
    str,
    transform: [10, 0, 0, 10, x, y],
    width,
    height: 10,
  })
  const text = pdfPageText([
    item('Net', 300, 700, 20),
    item('Gross Sales', 40, 700, 55),
    item('VAT', 160, 700, 20),
    item('1,000', 40, 685, 25),
    item('120', 160, 685, 18),
    item('880', 300, 685, 18),
    item('Net is computed ', 40, 660, 80),
    item('as Gross less VAT.', 120, 660, 90),
    item('Spl', 40, 645, 15),
    item('it', 55, 645, 8),
  ])
  assert.deepEqual(text.split('\n'), [
    'Gross Sales | VAT | Net',
    '1,000 | 120 | 880',
    'Net is computed as Gross less VAT.',
    'Split',
  ])
  assert.equal(pdfPageText([]), '')
  assert.ok(quoteFound(text, 'Gross Sales VAT Net'), 'a quote across cells still matches')
})

test('a Word table keeps a header rule, and a calculated field keeps its formula', () => {
  const cell = (text: string) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`
  const xml = parse(`<w:document ${W}><w:body>
    <w:p><w:r><w:t>Computation</w:t></w:r></w:p>
    <w:tbl><w:tblPr/>
      <w:tr>${cell('Gross')}${cell('VAT')}${cell('Net')}</w:tr>
      <w:tr>${cell('1,000')}${cell('120')}<w:tc><w:p>
        <w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> =A2-B2 </w:instrText></w:r>
        <w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>880</w:t></w:r>
        <w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:tc></w:tr>
      <w:tr>${cell('Total')}${cell('')}<w:tc><w:p><w:fldSimple w:instr="=SUM(ABOVE)"><w:r><w:t>880</w:t></w:r></w:fldSimple></w:p></w:tc></w:tr>
    </w:tbl>
    <w:p><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:t>1</w:t></w:r></w:p>
  </w:body></w:document>`)
  const text = wordText(xml.documentElement)
  const lines = text.split('\n').filter(line => line.trim())
  assert.deepEqual(lines, [
    'Computation',
    '| Gross | VAT | Net |',
    '| --- | --- | --- |',
    '| 1,000 | 120 | [formula: =A2-B2] 880 |',
    '| Total |  | [formula: =SUM(ABOVE)] 880 |',
    '1',
  ])
})

test('an Excel workbook becomes a table per sheet, with each formula beside its value', () => {
  const zip = new PizZip()
  zip.file(
    'xl/workbook.xml',
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>
      <sheet name="Computation" sheetId="1" r:id="rId1"/><sheet name="Rates" sheetId="2" state="hidden" r:id="rId2"/>
    </sheets></workbook>`,
  )
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/>
    </Relationships>`,
  )
  zip.file(
    'xl/sharedStrings.xml',
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <si><t>Gross</t></si><si><t>VAT</t></si><si><t>Net | after tax</t></si><si><r><t>VAT </t></r><r><t>rate</t></r></si>
    </sst>`,
  )
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
      <row r="1"><c r="B1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row>
      <row r="2"><c r="B2"><v>1000</v></c><c r="C2"><f t="shared" ref="C2:C3" si="0">B2*Rates!B1</f><v>120</v></c><c r="D2"><f>B2-C2</f><v>880</v></c></row>
      <row r="3"><c r="B3"><v>2500</v></c><c r="C3"><f t="shared" si="0"/><v>300</v></c><c r="D3"><f>B3-C3</f><v>2200</v></c></row>
      <row r="4"/>
    </sheetData></worksheet>`,
  )
  zip.file(
    'xl/worksheets/sheet2.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
      <row r="1"><c r="A1" t="s"><v>3</v></c><c r="B1"><v>0.12</v></c><c r="C1" t="b"><v>1</v></c><c r="D1" t="inlineStr"><is><t>note</t></is></c></row>
    </sheetData></worksheet>`,
  )
  assert.equal(
    xlsxText(zip, parse),
    [
      '[Sheet: Computation]',
      '| Gross | VAT | Net / after tax |',
      '| --- | --- | --- |',
      '| 1000 | 120 [= B2*Rates!B1] | 880 [= B2-C2] |',
      '| 2500 | 300 [= like C2] | 2200 [= B3-C3] |',
      '',
      '[Sheet: Rates (hidden)]',
      '| VAT rate | 0.12 | TRUE | note |',
      '| --- | --- | --- | --- |',
    ].join('\n'),
  )
  assert.equal(columnNumber('AB12'), 28)
  assert.throws(() => xlsxText(new PizZip(), parse), /invalid spreadsheet/)
})
