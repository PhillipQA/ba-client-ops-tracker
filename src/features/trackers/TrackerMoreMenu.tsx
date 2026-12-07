// A tracker's More menu: rename, tasks for rows, template, privacy, archive, delete, stop syncing, refresh.
import type { RefObject } from 'react'
import type { Tracker } from './trackerModel'
import type { trackerApi } from './trackerApi'
import { Popover } from './trackerUi'

export default function TrackerMoreMenu({
  tracker,
  anchor,
  isGit,
  canEdit,
  stepTasks,
  onClose,
  onDetails,
  onSaveTemplate,
  onPatch,
  onArchive,
  onDestroy,
  onStopSyncing,
  onRefresh,
}: {
  tracker: Tracker
  anchor: RefObject<HTMLElement | null>
  isGit: boolean
  canEdit: boolean
  /** Rows become tasks here. */
  stepTasks: boolean
  onClose: () => void
  onDetails: () => void
  onSaveTemplate: () => void
  onPatch: (body: Parameters<typeof trackerApi.update>[1], done?: string) => Promise<unknown>
  onArchive: () => Promise<unknown>
  onDestroy: () => Promise<unknown>
  onStopSyncing: () => Promise<unknown>
  onRefresh: () => void
}) {
  return (
    <Popover anchor={anchor} onClose={onClose} className="trk-menu" label="Tracker options" minWidth={240}>
      <div role="menu">
        {tracker.canEdit && !tracker.archived && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              onDetails()
            }}
          >
            {isGit ? 'Rename and users…' : 'Rename, client and project…'}
          </button>
        )}
        {tracker.canEdit && !tracker.archived && !isGit && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              void onPatch(
                { stepTasks: !stepTasks },
                stepTasks
                  ? 'Rows no longer become tasks here. Tasks already made stay in Tasks.'
                  : 'Each row with a name now becomes a task, with a subtask for each Checkbox column.',
              )
            }}
          >
            {stepTasks ? 'Stop making tasks for rows' : 'Make each row a task, checkboxes subtasks'}
          </button>
        )}
        {canEdit && !tracker.archived && !isGit && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              onSaveTemplate()
            }}
          >
            Save as template…
          </button>
        )}
        {tracker.canManage && !tracker.archived && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              void onPatch(
                { private: !tracker.private },
                tracker.private
                  ? 'Everyone in the account can now see this tracker.'
                  : 'Only you can see this tracker now.',
              )
            }}
          >
            {tracker.private ? 'Share with the account' : 'Make private (only me)'}
          </button>
        )}
        {tracker.canManage && !tracker.archived && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              void onArchive()
            }}
          >
            Archive tracker
          </button>
        )}
        {tracker.canManage && tracker.archived && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              void onPatch({ archived: false }, 'Tracker restored.')
            }}
          >
            Restore tracker
          </button>
        )}
        {tracker.canManage && tracker.archived && (
          <button
            type="button"
            role="menuitem"
            className="danger"
            onClick={() => {
              onClose()
              void onDestroy()
            }}
          >
            Delete permanently…
          </button>
        )}
        {tracker.source && canEdit && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              void onStopSyncing()
            }}
          >
            Stop syncing with the Sheet…
          </button>
        )}
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose()
            onRefresh()
          }}
        >
          Refresh now
        </button>
      </div>
    </Popover>
  )
}
