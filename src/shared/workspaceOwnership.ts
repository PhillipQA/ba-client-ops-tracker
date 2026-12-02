/**
 * Which fields of the workspace a browser's save may change.
 *
 * The server keeps some fields itself and ignores what a browser sends for them (see saveWorkspace in
 * server/workspace/store-routes): notifications and the notification engine's bookmark, work history (rebuilt from
 * the edits), access, Seeds status, job roles (changed only in Settings › Roles) and calendar time. The server also
 * holds fields this version of the app does not keep at all: the app drops fields it does not know when it loads.
 *
 * Neither kind is ever a browser's edit. So a save never sends them, a merge always takes the server's copy, and they
 * are never a reason to stop a save with a conflict. Before, the server moving its notification bookmark on during
 * another save looked like a clash with this browser "deleting" it, and stopped quick edits and multi-user saves.
 *
 * Shared by the browser and the server: plain functions, no Node or DOM APIs.
 */
import type { WorkspaceChanges } from './workspaceChanges'

export const SERVER_OWNED_FIELDS: ReadonlySet<string> = new Set([
  'notificationState',
  'notifications',
  'workEvents',
  'calendarTime',
  'access',
  'seeds',
  'jobRoles',
])

const isPlain = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const has = (value: Record<string, unknown>, key: string) =>
  Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined

/** True when `key` is not this browser's to change: a server-owned field, or one its copy (`mine`) does not hold. */
export function serverOwns(key: string, mine: Record<string, unknown>) {
  return SERVER_OWNED_FIELDS.has(key) || !has(mine, key)
}

/**
 * This browser's copy as it should be compared with the server's: its own fields, and the server's fields as `server`
 * holds them. The same object when nothing needed changing.
 */
export function withServerFields<T>(mine: T, server: unknown): T {
  if (!isPlain(mine) || !isPlain(server)) return mine
  let out: Record<string, unknown> | undefined
  for (const key of Object.keys(server)) {
    if (!has(server, key) || !serverOwns(key, mine) || mine[key] === server[key]) continue
    out ??= { ...mine }
    out[key] = server[key]
  }
  return (out ?? mine) as T
}

/**
 * A change set from a browser, cut down to what a browser's save may change: nothing for server-owned fields, and no
 * top-level field removed (the app never removes one; a field missing from its copy is one it does not hold). Older
 * browsers still send both; the server drops them here, so they cannot fail a save that is otherwise fine.
 */
export function browserChanges<T extends WorkspaceChanges | null>(changes: T): T {
  if (!changes) return changes
  const owned = (key: string) => SERVER_OWNED_FIELDS.has(key)
  const keep = <V>(record: Record<string, V>) =>
    Object.fromEntries(Object.entries(record).filter(([key]) => !owned(key))) as Record<string, V>
  const set = keep(changes.set)
  return {
    ...changes,
    collections: keep(changes.collections),
    set,
    unset: [],
    // A base belongs to a set or unset value; only those still sent keep theirs.
    setBase: Object.fromEntries(Object.entries(changes.setBase).filter(([key]) => key in set)),
  }
}
