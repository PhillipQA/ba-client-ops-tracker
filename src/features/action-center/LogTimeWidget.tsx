/**
 * The Action Center's Log time widget: time logged by hand to a Seeds project, with no task or calendar event. It opens
 * the same form as logging time from a calendar event, and the entries are kept and sent to Seeds the same way
 * (server/seeds/calendar-time.ts). The widget lists the person's latest manual entries, each with Send and Remove while
 * it is not in Seeds, and can send all unsent ones at once.
 */
import { Clock3, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { Store } from '../../app/store'
import { formatHours } from '../tasks/effort'
import {
  type CalendarTimeEntry,
  CalendarTimeEntryRow,
  LogTimeDialog,
  useCalendarTime,
} from '../integrations/CalendarTime'
import { SendToSeedsButton } from '../seeds/SendToSeeds'

const SHOWN = 6
/** Time logged by hand, not from a calendar event (its event id is `manual:<id>`). */
export const isManualEntry = (entry: Pick<CalendarTimeEntry, 'eventId'>) =>
  String(entry?.eventId || '').startsWith('manual:')

export function LogTimeWidget({ store, canLog }: { store: Store; canLog: boolean }) {
  const time = useCalendarTime(canLog)
  const [open, setOpen] = useState(false)
  const mine = time.entries.filter(isManualEntry)
  const unsent = mine.filter(entry => !entry.seedsEntryId)
  const unsentHours = unsent.reduce((sum, entry) => sum + (Number(entry.hours) || 0), 0)
  const note = !canLog
    ? store.seeds?.connected === true
      ? 'Your role can view work but not log time.'
      : 'Seeds is not turned on, so time cannot be logged here yet.'
    : ''
  return (
    <div className="panel dashboard-panel ac-log-time">
      <div className="panel-heading dashboard-panel-heading">
        <div>
          <h2>
            <Clock3 size={17} /> Log time to Seeds
          </h2>
          <p>
            {unsent.length
              ? `${formatHours(unsentHours)} in ${unsent.length} ${unsent.length === 1 ? 'entry' : 'entries'} not sent to Seeds`
              : 'Time on a Seeds project without a task or meeting'}
          </p>
        </div>
        {canLog && (
          <div className="dashboard-panel-actions">
            <button
              type="button"
              className="secondary icon-only"
              aria-label="Refresh logged time"
              onClick={() => void time.reload()}
            >
              <RefreshCw size={15} />
            </button>
            {unsent.length > 1 && (
              <SendToSeedsButton
                entryIds={unsent.map(entry => entry.id)}
                label={`Send ${unsent.length} to Seeds`}
                onSent={result => {
                  if (result.calendarTime) time.setEntries(result.calendarTime)
                }}
              />
            )}
          </div>
        )}
      </div>
      {note ? (
        <p className="ac-widget-note">{note}</p>
      ) : (
        <>
          <button
            type="button"
            className="ac-log-time-button"
            onClick={() => setOpen(true)}
            disabled={!time.ready}
            title={time.ready ? undefined : 'Loading…'}
          >
            <Clock3 size={16} aria-hidden="true" /> Log time
          </button>
          {mine.length > 0 ? (
            <ul className="ac-log-time-list" aria-label="Time you logged by hand">
              {mine.slice(0, SHOWN).map(entry => (
                <li key={entry.id}>
                  <CalendarTimeEntryRow entry={entry} store={store} onEntries={time.setEntries} showDate />
                </li>
              ))}
            </ul>
          ) : (
            time.ready && <p className="ac-widget-note">Nothing logged by hand yet.</p>
          )}
          {mine.length > SHOWN && <p className="ac-widget-note">Showing your latest {SHOWN}.</p>}
        </>
      )}
      {open && (
        <LogTimeDialog
          store={store}
          onClose={() => setOpen(false)}
          onSaved={entries => {
            time.setEntries(entries)
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}
