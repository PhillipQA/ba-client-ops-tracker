// A tracker's saved views: the view buttons above the rows, and the form that saves the current settings as a view.
import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import { TRACKER_LIMITS, type TrackerView } from './trackerModel'
import { Popover } from './trackerUi'

export default function TrackerSavedViews({
  views,
  activeViewId,
  activeView,
  visibleCount,
  canEdit,
  dirty,
  onApply,
  onUpdate,
  onDelete,
  onCreate,
}: {
  views: TrackerView[]
  activeViewId: string
  activeView?: TrackerView
  /** Rows shown now (counted on the active view's button). */
  visibleCount: number
  /** The person can change this tracker and it is not archived. */
  canEdit: boolean
  /** The current filters, sort, grouping or columns differ from the active view. */
  dirty: boolean
  onApply: (view?: TrackerView) => void
  onUpdate: () => Promise<unknown>
  onDelete: (view: TrackerView) => Promise<unknown>
  /** Saves the current settings as a new view; true when it was saved. */
  onCreate: (name: string) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  const create = async () => {
    const trimmed = name.trim()
    if (!trimmed || !(await onCreate(trimmed))) return
    setOpen(false)
    setName('')
  }
  return (
    <>
      <div className="trk-views" role="group" aria-label="Saved views">
        <button
          type="button"
          className={`trk-view${activeViewId === '' ? ' on' : ''}`}
          aria-pressed={activeViewId === ''}
          onClick={() => onApply(undefined)}
        >
          All rows{activeViewId === '' ? ` · ${visibleCount.toLocaleString('en')}` : ''}
        </button>
        {views.map(view => (
          <span key={view.id} className={`trk-view-wrap${activeViewId === view.id ? ' on' : ''}`}>
            <button
              type="button"
              className={`trk-view${activeViewId === view.id ? ' on' : ''}`}
              aria-pressed={activeViewId === view.id}
              onClick={() => onApply(view)}
            >
              {view.name}
              {activeViewId === view.id ? ` · ${visibleCount.toLocaleString('en')}` : ''}
            </button>
            {canEdit && activeViewId === view.id && (
              <button
                type="button"
                className="trk-icon-button small"
                aria-label={`Delete the view ${view.name}`}
                onClick={() => void onDelete(view)}
              >
                <X size={13} />
              </button>
            )}
          </span>
        ))}
        {canEdit && dirty && activeView && (
          <button type="button" className="trk-view dashed" onClick={() => void onUpdate()}>
            Save changes to “{activeView.name}”
          </button>
        )}
        {canEdit && dirty && (
          <button
            type="button"
            className="trk-view dashed"
            ref={button}
            aria-haspopup="dialog"
            onClick={() => setOpen(value => !value)}
          >
            Save as view
          </button>
        )}
        {dirty && (
          <button type="button" className="trk-view plain" onClick={() => onApply(activeView)}>
            Reset
          </button>
        )}
      </div>
      {open && (
        <Popover
          anchor={button}
          onClose={() => setOpen(false)}
          className="trk-panel-pop"
          label="Save as a view"
          minWidth={300}
        >
          <form
            className="trk-pop-body"
            onSubmit={event => {
              event.preventDefault()
              void create()
            }}
          >
            <label className="trk-field-block">
              View name
              <input
                autoFocus
                value={name}
                maxLength={TRACKER_LIMITS.viewName}
                onChange={event => setName(event.target.value)}
                placeholder="For example, Delayed sites"
              />
            </label>
            <p className="trk-muted-text">
              Saves the current filters, sort, grouping and visible columns for everyone who can open this tracker.
            </p>
            <div className="trk-pop-actions">
              <button type="submit" className="trk-button primary" disabled={!name.trim()}>
                Save view
              </button>
            </div>
          </form>
        </Popover>
      )}
    </>
  )
}
