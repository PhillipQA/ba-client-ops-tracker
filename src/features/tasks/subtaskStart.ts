// Starting a subtask sets its dates: moved into In Progress (or Ongoing), a subtask is followed up today and due the
// next working day. Main tasks are left alone. Shared by the browser (so the dates show at once) and the server (so
// every change gets them, whoever makes it). Pure: no React, no Node.
import type { TaskSettings } from '../../shared/types'

type Dated = { id: string; parentTaskId?: string; status: string; dueDate?: string; followUpDate?: string }

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
/** Status names that mean work on it has started: In Progress (any spacing or hyphen) or Ongoing. */
const STARTED = /\b(in[\s_-]*progress|on[\s_-]*going)\b/i

/** True for a status that means work has started on it (never a closed status). */
export function isStartedStatus(status: string | undefined, settings?: Pick<TaskSettings, 'statuses'>) {
  if (!status || !STARTED.test(status)) return false
  return !(Array.isArray(settings?.statuses) && settings.statuses.some(s => s?.label === status && s.closed))
}

/** The next working day (Monday to Friday) after `date` (YYYY-MM-DD): Friday, Saturday and Sunday give Monday. */
export function nextWorkingDay(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day))
  do {
    next.setUTCDate(next.getUTCDate() + 1)
  } while (next.getUTCDay() === 0 || next.getUTCDay() === 6)
  return next.toISOString().slice(0, 10)
}

/**
 * `after` with the dates of subtasks that were just started: moved into In Progress or Ongoing from another status
 * (or created in it) get a follow-up of `today` and a due date of the next working day, replacing what they had. A
 * date changed in the same edit is kept (typed in the new-subtask form, or in the task editor along with the status).
 * The same array when nothing changes.
 */
export function withStartedSubtaskDates<T extends Dated>(
  before: readonly T[] | undefined,
  after: T[],
  settings: Pick<TaskSettings, 'statuses'> | undefined,
  today: string,
): T[] {
  if (!DATE_KEY.test(today) || !Array.isArray(after)) return after
  const previous = new Map((Array.isArray(before) ? before : []).map(item => [item?.id, item]))
  const due = nextWorkingDay(today)
  let changed = false
  const out = after.map(item => {
    if (!item?.parentTaskId || !isStartedStatus(item.status, settings)) return item
    const was = previous.get(item.id)
    if (was && was.status === item.status) return item
    // A date the person set in this same edit stays; for a new subtask, a date entered with it.
    const keep = (field: 'dueDate' | 'followUpDate') => (was ? was[field] !== item[field] : Boolean(item[field]))
    const dueDate = keep('dueDate') ? item.dueDate : due
    const followUpDate = keep('followUpDate') ? item.followUpDate : today
    if (dueDate === item.dueDate && followUpDate === item.followUpDate) return item
    changed = true
    return { ...item, dueDate, followUpDate }
  })
  return changed ? out : after
}
