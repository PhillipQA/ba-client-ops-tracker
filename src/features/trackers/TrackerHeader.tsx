// A tracker's header: its name and chips (client and project, private, archived, GIT Tracker, rows → tasks) and the
// header actions (Create Google Sheet, Import, Export CSV, Full view, More).
import type { RefObject } from 'react'
import { ChevronDown, Download, Lock, Maximize2, Minimize2, Table2, Upload } from 'lucide-react'
import { trackerClientIds, trackerProjectIds, type Tracker } from './trackerModel'

export default function TrackerHeader({
  tracker,
  clientName,
  projectName,
  isGit,
  stepTasks,
  canEdit,
  creatingSheet,
  expanded,
  moreButton,
  moreOpen,
  onCreateSheet,
  onImport,
  onDownload,
  onToggleExpanded,
  onToggleMore,
}: {
  tracker: Tracker
  clientName: (id: string) => string
  projectName: (id: string) => string
  isGit: boolean
  /** Rows become tasks here. */
  stepTasks: boolean
  canEdit: boolean
  creatingSheet: boolean
  /** Full view: the page header is hidden. */
  expanded: boolean
  moreButton: RefObject<HTMLButtonElement | null>
  moreOpen: boolean
  onCreateSheet: () => Promise<unknown>
  onImport: () => void
  onDownload: () => void
  onToggleExpanded: () => void
  onToggleMore: () => void
}) {
  return (
    <header className="trk-header">
      <div className="trk-title">
        <h2>{tracker.name}</h2>
        {(trackerClientIds(tracker).length > 0 || tracker.projectId) && (
          <span
            className="trk-chip"
            title={[
              trackerClientIds(tracker).map(clientName).join(', '),
              trackerProjectIds(tracker).map(projectName).filter(Boolean).join(', '),
            ]
              .filter(Boolean)
              .join(' · ')}
          >
            {[
              trackerClientIds(tracker).length > 2
                ? `${clientName(trackerClientIds(tracker)[0])} +${trackerClientIds(tracker).length - 1} clients`
                : trackerClientIds(tracker).map(clientName).join(', '),
              trackerProjectIds(tracker).length > 1
                ? `${projectName(tracker.projectId)} +${trackerProjectIds(tracker).length - 1} projects`
                : projectName(tracker.projectId),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        )}
        {tracker.private && (
          <span className="trk-chip">
            <Lock size={12} aria-hidden="true" /> Only you
          </span>
        )}
        {tracker.archived && <span className="trk-chip warn">Archived</span>}
        {isGit && (
          <span
            className="trk-chip trk-git-badge"
            title="A GIT Tracker: GitLab and GitHub tickets are added to it from Work Hub, from every client"
          >
            GIT Tracker
          </span>
        )}
        {stepTasks && (
          <span
            className="trk-chip"
            title="Each row with a name becomes a task, and each Checkbox column a subtask of it. Ticking a box completes its subtask."
          >
            Rows → tasks · checkboxes → subtasks
          </span>
        )}
      </div>
      <div className="trk-header-actions">
        {canEdit && !tracker.source && !isGit && (
          <button
            type="button"
            className="trk-button"
            disabled={creatingSheet}
            onClick={() => void onCreateSheet()}
            title="Make a new Google Sheet from this tracker, in your Google Drive, and keep the two in sync both ways"
            aria-label="Create a Google Sheet from this tracker"
          >
            <Table2 size={14} aria-hidden="true" />
            <span className="trk-label">{creatingSheet ? 'Making Sheet…' : 'Create Google Sheet'}</span>
          </button>
        )}
        {canEdit && !isGit && (
          <button
            type="button"
            className="trk-button"
            onClick={onImport}
            title="Import a sheet"
            aria-label="Import a sheet"
          >
            <Upload size={14} aria-hidden="true" />
            <span className="trk-label">Import</span>
          </button>
        )}
        <button
          type="button"
          className="trk-button"
          onClick={onDownload}
          title="Export CSV: the rows and columns you see now"
          aria-label="Export CSV"
        >
          <Download size={14} aria-hidden="true" />
          <span className="trk-label">Export CSV</span>
        </button>
        <button
          type="button"
          className="trk-button"
          aria-pressed={expanded}
          onClick={onToggleExpanded}
          title={
            expanded
              ? 'Exit full view: show the page header again'
              : 'Full view: hide the page header to give the grid the whole screen'
          }
          aria-label={expanded ? 'Exit full view' : 'Full view'}
        >
          {expanded ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
          <span className="trk-label">{expanded ? 'Exit full view' : 'Full view'}</span>
        </button>
        <button
          type="button"
          className="trk-button"
          ref={moreButton}
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          aria-label="More"
          title="More options"
          onClick={onToggleMore}
        >
          <span className="trk-label">More</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </div>
    </header>
  )
}
