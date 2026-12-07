// Custom reports: a widget on a report page (chart, table, number…) and a widget built from a data query.
import { useEffect, useMemo, useState } from 'react'
import { Copy, Download, Settings2, Trash2, Pin } from 'lucide-react'
import { computeWidget, SOURCES, unsupportedReportFilters, widgetCsv, type Field, type Rec } from './reportData'
import { csvText } from '../../../shared/csv'
import { WIDGET_LABELS, type ReportFilters, type SourceId, type Widget } from './reportModel'
import { WidgetBody } from './ReportWidgets'
import { QueryResultView, useQueryRun, type QueryRunner } from '../explorer/QueryResult'
import { reportFiltersIgnored, reportQueryParams, type ReportFilterValues } from '../explorer/reportParams'
import { resultCsv } from '../explorer/resultView'
import type { SqlValue } from '../explorer/sqlEngine'

function downloadCsv(name: string, rows: string[][]) {
  // Formula-safe: text such as an email subject starting with = stays text when the file is opened.
  const blob = new Blob([csvText(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'report'}.csv`
  link.click()
  URL.revokeObjectURL(url)
}
/** SQL widgets need explicit report-filter parameters in their WHERE clause. */
function queryFilterWarnings(sql: string, filters: ReportFilterValues): string[] {
  const whereMatch = /\bwhere\b([\s\S]*?)(?:\bgroup\s+by\b|\bhaving\b|\border\s+by\b|\blimit\b|;|$)/i.exec(sql)
  const where = whereMatch?.[1] || ''
  return reportFiltersIgnored(where, filters)
}
/** One widget on the page: its title, its actions, and what it shows. */
export function WidgetCard({
  widget,
  filters,
  editing,
  today,
  fieldsFor,
  recordsFor,
  trackerProblem,
  onPin,
  onEdit,
  onDuplicate,
  onRemove,
}: {
  widget: Widget
  filters: ReportFilters
  editing: boolean
  today: string
  fieldsFor: (source: SourceId, trackerId?: string) => Field[]
  recordsFor: (source: SourceId, trackerId?: string) => Rec[]
  trackerProblem: string
  /** Pins the widget to the person's Action Center (saved reports, not while editing). */
  onPin?: () => void
  onEdit?: () => void
  onDuplicate?: () => void
  onRemove?: () => void
}) {
  const fields = fieldsFor(widget.source, widget.trackerId)
  const records = recordsFor(widget.source, widget.trackerId)
  // Moving or resizing a widget does not change its numbers, so they are kept while it is dragged.
  const settings = JSON.stringify({ ...widget, x: 0, y: 0, w: 0, h: 0 })
  const computed = useMemo(
    () => (trackerProblem ? null : computeWidget(widget, records, fields, filters, today)),
    [settings, records, fields, filters, today, trackerProblem],
  )
  const filterWarnings = unsupportedReportFilters(widget, filters, fields, today)
  const isText = widget.kind === 'heading' || widget.kind === 'note'
  const title = widget.title || (isText ? '' : WIDGET_LABELS[widget.kind])
  const source = SOURCES.find(item => item.id === widget.source)?.label
  return (
    <>
      {(title || editing) && (
        <div className="crp-card-head">
          <h3 title={title}>{title}</h3>
          {!isText && !editing && computed && (
            <button
              type="button"
              className="crp-icon small no-print"
              aria-label={`Download ${title} as CSV`}
              title="Download as CSV"
              onClick={() => downloadCsv(title || 'widget', widgetCsv(widget, computed, fields))}
            >
              <Download size={13} />
            </button>
          )}
          {!isText && !editing && onPin && (
            <button
              type="button"
              className="crp-icon small no-print"
              aria-label={`Pin ${title} to the Action Center`}
              title="Pin to Action Center"
              onClick={onPin}
            >
              <Pin size={13} />
            </button>
          )}
          {editing && (
            <span className="crp-card-tools">
              <button
                type="button"
                className="crp-icon small"
                aria-label="Settings"
                title={isText ? 'Settings' : `Settings · from ${source}`}
                onClick={onEdit}
              >
                <Settings2 size={14} />
              </button>
              <button
                type="button"
                className="crp-icon small"
                aria-label="Duplicate"
                title="Duplicate"
                onClick={onDuplicate}
              >
                <Copy size={13} />
              </button>
              <button type="button" className="crp-icon small" aria-label="Remove" title="Remove" onClick={onRemove}>
                <Trash2 size={13} />
              </button>
            </span>
          )}
        </div>
      )}
      <div className="crp-card-body" onDoubleClick={editing ? onEdit : undefined}>
        {filterWarnings.length > 0 && (
          <div className="crp-filter-warning" role="status">
            Report filters not applied to this widget: {filterWarnings.join(', ')}. Choose a matching date field or add
            matching Client, Project, or Person columns to the tracker.
          </div>
        )}
        <WidgetBody widget={widget} computed={computed} fields={fields} today={today} problem={trackerProblem} />
      </div>
    </>
  )
}
/** A query widget on a report: runs its SQL in the browser whenever the report's data or filters change. */
export function QueryWidgetCard({
  widget,
  editing,
  today,
  run,
  canEditCell,
  saveCell,
  refresh,
  filters,
  onEdit,
  onDuplicate,
  onRemove,
}: {
  widget: Widget
  editing: boolean
  today: string
  run: QueryRunner
  canEditCell?: (table: string, column: string) => boolean
  saveCell?: (table: string, rowId: string, column: string, text: string) => Promise<SqlValue>
  refresh: unknown
  filters: ReportFilterValues
  onEdit?: () => void
  onDuplicate?: () => void
  onRemove?: () => void
}) {
  const sql = widget.query?.sql || ''
  const filterWarnings = queryFilterWarnings(sql, filters)
  const query = widget.query ? { ...widget.query, params: reportQueryParams(widget.query, filters) } : undefined
  const { result: ran, error, running } = useQueryRun(run, query, refresh)
  const title = widget.title || WIDGET_LABELS.query
  // Values typed into the table since it last ran, shown until the next run brings them back from the tracker.
  const [typed, setTyped] = useState<Record<string, SqlValue>>({})
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new run replaces what was typed
  useEffect(() => setTyped({}), [ran])
  const source = ran?.source
  const result =
    ran && source && Object.keys(typed).length
      ? {
          ...ran,
          rows: ran.rows.map((row, rowIndex) =>
            row.map((value, index) => {
              const key = `${source.rowIds[rowIndex]}:${index}`
              return key in typed ? typed[key] : value
            }),
          ),
        }
      : ran
  const edit =
    !editing && source && canEditCell && saveCell
      ? {
          columns: source.columns.map(column => Boolean(column && canEditCell(source.table, column))),
          save: async (rowIndex: number, index: number, text: string) => {
            const rowId = source.rowIds[rowIndex]
            const column = source.columns[index]
            if (!rowId || !column) throw new Error('This cell cannot be edited.')
            const value = await saveCell(source.table, rowId, column, text)
            setTyped(current => ({ ...current, [`${rowId}:${index}`]: value }))
          },
        }
      : undefined
  return (
    <>
      <div className="crp-card-head">
        <h3 title={title}>{title}</h3>
        {!editing && result && (
          <button
            type="button"
            className="crp-icon small no-print"
            aria-label={`Download ${title} as CSV`}
            title="Download as CSV"
            onClick={() => downloadCsv(title, resultCsv(result))}
          >
            <Download size={13} />
          </button>
        )}
        {editing && onEdit && (
          <span className="crp-card-tools">
            <button
              type="button"
              className="crp-icon small"
              aria-label="Settings"
              title="Settings · SQL query"
              onClick={onEdit}
            >
              <Settings2 size={14} />
            </button>
            <button
              type="button"
              className="crp-icon small"
              aria-label="Duplicate"
              title="Duplicate"
              onClick={onDuplicate}
            >
              <Copy size={13} />
            </button>
            <button type="button" className="crp-icon small" aria-label="Remove" title="Remove" onClick={onRemove}>
              <Trash2 size={13} />
            </button>
          </span>
        )}
      </div>
      <div className="crp-card-body dx-card-body" onDoubleClick={editing ? onEdit : undefined}>
        {filterWarnings.length > 0 && (
          <div className="crp-filter-warning" role="status">
            This SQL query does not use report filter parameters for: {filterWarnings.join(', ')}. Add the corresponding
            parameters to its WHERE clause.
          </div>
        )}
        {error ? (
          <div className="crp-empty dx-error">{error}</div>
        ) : result ? (
          <QueryResultView result={result} view={widget.query?.view || 'table'} today={today} edit={edit} />
        ) : (
          <div className="crp-empty">{running ? 'Running the query…' : ''}</div>
        )}
      </div>
    </>
  )
}
