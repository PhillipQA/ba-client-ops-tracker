// The bar above a tracker that follows a Google Sheet (or an Excel file in Drive): where it syncs from, how it went,
// and the sync actions.
import { CalendarRange } from 'lucide-react'
import type { TrackerSource } from './trackerModel'
import { describeSync } from './trackerSync'
import { niceTime, plural } from './trackerUi'

export default function TrackerSourceBar({
  source,
  canEdit,
  canGantt,
  ganttBusy,
  modeBusy,
  syncing,
  onAddGantt,
  onReconnect,
  onSwitchMode,
  onSyncNow,
}: {
  source: TrackerSource
  canEdit: boolean
  /** A Gantt chart tab can be added to the Sheet (a timeline tracker with synced date columns). */
  canGantt: boolean
  ganttBusy: boolean
  modeBusy: boolean
  syncing: boolean
  onAddGantt: () => Promise<unknown>
  onReconnect: () => Promise<unknown>
  onSwitchMode: (mode: 'one_way' | 'two_way') => Promise<unknown>
  onSyncNow: () => Promise<unknown>
}) {
  return (
    <div className={`trk-source-bar${source.lastStatus === 'error' ? ' error' : ''}`} role="status">
      <span className="trk-source-name">
        Synced from{' '}
        <a
          href={`https://docs.google.com/spreadsheets/d/${source.spreadsheetId}/edit`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {source.spreadsheetName || 'Google Sheet'} › {source.tab}
        </a>
      </span>
      <span className="trk-muted">
        {source.excel
          ? 'Excel file → tracker (read only)'
          : source.mode === 'two_way'
            ? 'Sheet ⇄ tracker (two-way)'
            : 'Sheet → tracker'}{' '}
        · connected by {source.connectedByName || 'someone'}
        {source.lastSyncedAt ? ` · synced ${niceTime(source.lastSyncedAt)}` : ' · not synced yet'}
        {source.lastReport && source.lastStatus === 'ok' ? ` · ${describeSync(source.lastReport)}` : ''}
      </span>
      {source.lastStatus === 'error' && <span className="trk-source-error">{source.lastError}</span>}
      {source.lastReport?.newHeaders?.length ? (
        <span className="trk-muted" title={source.lastReport.newHeaders.join(', ')}>
          {plural(source.lastReport.newHeaders.length, 'Sheet column')} not followed
        </span>
      ) : null}
      <span className="trk-spacer" />
      {canGantt && (
        <button
          type="button"
          className="trk-button"
          disabled={ganttBusy}
          onClick={() => void onAddGantt()}
          title="Add a Gantt chart tab to the Google Sheet, drawn from the synced tab (an existing one is drawn again)"
        >
          <CalendarRange size={14} aria-hidden="true" /> {ganttBusy ? 'Adding chart…' : 'Gantt chart in Sheet'}
        </button>
      )}
      {canEdit && source.lastStatus === 'error' && (
        <button
          type="button"
          className="trk-button"
          disabled={syncing}
          onClick={() => void onReconnect()}
          title="Use your own Google account to read the Sheet"
        >
          Reconnect with my Google
        </button>
      )}
      {canEdit && !source.excel && (
        <button
          type="button"
          className="trk-button"
          disabled={modeBusy || syncing}
          aria-pressed={source.mode === 'two_way'}
          onClick={() => void onSwitchMode(source.mode === 'two_way' ? 'one_way' : 'two_way')}
          title={
            source.mode === 'two_way'
              ? 'Stop writing tracker edits to the Google Sheet'
              : 'Write edits to the green columns, and new rows, to the Google Sheet'
          }
        >
          {modeBusy ? 'Working…' : source.mode === 'two_way' ? 'Two-way: on' : 'Turn on two-way'}
        </button>
      )}
      {canEdit && (
        <button type="button" className="trk-button" disabled={syncing} onClick={() => void onSyncNow()}>
          {syncing ? 'Syncing…' : 'Sync now'}
        </button>
      )}
    </div>
  )
}
