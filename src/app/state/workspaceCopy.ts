/**
 * The copies of the workspace this browser keeps, in IndexedDB:
 * - the workspace copy, which shows the workspace at once on the next start, and while the database cannot be reached;
 * - the pending-edits copy, which keeps edits a save conflict stopped until they are downloaded (useCloudSync).
 *
 * Both were kept in localStorage, which holds about 5 MB for the whole site. Once a workspace grew past that, every edit
 * failed with "Setting the value of … exceeded the quota", even edits the server had already saved. IndexedDB holds
 * far more. Where it cannot be used (some private windows), localStorage is used the same way.
 *
 * A copy saves a wait; it is never the save (except without a database, see `NOT_KEPT_LOCALLY`). Keeping one never
 * throws, and a copy that could not be kept is removed, so an older copy is never shown as the current one. Writes,
 * reads and removals run one at a time, in the order they were asked for: a copy removed at sign-out is never read by
 * the next person to sign in.
 */
import { organizationStorageKey } from '../store'

const DATABASE = 'ba-client-ops-tracker'
const COPIES = 'copies'
// IndexedDB that does not answer is gone without: the copy saves a wait, it must never cause one.
const OPEN_WITHIN = 5_000
const DONE_WITHIN = 20_000

export const workspaceCopyKey = (organizationId?: string) => organizationStorageKey(organizationId)
export const pendingEditsKey = (organizationId?: string) => `${organizationStorageKey(organizationId)}:pending-edits`

/** Shown when there is no database and this browser could not keep a change: its copy is the only one. */
export const NOT_KEPT_LOCALLY =
  'This browser could not keep the latest change: its storage is full or not available. Reloading the page loses it.'

type Done<T> = { ok: true; value: T } | { ok: false }

/** `work`, or `fallback` once `ms` have passed. */
function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>(resolve => {
    timer = setTimeout(() => resolve(fallback), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

let opening: Promise<IDBDatabase | null> | undefined

function database(): Promise<IDBDatabase | null> {
  if (opening) return opening
  const opened = new Promise<IDBDatabase | null>(resolve => {
    if (typeof indexedDB === 'undefined') {
      resolve(null)
      return
    }
    let late = false
    const timer = setTimeout(() => {
      late = true
      resolve(null)
    }, OPEN_WITHIN)
    try {
      const request = indexedDB.open(DATABASE, 1)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(COPIES)) request.result.createObjectStore(COPIES)
      }
      request.onsuccess = () => {
        clearTimeout(timer)
        const db = request.result
        if (late) {
          db.close()
          return
        }
        // A newer version of the app upgrading the database in another tab: let it, and open it again next time.
        db.onversionchange = () => {
          db.close()
          if (opening === opened) opening = undefined
        }
        resolve(db)
      }
      request.onerror = () => {
        clearTimeout(timer)
        resolve(null)
      }
    } catch {
      clearTimeout(timer)
      resolve(null)
    }
  })
  opening = opened
  // Tried again next time when it could not be opened now.
  void opened.then(db => {
    if (!db && opening === opened) opening = undefined
  })
  return opened
}

/** Runs one request in a transaction of its own, and resolves once the transaction has finished. */
async function transact<T>(mode: IDBTransactionMode, ask: (copies: IDBObjectStore) => IDBRequest<T>): Promise<Done<T>> {
  const db = await database()
  if (!db) return { ok: false }
  const done = new Promise<Done<T>>(resolve => {
    try {
      const transaction = db.transaction(COPIES, mode)
      const request = ask(transaction.objectStore(COPIES))
      transaction.oncomplete = () => resolve({ ok: true, value: request.result })
      transaction.onabort = () => resolve({ ok: false })
      transaction.onerror = () => resolve({ ok: false })
    } catch {
      resolve({ ok: false })
    }
  })
  return within(done, DONE_WITHIN, { ok: false })
}

let queue: Promise<unknown> = Promise.resolve()

/** Runs `work` once everything asked for before it has finished. Never rejects: `fallback` if `work` fails. */
function inTurn<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  const turn = queue.then(work).catch(() => fallback)
  queue = turn
  return turn
}

function removeLocal(key: string) {
  try {
    localStorage.removeItem(key)
  } catch {
    /* Not available: nothing is kept there. */
  }
}

async function write(key: string, value: unknown): Promise<boolean> {
  let text = ''
  try {
    text = typeof value === 'string' ? value : JSON.stringify(value) || ''
  } catch {
    /* Cannot be copied: removed below, like any copy that could not be kept. */
  }
  if (text && (await transact('readwrite', copies => copies.put(text, key))).ok) {
    // A copy kept in localStorage (by an older version, or while IndexedDB could not be used) is out of date now.
    removeLocal(key)
    return true
  }
  // Not kept in IndexedDB, so an older copy there must not be shown as the current one. localStorage, if it fits.
  await transact('readwrite', copies => copies.delete(key))
  if (text) {
    try {
      localStorage.setItem(key, text)
      return true
    } catch {
      /* Full, or not available. */
    }
  }
  removeLocal(key)
  return false
}

/** Copies asked for and not yet written. Only the latest one for a key is written. */
const waiting = new Map<string, { value: unknown; kept: Promise<boolean> }>()

/**
 * Keeps `value` (the workspace, or text) as this browser's copy under `key`, after everything asked for before it.
 * Resolves true once it is kept; false if it could not be, and then no older copy is left either. Never rejects.
 */
export function keepCopy(key: string, value: unknown): Promise<boolean> {
  const queued = waiting.get(key)
  if (queued) {
    queued.value = value
    return queued.kept
  }
  const entry = { value, kept: Promise.resolve(false) }
  entry.kept = inTurn(async () => {
    // Removed before its turn came.
    if (waiting.get(key) !== entry) return false
    waiting.delete(key)
    return write(key, entry.value)
  }, false)
  waiting.set(key, entry)
  return entry.kept
}

/** This browser's copy under `key` as text, or '' when there is none. Never rejects. */
export function readCopy(key: string): Promise<string> {
  return inTurn(async () => {
    const kept = await transact('readonly', copies => copies.get(key))
    if (kept.ok && typeof kept.value === 'string') return kept.value
    try {
      return localStorage.getItem(key) || ''
    } catch {
      return ''
    }
  }, '')
}

/** Removes this browser's copy under `key`, and a copy asked for and not yet written. Never rejects. */
export function forgetCopy(key: string): Promise<void> {
  waiting.delete(key)
  removeLocal(key)
  return inTurn(async () => {
    await transact('readwrite', copies => copies.delete(key))
    // Again: localStorage may have been the fallback of a copy written meanwhile.
    removeLocal(key)
  }, undefined)
}

export const keepWorkspaceCopy = (organizationId: string | undefined, store: unknown) =>
  keepCopy(workspaceCopyKey(organizationId), store)

export const readWorkspaceCopy = (organizationId?: string) => readCopy(workspaceCopyKey(organizationId))
