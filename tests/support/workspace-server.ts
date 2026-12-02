/**
 * A fake workspace server and app screen for the save-queue tests (save-conflicts, save-batching). The server behaves
 * like saveWorkspace in server/workspace/store-routes.ts where it matters for saving:
 * - a change set onto an older version is taken unless it touches something changed since (changeConflict);
 * - the server keeps its own fields (notifications, their bookmark, work history, job roles) whatever is sent;
 * - every save moves the notification engine's bookmark on, as reconcileNotifications does;
 * - the reply says what the server adjusted, or that the browser is behind.
 */
import assert from 'node:assert/strict'
import { loadCloudStore, resetCloudSession, WORKSPACE_MERGED } from '../../src/app/cloudStore'
import { mergeWorkspace } from '../../src/app/workspaceMerge'
import {
  applyWorkspaceChanges,
  changeConflict,
  changesSince,
  diffWorkspace,
  isWorkspaceChanges,
} from '../../src/shared/workspaceChanges'

export const task = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: id, status: 'Open', ...extra })

/** The fields the app holds. normalizeStore keeps only these when it loads the workspace. */
const APP_FIELDS = ['schemaVersion', 'items', 'activity', 'notifications', 'workEvents', 'taskSettings']
export const appCopy = (data: any) =>
  Object.fromEntries(APP_FIELDS.filter(key => key in data).map(key => [key, data[key]]))

export const stored = () => ({
  schemaVersion: 6,
  items: [task('a'), task('b'), task('c')],
  activity: [],
  notifications: [{ id: 'n1', title: 'Due today', read: false }],
  workEvents: [{ id: 'e1', action: 'created' }],
  taskSettings: { statuses: [{ label: 'Open' }, { label: 'Done' }] },
  // The server's own fields: the app does not hold them.
  notificationState: { initializedAt: '2026-09-23T01:45:10.367Z', eventsThrough: '2026-12-02T07:00:00.000Z' },
  jobRoles: [{ id: 'ba', name: 'Business Analyst' }],
})

export const statuses = (data: any) => data.items.map((item: any) => `${item.id}:${item.status}`).join(' ')
export const edit = (data: any, id: string, status: string) => ({
  ...data,
  items: data.items.map((item: any) => (item.id === id ? { ...item, status } : item)),
})

export function fakeServer() {
  const server = {
    version: 'v0',
    data: stored() as any,
    saves: 0,
    conflicts: [] as string[],
    /** Every save request: its change set and whether it was sent to outlive the page. */
    requests: [] as { changes: any; keepalive: boolean }[],
    /** How many of the next saves fail on the network, before reaching the server. */
    failNext: 0,
  }
  let tick = 0
  const moveNotificationsOn = (data: any) => ({
    ...data.notificationState,
    eventsThrough: `2026-12-02T07:${String(++tick).padStart(2, '0')}:00.000Z`,
  })
  const keepServerFields = (sent: any, current: any) => ({
    ...sent,
    notifications: current.notifications,
    workEvents: [{ id: `server-${tick + 1}`, action: 'updated' }, ...current.workEvents],
    jobRoles: current.jobRoles,
    notificationState: moveNotificationsOn(current),
  })
  const fetch = (async (url: string, init?: any) => {
    const reply = (status: number, body: any) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url === '/api/store' && !init?.method)
      return reply(200, { configured: true, version: server.version, revision: server.version, data: server.data })
    if (url === '/api/store/sync')
      return reply(200, {
        configured: true,
        version: server.version,
        changes: changesSince(JSON.parse(init.body).versions, server.data),
      })
    if (url === '/api/store/changes' && init.method === 'PATCH') {
      if (server.failNext > 0) {
        server.failNext--
        throw new TypeError('Failed to fetch')
      }
      const body = JSON.parse(init.body)
      assert.ok(isWorkspaceChanges(body.changes))
      server.requests.push({ changes: body.changes, keepalive: init.keepalive === true })
      const behind = body.baseVersion !== server.version
      const clash = behind ? changeConflict(server.data, body.changes) : null
      if (clash) {
        server.conflicts.push(clash)
        return reply(409, { configured: true, refreshRequired: true, error: 'This workspace has newer changes.' })
      }
      const sent = applyWorkspaceChanges(server.data, body.changes)
      server.data = keepServerFields(sent, server.data)
      server.version = `v${++server.saves}`
      return reply(200, {
        configured: true,
        version: server.version,
        updatedAt: 'now',
        ...(behind ? { behind: true } : { adjusted: diffWorkspace(sent, server.data) }),
      })
    }
    return reply(404, {})
  }) as any
  return { server, fetch, moveNotificationsOn }
}

/** What the app shows: it takes merged changes in (dropping fields it does not hold, as normalizeStore does). */
export function fakeScreen(initial: any) {
  const state = { screen: appCopy(initial), conflicts: [] as string[] }
  const window = {
    dispatchEvent: (event: any) => {
      if (event.type === 'workspace-save-conflict') state.conflicts.push(event.detail)
      if (event.type !== WORKSPACE_MERGED) return true
      const merged = mergeWorkspace(event.detail.saved, state.screen, event.detail.data)
      if (merged.ok) state.screen = appCopy(merged.data)
      else {
        event.detail.clash = merged.clash
        event.preventDefault()
      }
      return !event.defaultPrevented
    },
  }
  return { state, window }
}

/** Runs `run` against a fresh fake server, with the workspace loaded, and puts fetch and window back afterwards. */
export async function withFakes(
  run: (fakes: ReturnType<typeof fakeServer> & ReturnType<typeof fakeScreen>) => Promise<void>,
) {
  const realFetch = globalThis.fetch
  const realWindow = (globalThis as any).window
  const server = fakeServer()
  const screen = fakeScreen(server.server.data)
  globalThis.fetch = server.fetch
  ;(globalThis as any).window = screen.window
  try {
    resetCloudSession()
    await loadCloudStore()
    await run({ ...server, ...screen })
  } finally {
    resetCloudSession()
    globalThis.fetch = realFetch
    ;(globalThis as any).window = realWindow
  }
}
