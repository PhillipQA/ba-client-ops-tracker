import { setBusinessTimeZone } from '../shared/businessDate'
import {
  applyWorkspaceChanges,
  diffWorkspace,
  hasChanges,
  isWorkspaceChanges,
  type WorkspaceChanges,
  workspaceVersions,
} from '../shared/workspaceChanges'
import { browserChanges, withServerFields } from '../shared/workspaceOwnership'
import { type ClashChoice, chooseForClash, clashSides } from './conflictChoice'
import { mergeWorkspace } from './workspaceMerge'
export type CloudStorageStatus = 'checking' | 'local' | 'saving' | 'synced' | 'error'

export type CloudLoadResult<T> = {
  configured: boolean
  data: T | null
  updatedAt?: string
  version?: string
  timeZone?: string
  unchanged?: boolean
}

export type ExternalInquiryLoadResult<T> = {
  configured: boolean
  items: T[]
  updatedAt?: string
}

export async function loadDiscordInquiries<T>(): Promise<ExternalInquiryLoadResult<T>> {
  const response = await fetch('/api/integrations/discord/inquiries', { credentials: 'same-origin' })
  const body = await response.json().catch(() => ({}))
  if (response.status === 503) return { configured: false, items: [] }
  if (!response.ok) throw new Error(body.error || 'Could not load Discord inquiries.')
  return {
    configured: Boolean(body.configured),
    items: Array.isArray(body.items) ? (body.items as T[]) : [],
    updatedAt: body.updatedAt,
  }
}

let saveQueue: Promise<unknown> = Promise.resolve()
let baseVersion: string | undefined
let loadedRevision: string | undefined
let generation = 0
let session = 0
let conflict = false
let saveError: Error | undefined
let pendingSnapshot: unknown
/** The workspace as the server holds it at baseVersion (as far as this browser knows). */
let serverData: unknown
/** The server copy this browser's own data was last brought up to date with: queued saves are changes from it. */
let localBase: unknown
/** Saves send only what changed (PATCH /api/store/changes) until a server without it answers; then the whole copy. */
let changeSaves = true
/** Loads send this copy's record versions and get back only what differs (POST /api/store/sync), likewise. */
let deltaLoads = true
/** A save stopped by a clash the person can settle record by record (see resolveSaveClash). */
let pendingClash: { parent: unknown; data: unknown; theirs: unknown; clash: string } | undefined

type SaveResult = { configured: boolean; updatedAt?: string }
/**
 * Quick edits are saved together (scheduleCloudStoreSave): a save goes out SAVE_DELAY_MS after the last edit, and at
 * most SAVE_MAX_WAIT_MS after the first, so steady typing still saves. Fewer saves means fewer chances for two of them
 * to overlap, and less work for the database when many people edit.
 */
export const SAVE_DELAY_MS = 1000
export const SAVE_MAX_WAIT_MS = 5000
/** The edits waiting to go out together: the latest copy (it holds the earlier edits too) and what it was built on. */
let waiting:
  | {
      data: unknown
      base: () => unknown
      session: number
      since: number
      timer: ReturnType<typeof setTimeout> | undefined
      waiters: { resolve: (result: SaveResult) => void; reject: (error: unknown) => void }[]
      keepalive: boolean
    }
  | undefined
/** A keepalive request's body may be at most 64 KB; larger saves go out as ordinary requests. */
const KEEPALIVE_LIMIT = 60_000
/**
 * The latest save handed to the queue, until it is done. A copy made meanwhile is built on it: the app already shows
 * its edits. So the next save is merged from its copy once it is saved (or from what it was built on, if it failed),
 * and two quick changes to the same field are not mistaken for a clash with this browser's own earlier save.
 */
type QueuedSave = { snapshot: unknown; base: () => unknown; saved: boolean }
let lastQueued: QueuedSave | undefined

/** What a copy made now is built on, worked out when its save starts (see lastQueued). */
function currentBase(): () => unknown {
  const before = lastQueued
  const known = localBase
  return () => (before ? (before.saved ? before.snapshot : before.base()) : known)
}
/**
 * Fired when a save merged changes saved elsewhere: the app takes them into what it shows. When it cannot (the person
 * changed the same field meanwhile), it cancels the event and names the field in `clash`.
 */
export const WORKSPACE_MERGED = 'workspace-merged'
export type WorkspaceMerged = { saved: unknown; data: unknown; clash?: string }
export function pendingCloudEdits<T>(): T | undefined {
  return pendingSnapshot === undefined ? undefined : (structuredClone(pendingSnapshot) as T)
}

export function resetCloudSession() {
  dropWaitingSave(new Error('The workspace session changed. This save was cancelled.'))
  session += 1
  generation += 1
  baseVersion = undefined
  loadedRevision = undefined
  conflict = false
  saveError = undefined
  pendingSnapshot = undefined
  serverData = undefined
  localBase = undefined
  changeSaves = true
  deltaLoads = true
  pendingClash = undefined
  lastQueued = undefined
  saveQueue = Promise.resolve()
}

/**
 * The server's workspace now. With a server copy already here, only the records that differ from it come down
 * (Phase 4B delta load); otherwise, or with a server that has no such route, the whole workspace.
 */
async function fetchWorkspace(signal?: AbortSignal): Promise<{ response: Response; body: any }> {
  if (deltaLoads && serverData && typeof serverData === 'object') {
    const known = serverData
    const response = await fetch('/api/store/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      signal,
      body: JSON.stringify({ versions: workspaceVersions(known) }),
    })
    if (response.status === 404 || response.status === 405) deltaLoads = false
    else {
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !isWorkspaceChanges(body.changes)) return { response, body }
      return { response, body: { ...body, data: applyWorkspaceChanges(known, body.changes) } }
    }
  }
  const response = await fetch('/api/store', { credentials: 'same-origin', signal })
  return { response, body: await response.json().catch(() => ({})) }
}

/**
 * The server says it runs without a database. Only its own answer counts: a host answers 503 too while the app restarts
 * (a deploy, say), and taking that for "no database" would keep edits in this browser instead of saving them.
 */
const noDatabase = (response: Response, body: any) => response.status === 503 && body?.configured === false

/** Why the database could not be reached or refused, for the person: browsers only say "Failed to fetch". */
export function databaseProblem(error: unknown, fallback: string) {
  if (!(error instanceof Error) || !error.message) return fallback
  return error.name === 'TypeError' && /fetch|network|load failed/i.test(error.message)
    ? 'The server could not be reached. Check your internet connection.'
    : error.message
}

export async function loadCloudStore<T>(
  options: { recover?: boolean; onlyIfChanged?: boolean; signal?: AbortSignal } = {},
): Promise<CloudLoadResult<T>> {
  if (options.recover) {
    // Reloading after a conflict: the edits still waiting are in the downloaded copy (pendingCloudEdits), not saved.
    dropWaitingSave(saveError || new Error('The latest workspace was reloaded. Reapply your edits.'))
    await saveQueue.catch(() => undefined)
  } else {
    // A refresh would replace what is on screen: edits still waiting are saved first.
    flushCloudSaves()
    await saveQueue
    if (saveError) throw saveError
  }
  const started = generation,
    activeSession = session
  const assertCurrent = () => {
    options.signal?.throwIfAborted()
    if (started !== generation || activeSession !== session)
      throw new Error('The workspace changed during refresh. Retry after saving.')
  }
  assertCurrent()
  if (options.onlyIfChanged) {
    const response = await fetch('/api/store/revision', { credentials: 'same-origin', signal: options.signal })
    const revision = await response.json().catch(() => ({}))
    assertCurrent()
    if (noDatabase(response, revision)) return { configured: false, data: null }
    if (!response.ok) throw new Error(revision.error || 'Could not check the cloud workspace.')
    if (loadedRevision && revision.revision === loadedRevision)
      return { configured: true, data: null, unchanged: true, updatedAt: revision.updatedAt }
  }
  assertCurrent()
  const { response, body } = await fetchWorkspace(options.signal)
  assertCurrent()
  if (noDatabase(response, body)) return { configured: false, data: null }
  if (!response.ok) throw new Error(body.error || 'Could not load the cloud database.')
  baseVersion = body.version
  loadedRevision = body.revision
  conflict = false
  pendingClash = undefined
  saveError = undefined
  pendingSnapshot = undefined
  serverData = body.data ?? null
  localBase = serverData
  lastQueued = undefined
  saveQueue = Promise.resolve()
  setBusinessTimeZone(body.timeZone)
  return {
    configured: Boolean(body.configured),
    data: (body.data ?? null) as T | null,
    updatedAt: body.updatedAt,
    version: body.version,
    timeZone: body.timeZone,
  }
}

/** The latest workspace on the server, without touching the save queue. */
async function fetchLatest() {
  const { response, body } = await fetchWorkspace()
  if (!response.ok) throw new Error(body.error || 'Could not load the latest workspace.')
  return { data: (body.data ?? null) as unknown, version: String(body.version || '') }
}

const MERGE_TRIES = 3

/**
 * Saves one queued snapshot. `parent` is the server copy the snapshot was made from: when the server has moved on
 * since (another person, another tab, a capture), the snapshot's own changes are merged onto the server's latest
 * (see workspaceMerge). Only a real clash is refused, as before.
 */
async function saveCloudStoreNow<T>(data: T, activeSession: number, parent: unknown, keepalive = false) {
  if (activeSession !== session) throw new Error('The workspace session changed. This save was cancelled.')
  if (conflict) throw saveError || new Error('Reload the latest workspace before saving.')
  if (!baseVersion) throw new Error('Load the cloud workspace before saving.')
  let payload: unknown = data
  for (let attempt = 0; ; attempt++) {
    if (parent !== undefined && serverData !== undefined && parent !== serverData) {
      const merged = mergeWorkspace<unknown>(parent, data, serverData)
      if (!merged.ok) {
        conflict = true
        pendingClash = { parent, data, theirs: serverData, clash: merged.clash }
        throw new Error(
          `This workspace has newer changes to the same record (${merged.clash}). Your edits are retained locally. Download them and reload the latest workspace before reapplying your change.`,
        )
      }
      // Nothing came from elsewhere (an earlier save of this browser was simply ahead): the snapshot as it is.
      payload = JSON.stringify(merged.data) === JSON.stringify(data) ? data : merged.data
    }
    // The server's own fields (notifications, work history, job roles, fields this app does not hold…) go as the
    // server has them: they are never this browser's edit, so they are never sent and never stop a save.
    payload = withServerFields(payload, serverData)
    // Only what changed since the server copy goes over the wire; the server lays it on the workspace and saves the
    // changed records. Without a server copy to compare with, or with a server that has no such route, the whole copy.
    const changes = changeSaves && serverData ? browserChanges(diffWorkspace(serverData, payload)) : null
    // Nothing of this browser's to save (an edit undone before it went out, say): no request. It is handled as a save
    // that changed nothing, so anything that came from elsewhere is still shown.
    const { ok, status, body } =
      changes && !hasChanges(changes)
        ? { ok: true, status: 200, body: { configured: true, version: baseVersion } as any }
        : await send(changes, payload, keepalive)
    if (activeSession !== session) throw new Error('The workspace session changed during saving.')
    if (changes && (status === 404 || status === 405)) {
      changeSaves = false
      attempt--
      continue
    }
    if (ok) {
      // Taken onto newer changes from elsewhere that this copy lacks: keep the old version, so a later whole-copy save
      // cannot overwrite them (it is refused and merged), and the next refresh brings them in.
      if (!body.behind) baseVersion = body.version
      // What the server made of this save (dates, assignees, server-kept fields…), so the next save compares with what
      // the server really holds.
      const stored =
        !body.behind && isWorkspaceChanges(body.adjusted) && hasChanges(body.adjusted)
          ? applyWorkspaceChanges(payload, body.adjusted)
          : payload
      serverData = payload
      // Saves may merge server activity. Check once on the next active-tab refresh.
      loadedRevision = undefined
      saveError = undefined
      if (pendingSnapshot === data) pendingSnapshot = undefined
      localBase = payload
      if (stored !== data && typeof window !== 'undefined') {
        // Changes saved elsewhere came in with this save, or the server adjusted what was saved: the app shows them
        // too, and builds on them from now on.
        const merged = new CustomEvent<WorkspaceMerged>(WORKSPACE_MERGED, {
          detail: { saved: data, data: stored },
          cancelable: true,
        })
        window.dispatchEvent(merged)
        if (!merged.defaultPrevented) {
          serverData = stored
          localBase = stored
        } else if (payload !== data) {
          // The app could not take them in: the person changed the same field while this was saving. Saving what is on
          // screen next would undo the changes from elsewhere, so saving stops and the person chooses, as with a clash.
          conflict = true
          throw new Error(
            `Your earlier change was saved, but someone else changed the same record you are editing now (${merged.detail.clash || 'workspace'}). Your newer edits are retained locally. Download them and reload the latest workspace before reapplying them.`,
          )
        }
        // Otherwise only the server's own adjustments could not be shown yet; they come with the next refresh.
      }
      return { configured: true as const, updatedAt: body.updatedAt as string | undefined }
    }
    // Saved elsewhere since: fetch the latest and merge onto it, a few times at most.
    if (status === 409 && body.refreshRequired && attempt < MERGE_TRIES && parent !== undefined) {
      const latest = await fetchLatest()
      if (activeSession !== session) throw new Error('The workspace session changed during saving.')
      serverData = latest.data
      baseVersion = latest.version
      continue
    }
    const error = new Error(body.error || 'Could not save to the cloud database.')
    if (status === 409) {
      conflict = true
    }
    throw error
  }
}

/** Sends one save: the change set, or the whole copy (no change set, or a server without the route). */
async function send(changes: WorkspaceChanges | null, payload: unknown, keepalive: boolean) {
  const text = JSON.stringify(changes ? { changes, baseVersion } : { data: payload, baseVersion })
  const request = (outlivePage: boolean) =>
    fetch(changes ? '/api/store/changes' : '/api/store', {
      method: changes ? 'PATCH' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: text,
      // Saved as the page is left: the request carries on after it closes.
      ...(outlivePage ? { keepalive: true } : {}),
    })
  const outlivePage = keepalive && new TextEncoder().encode(text).length <= KEEPALIVE_LIMIT
  let response: Response
  try {
    response = await request(outlivePage)
  } catch (error) {
    // The browser refused a keepalive request (too many at once): an ordinary one.
    if (!outlivePage) throw error
    response = await request(false)
  }
  return { ok: response.ok, status: response.status, body: await response.json().catch(() => ({})) }
}

/** Puts a snapshot in the save queue, after the saves already in it. `base`: what it was built on. */
function enqueue(snapshot: unknown, base: () => unknown, activeSession: number, keepalive = false) {
  const entry: QueuedSave = { snapshot, base, saved: false }
  lastQueued = entry
  saveQueue = saveQueue
    .catch(() => undefined)
    .then(() => saveCloudStoreNow(snapshot, activeSession, base(), keepalive))
    .then(
      result => {
        entry.saved = true
        if (lastQueued === entry) lastQueued = undefined
        return result
      },
      error => {
        if (lastQueued === entry) lastQueued = undefined
        throw error
      },
    )
    .catch(error => {
      if (activeSession === session) {
        saveError = error
        if (conflict) {
          // Saving has stopped: edits still waiting would only fail, or be saved after the person settles the conflict
          // from a copy that lacks the outcome. They stay on screen and in the downloadable copy.
          dropWaitingSave(error)
          window.dispatchEvent(new CustomEvent('workspace-save-conflict', { detail: error.message }))
        }
      }
      throw error
    })
  return saveQueue as Promise<SaveResult>
}

/** Saves this copy now, after the edits still waiting (so saves keep the order the edits were made in). */
export function queueCloudStoreSave<T>(data: T) {
  flushCloudSaves()
  generation += 1
  const activeSession = session
  // Capture the snapshot now; subsequent editor mutations must not alter queued writes.
  const snapshot = structuredClone(data)
  // What the app's data was built on when this was queued; saves queued before a merge reached the app still merge.
  const base = currentBase()
  pendingSnapshot = snapshot
  return enqueue(snapshot, base, activeSession)
}

/**
 * Saves this copy a moment from now, together with any other edits made meanwhile (see SAVE_DELAY_MS). The latest copy
 * holds the earlier edits too, so it alone is sent. Resolves when it is saved, like queueCloudStoreSave.
 */
export function scheduleCloudStoreSave<T>(
  data: T,
  timing: { delay: number; maxWait: number } = { delay: SAVE_DELAY_MS, maxWait: SAVE_MAX_WAIT_MS },
): Promise<SaveResult> {
  // Saving has stopped: fail now, as before, so the Save conflict box keeps the latest copy.
  if (conflict) return queueCloudStoreSave(data)
  generation += 1
  const now = Date.now()
  const snapshot = structuredClone(data)
  pendingSnapshot = snapshot
  if (waiting && waiting.session !== session) dropWaitingSave(new Error('The workspace session changed.'))
  const base = currentBase()
  waiting ??= { data: snapshot, base, session, since: now, timer: undefined, waiters: [], keepalive: false }
  const due = waiting
  // Like a queued save: built on what the app had now.
  due.data = snapshot
  due.base = base
  clearTimeout(due.timer)
  due.timer = setTimeout(flushCloudSaves, Math.max(0, Math.min(timing.delay, due.since + timing.maxWait - now)))
  return new Promise<SaveResult>((resolve, reject) => due.waiters.push({ resolve, reject }))
}

/** Sends the edits waiting to be saved together, now: before any other save or load, and as the page is left. */
export function flushCloudSaves() {
  const due = waiting
  if (!due) return
  waiting = undefined
  clearTimeout(due.timer)
  if (due.session !== session) {
    for (const waiter of due.waiters)
      waiter.reject(new Error('The workspace session changed. This save was cancelled.'))
    return
  }
  enqueue(due.data, due.base, due.session, due.keepalive).then(
    result => {
      for (const waiter of due.waiters) waiter.resolve(result)
    },
    error => {
      for (const waiter of due.waiters) waiter.reject(error)
    },
  )
}

/** The page is being hidden or left: the edits still waiting go out now, as a request that outlives the page. */
export function saveBeforeLeaving() {
  if (!waiting) return
  waiting.keepalive = true
  flushCloudSaves()
}

/**
 * The last save failed and its edits are only on this page: leaving loses them, since the database is the only copy.
 * Not after a save conflict, whose edits are kept for download.
 */
export function hasUnsavedEdits() {
  return Boolean(saveError) && pendingSnapshot !== undefined && !conflict
}

/** Forgets the edits waiting to be saved (signing out, reloading after a conflict); their saves fail with `error`. */
function dropWaitingSave(error: unknown) {
  const due = waiting
  if (!due) return
  waiting = undefined
  clearTimeout(due.timer)
  for (const waiter of due.waiters) waiter.reject(error)
}

export async function waitForCloudSaves() {
  flushCloudSaves()
  await saveQueue
  if (saveError) throw saveError
}

/** The record a stopped save clashed on, both versions of it, for the person to choose between; undefined if none. */
export function saveClash() {
  if (!pendingClash || !conflict) return undefined
  return clashSides(pendingClash.data, pendingClash.theirs, pendingClash.clash)
}

/**
 * Settles the clash that stopped saving, for the one record it is about: `mine` keeps this browser's version of it,
 * `theirs` takes the other one. Everything else is merged as usual. When another record clashes too, it is returned
 * for the next choice; otherwise the app is given the merged workspace and it is saved.
 */
export async function resolveSaveClash<T>(choice: ClashChoice) {
  if (!pendingClash || !conflict) throw new Error('There is no save conflict to settle.')
  const { data, theirs } = pendingClash
  const chosen = chooseForClash(pendingClash.parent, pendingClash.data, theirs, pendingClash.clash, choice)
  const merged = mergeWorkspace<unknown>(chosen.base, chosen.mine, theirs)
  if (!merged.ok) {
    pendingClash = { parent: chosen.base, data: chosen.mine, theirs, clash: merged.clash }
    return { done: false as const, next: saveClash() }
  }
  if (typeof window !== 'undefined') {
    const shown = new CustomEvent<WorkspaceMerged>(WORKSPACE_MERGED, {
      detail: { saved: data, data: merged.data },
      cancelable: true,
    })
    window.dispatchEvent(shown)
    if (shown.defaultPrevented) {
      pendingClash = { parent: chosen.base, data: chosen.mine, theirs, clash: shown.detail.clash || pendingClash.clash }
      return { done: false as const, next: saveClash() }
    }
  }
  // The merged workspace is built on the server copy as it is now, and saved from it.
  pendingClash = undefined
  conflict = false
  saveError = undefined
  localBase = theirs
  const saved = await queueCloudStoreSave(merged.data as T)
  return { done: true as const, saved }
}
