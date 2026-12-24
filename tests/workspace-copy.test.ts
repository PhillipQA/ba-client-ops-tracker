/**
 * What this browser keeps of the workspace (src/app/state/workspaceCopy.ts). With a database: nothing but the edits a
 * save conflict stopped, and the copies older versions left are removed. Without one, a copy in IndexedDB: never
 * throwing, never leaving an older copy to be shown as the current one, and removed at sign-out.
 */
import test from 'node:test'
import assert from 'node:assert/strict'

type Listener = (() => void) | null

class FakeRequest {
  result: unknown
  onsuccess: Listener = null
  onerror: Listener = null
  onupgradeneeded: Listener = null
}

/** Enough of IndexedDB for the copies: one database, one object store, requests that finish a moment later. */
class FakeIndexedDB {
  data = new Map<string, unknown>()
  hasStore = false
  /** A put aborts its transaction, as a full disk does. */
  failWrites = false
  /** IndexedDB cannot be opened, as in some private windows. */
  failOpen = false
  writes: string[] = []
  connections: FakeDatabase[] = []

  open() {
    const request = new FakeRequest()
    setTimeout(() => {
      if (this.failOpen) {
        request.onerror?.()
        return
      }
      const db = new FakeDatabase(this)
      this.connections.push(db)
      request.result = db
      if (!this.hasStore) request.onupgradeneeded?.()
      request.onsuccess?.()
    })
    return request
  }

  /** Another tab opens a newer version: every open connection is asked to close. */
  upgradeElsewhere() {
    for (const db of this.connections) db.onversionchange?.()
    this.connections = []
  }
}

class FakeDatabase {
  onversionchange: Listener = null
  closed = false
  constructor(private readonly idb: FakeIndexedDB) {}
  get objectStoreNames() {
    return { contains: (name: string) => name === 'copies' && this.idb.hasStore }
  }
  createObjectStore() {
    this.idb.hasStore = true
  }
  close() {
    this.closed = true
  }
  transaction() {
    if (this.closed) throw new Error('InvalidStateError: the database connection is closing.')
    return new FakeTransaction(this.idb)
  }
}

class FakeTransaction {
  oncomplete: Listener = null
  onabort: Listener = null
  onerror: Listener = null
  constructor(private readonly idb: FakeIndexedDB) {}
  objectStore() {
    const finish = (work: () => unknown) => {
      const request = new FakeRequest()
      setTimeout(() => {
        try {
          request.result = work()
        } catch {
          this.onerror?.()
          this.onabort?.()
          return
        }
        this.oncomplete?.()
      })
      return request
    }
    const idb = this.idb
    return {
      put: (value: unknown, key: string) =>
        finish(() => {
          if (idb.failWrites) throw new Error('QuotaExceededError')
          idb.data.set(key, value)
          idb.writes.push(key)
        }),
      get: (key: string) => finish(() => idb.data.get(key)),
      delete: (key: string) =>
        finish(() => {
          idb.data.delete(key)
        }),
    }
  }
}

/** localStorage with a browser's quota: everything kept together may not pass `limit` characters. */
class FakeStorage {
  items = new Map<string, string>()
  limit = Number.POSITIVE_INFINITY
  getItem(key: string) {
    return this.items.get(key) ?? null
  }
  setItem(key: string, value: string) {
    let used = 0
    for (const [k, v] of this.items) if (k !== key) used += k.length + v.length
    if (used + key.length + value.length > this.limit)
      throw new DOMException(`Setting the value of '${key}' exceeded the quota.`, 'QuotaExceededError')
    this.items.set(key, String(value))
  }
  removeItem(key: string) {
    this.items.delete(key)
  }
  get length() {
    return this.items.size
  }
  key(index: number) {
    return [...this.items.keys()][index] ?? null
  }
}

const idb = new FakeIndexedDB()
const storage = new FakeStorage()
Object.assign(globalThis, { indexedDB: idb, localStorage: storage })

const copies = await import('../src/app/state/workspaceCopy')
const { forgetBrowserCopies } = await import('../src/app/state/browserCopies')
const {
  forgetWorkspaceCopies,
  keepCopy,
  keepWorkspaceCopy,
  pendingEditsKey,
  readCopy,
  readWorkspaceCopy,
  workspaceCopyKey,
} = copies

const workspace = (label: string, size = 0) => ({ label, items: [{ id: 't1', notes: 'x'.repeat(size) }] })

test.afterEach(() => {
  idb.failWrites = false
  idb.failOpen = false
  storage.limit = Number.POSITIVE_INFINITY
})

test('a workspace past what localStorage holds is kept in IndexedDB, and the localStorage copy is removed', async () => {
  const key = workspaceCopyKey('org-big')
  storage.setItem(key, JSON.stringify(workspace('from before')))
  storage.limit = 200

  assert.equal(await keepWorkspaceCopy('org-big', workspace('grown', 5_000)), true)

  assert.equal(idb.data.get(key), JSON.stringify(workspace('grown', 5_000)))
  assert.equal(storage.getItem(key), null)
  assert.equal(await readWorkspaceCopy('org-big'), JSON.stringify(workspace('grown', 5_000)))
})

test('a copy kept in localStorage before is still read until a newer one is kept', async () => {
  storage.setItem(workspaceCopyKey('org-old'), JSON.stringify(workspace('from before')))
  assert.equal(await readWorkspaceCopy('org-old'), JSON.stringify(workspace('from before')))
})

test('quick edits write the copy once, with the latest workspace', async () => {
  const key = workspaceCopyKey('org-quick')
  const kept = [
    keepWorkspaceCopy('org-quick', workspace('first')),
    keepWorkspaceCopy('org-quick', workspace('second')),
    keepWorkspaceCopy('org-quick', workspace('third')),
  ]
  assert.deepEqual(await Promise.all(kept), [true, true, true])
  assert.equal(idb.writes.filter(written => written === key).length, 1)
  assert.equal(await readWorkspaceCopy('org-quick'), JSON.stringify(workspace('third')))
})

test('a read waits for the copy asked for before it', async () => {
  void keepWorkspaceCopy('org-order', workspace('just edited'))
  assert.equal(await readWorkspaceCopy('org-order'), JSON.stringify(workspace('just edited')))
})

test('a copy that cannot be kept never throws, and leaves no older copy to be shown as current', async () => {
  const key = workspaceCopyKey('org-full')
  assert.equal(await keepWorkspaceCopy('org-full', workspace('older')), true)
  storage.setItem(key, JSON.stringify(workspace('older')))
  idb.failWrites = true
  storage.limit = 100

  assert.equal(await keepWorkspaceCopy('org-full', workspace('newer', 5_000)), false)

  assert.equal(idb.data.has(key), false)
  assert.equal(storage.getItem(key), null)
  assert.equal(await readWorkspaceCopy('org-full'), '')
})

test('where IndexedDB cannot be used, localStorage is used the same way', async () => {
  idb.failOpen = true
  // Another tab upgrading the database closes this one's connection, so the next copy opens it again (and fails).
  idb.upgradeElsewhere()
  const key = workspaceCopyKey('org-private')

  assert.equal(await keepWorkspaceCopy('org-private', workspace('small')), true)
  assert.equal(storage.getItem(key), JSON.stringify(workspace('small')))
  assert.equal(await readWorkspaceCopy('org-private'), JSON.stringify(workspace('small')))

  storage.limit = 300
  assert.equal(await keepWorkspaceCopy('org-private', workspace('grown', 5_000)), false)
  assert.equal(storage.getItem(key), null)
  assert.equal(await readWorkspaceCopy('org-private'), '')
})

test('signing out removes the workspace copy, even one asked for a moment before, and keeps pending edits', async () => {
  const user = { id: 'u1', organizationId: 'org-shared' }
  const key = workspaceCopyKey('org-shared')
  assert.equal(await keepWorkspaceCopy('org-shared', workspace('saved earlier')), true)
  assert.equal(await keepCopy(pendingEditsKey('org-shared'), '{"unsaved":true}'), true)
  const late = keepWorkspaceCopy('org-shared', workspace('last edit'))

  forgetBrowserCopies(user)

  assert.equal(await late, false)
  assert.equal(await readWorkspaceCopy('org-shared'), '')
  assert.equal(idb.data.has(key), false)
  assert.equal(storage.getItem(key), null)
  assert.equal(await readCopy(pendingEditsKey('org-shared')), '{"unsaved":true}')
})

test('copies older versions left are removed, for every account; pending edits and settings stay', async () => {
  storage.items.clear()
  const stay = { [pendingEditsKey('org-one')]: '{"unsaved":true}', 'ba.tracker.expanded': '1' }
  for (const [key, value] of Object.entries(stay)) storage.setItem(key, value)
  for (const key of [workspaceCopyKey('org-one'), workspaceCopyKey('org-two'), workspaceCopyKey()])
    storage.setItem(key, JSON.stringify(workspace('from an older version')))
  storage.setItem('ba-client-ops-tracker-v1', '{}')
  assert.equal(await keepCopy(workspaceCopyKey('org-one'), workspace('kept without a database')), true)

  await forgetWorkspaceCopies('org-one')

  assert.deepEqual(Object.fromEntries(storage.items), stay)
  assert.equal(idb.data.has(workspaceCopyKey('org-one')), false)
})

test('only a server without a database has the workspace kept in this browser', async () => {
  const { readdir, readFile } = await import('node:fs/promises')
  const root = new URL('../src/', import.meta.url)
  const users: string[] = []
  for (const file of await readdir(root, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue
    if (/\bkeepWorkspaceCopy\(/.test(await readFile(new URL(file, root), 'utf8')))
      users.push(file.replaceAll('\\', '/'))
  }
  assert.deepEqual(users, ['app/state/useWorkspaceSave.ts'])
  const save = await readFile(new URL('app/state/useWorkspaceSave.ts', root), 'utf8')
  assert.match(save, /keepBrowserCopy = \(next: Store\) => \{\s+if \(cloudStatus !== 'local'\) return/)
})

test('the workspace copies are written only through workspaceCopy.ts', async () => {
  const { readdir, readFile } = await import('node:fs/promises')
  const root = new URL('../src/', import.meta.url)
  const users: string[] = []
  for (const file of await readdir(root, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue
    const text = await readFile(new URL(file, root), 'utf8')
    if (/organizationStorageKey|:pending-edits/.test(text)) users.push(file.replaceAll('\\', '/'))
  }
  assert.deepEqual(users.sort(), ['app/state/workspaceCopy.ts', 'app/store.ts'])
})
