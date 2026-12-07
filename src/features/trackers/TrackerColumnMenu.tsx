// A tracker column's header menu: sort, filter, group, hide, freeze, align, width, edit and move.
import type { RefObject } from 'react'
import { TRACKER_LIMITS, filterOpsFor, isFrozenColumn, type ColumnAlign, type TrackerColumn } from './trackerModel'
import { Popover } from './trackerUi'
import type { Work } from './TrackerToolbar'

type ColumnStyle = Partial<Pick<TrackerColumn, 'frozen' | 'align' | 'width'>>

export default function TrackerColumnMenu({
  column,
  index,
  columns,
  anchor,
  work,
  setWork,
  canEdit,
  canHide,
  onClose,
  onFilter,
  onStyle,
  onEdit,
  onMove,
}: {
  column: TrackerColumn
  /** Its place among all columns (for Move left / right). */
  index: number
  columns: TrackerColumn[]
  anchor: RefObject<HTMLElement | null>
  work: Work
  setWork: (work: Work) => void
  canEdit: boolean
  /** More than one column is shown, so this one can be hidden. */
  canHide: boolean
  onClose: () => void
  /** Opens the filter panel after a filter is added. */
  onFilter: () => void
  onStyle: (column: TrackerColumn, patch: ColumnStyle) => Promise<unknown>
  onEdit: () => void
  onMove: (column: TrackerColumn, direction: -1 | 1) => Promise<unknown>
}) {
  return (
    <Popover anchor={anchor} onClose={onClose} className="trk-menu" label={`${column.name} options`} minWidth={230}>
      <div role="menu">
        {column.type !== 'secret' && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWork({ ...work, sort: { columnId: column.id, dir: 'asc' } })
              onClose()
            }}
          >
            Sort ascending
          </button>
        )}
        {column.type !== 'secret' && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWork({ ...work, sort: { columnId: column.id, dir: 'desc' } })
              onClose()
            }}
          >
            Sort descending
          </button>
        )}
        {work.sort?.columnId === column.id && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWork({ ...work, sort: null })
              onClose()
            }}
          >
            Clear sort
          </button>
        )}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            if (work.filters.length < TRACKER_LIMITS.filtersPerView)
              setWork({
                ...work,
                filters: [...work.filters, { columnId: column.id, op: filterOpsFor(column.type)[0], value: '' }],
              })
            onClose()
            onFilter()
          }}
        >
          Filter by this column
        </button>
        {column.type !== 'secret' && column.type !== 'longtext' && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWork({ ...work, groupBy: column.id })
              onClose()
            }}
          >
            Group by this column
          </button>
        )}
        {canHide && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setWork({ ...work, hidden: [...work.hidden, column.id] })
              onClose()
            }}
          >
            Hide in this view
          </button>
        )}
        {canEdit && <hr />}
        {canEdit && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              void onStyle(column, { frozen: !isFrozenColumn(column, columns) })
            }}
          >
            {isFrozenColumn(column, columns) ? 'Unfreeze column' : 'Freeze column'}
          </button>
        )}
        {canEdit && (
          <div className="trk-menu-label" id="trk-align-label">
            Align text
          </div>
        )}
        {canEdit && (
          <div className="trk-seg" role="group" aria-labelledby="trk-align-label">
            {(['left', 'center', 'right'] as ColumnAlign[]).map(side => (
              <button
                key={side}
                type="button"
                aria-pressed={
                  (column.align ||
                    (column.type === 'number' ? 'right' : column.type === 'checkbox' ? 'center' : 'left')) === side
                }
                onClick={() => {
                  onClose()
                  void onStyle(column, { align: side })
                }}
              >
                {side[0].toUpperCase() + side.slice(1)}
              </button>
            ))}
          </div>
        )}
        {canEdit && (
          <div className="trk-menu-label" id="trk-width-label">
            Width <small>(or drag the header edge)</small>
          </div>
        )}
        {canEdit && (
          <div className="trk-seg" role="group" aria-labelledby="trk-width-label">
            {(
              [
                ['Narrow', 120],
                ['Standard', 0],
                ['Wide', 360],
                ['Extra wide', 560],
              ] as const
            ).map(([label, width]) => {
              const now = column.width || 0
              return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={width === 0 ? now === 0 : now === width}
                  onClick={() => {
                    onClose()
                    void onStyle(column, { width: width || undefined })
                  }}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )}
        {canEdit && <hr />}
        {canEdit && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              onEdit()
            }}
          >
            Edit column…
          </button>
        )}
        {canEdit && index > 0 && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              void onMove(column, -1)
            }}
          >
            Move left
          </button>
        )}
        {canEdit && index < columns.length - 1 && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              void onMove(column, 1)
            }}
          >
            Move right
          </button>
        )}
      </div>
    </Popover>
  )
}
