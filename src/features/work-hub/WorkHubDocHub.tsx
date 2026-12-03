// Work Hub › DocHub: every DocHub document the person can see (Active and Archive), uploading a new one, and the
// documents in the company DocHub account that are not tracked here yet, which anyone can start tracking.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ChevronLeft, ChevronRight, ExternalLink, FolderOpen, RefreshCw, Upload } from 'lucide-react'
import type { Client, Project, UserAccount, WorkItem } from '../../shared/types'
import ClientSelect from '../../shared/ui/SearchSelect'
import { niceDate } from '../../shared/dates'
import { useVisiblePolling } from '../../app/useVisiblePolling'
import { DocHubDetails } from '../documents/DocHubPanel'
import { docHubLabels, dochubRequest, isArchivedDocHubStatus, type DocHubDocument } from '../documents/dochub'
import { docHubKindLabel, filterHubDocs, isDocHubKind, signerCount } from '../documents/docHubWork'
import { DocHubTrackDialog, DocHubUploadDialog, type UntrackedDocument } from './DocHubDialogs'
import './workHubDocHub.css'

const PAGE_SIZE = 10
const updated = () => window.dispatchEvent(new Event('dochub-updated'))
const day = (value?: string) => (value ? niceDate(value.slice(0, 10)) : '—')

export default function WorkHubDocHub({
  clients,
  projects,
  tasks,
  currentUser,
  canUpload,
  canCreateTasks,
  onOpenTask,
  onTaskCreated,
}: {
  clients: Client[]
  projects: Project[]
  tasks: WorkItem[]
  currentUser: UserAccount
  /** Document Creation write access: upload and track. */
  canUpload: boolean
  /** Task write access: make a new task or subtask for a document. */
  canCreateTasks: boolean
  onOpenTask?: (id: string) => void
  onTaskCreated: () => Promise<void>
}) {
  const [status, setStatus] = useState<{ enabled: boolean } | null>(null),
    [statusError, setStatusError] = useState(''),
    [docs, setDocs] = useState<DocHubDocument[]>([]),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [view, setView] = useState<'active' | 'archive'>('active'),
    [search, setSearch] = useState(''),
    [mineOnly, setMineOnly] = useState(false),
    [clientId, setClientId] = useState(''),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState<DocHubDocument | null>(null),
    [busy, setBusy] = useState(''),
    [uploading, setUploading] = useState(false)
  const [untracked, setUntracked] = useState<UntrackedDocument[]>([]),
    [untrackedError, setUntrackedError] = useState(''),
    [checking, setChecking] = useState(false),
    [tracking, setTracking] = useState<UntrackedDocument | null>(null)
  const revision = useRef<string | undefined>(undefined)
  const enabled = Boolean(status?.enabled)
  const scope = useMemo(() => ({ items: tasks, clients, projects }), [tasks, clients, projects])

  const load = async (signal?: AbortSignal) => {
    try {
      const result = await dochubRequest('/api/dochub/documents', 'GET', undefined, signal)
      if (signal?.aborted) return
      setDocs(result.documents)
      revision.current = result.revision
      setSelected(current =>
        current ? (result.documents as DocHubDocument[]).find(doc => doc.id === current.id) || null : null,
      )
      setError('')
    } catch (e) {
      if (!signal?.aborted) setError((e as Error).message)
    } finally {
      if (!signal?.aborted) setLoaded(true)
    }
  }
  const loadUntracked = async (fresh = false, signal?: AbortSignal) => {
    setChecking(true)
    try {
      const result = await dochubRequest(`/api/dochub/untracked${fresh ? '?fresh=1' : ''}`, 'GET', undefined, signal)
      if (signal?.aborted) return
      setUntracked(result.documents || [])
      setUntrackedError('')
    } catch (e) {
      if (!signal?.aborted) setUntrackedError((e as Error).message)
    } finally {
      if (!signal?.aborted) setChecking(false)
    }
  }
  useEffect(() => {
    const controller = new AbortController()
    dochubRequest('/api/dochub/status', 'GET', undefined, controller.signal)
      .then(result => {
        setStatus(result)
        if (result.enabled) {
          void load(controller.signal)
          void loadUntracked(false, controller.signal)
        }
      })
      .catch(e => {
        if (!controller.signal.aborted) setStatusError((e as Error).message)
      })
    return () => controller.abort()
    // Loaded once when the tab opens; the polling below keeps it current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Like the Document Creation list: a light check every 2 minutes, the full list only after a change.
  useVisiblePolling(
    async signal => {
      if (view === 'active') await dochubRequest('/api/dochub/sync', 'POST', undefined, signal)
      if (signal.aborted) return
      const next = await dochubRequest('/api/dochub/revision', 'GET', undefined, signal)
      if (signal.aborted) return
      if (next.revision !== revision.current) await load(signal)
    },
    { enabled, interval: 2 * 60_000, immediate: false, scope: `work-hub-dochub:${view}`, events: ['dochub-updated'] },
  )

  const names = (doc: DocHubDocument) => [
    clients.find(client => client.id === doc.clientId)?.name,
    projects.find(project => project.id === doc.projectId)?.name,
    tasks.find(task => task.id === doc.taskId)?.title,
    doc.docHubOwner,
  ]
  const filter = { search, mineOnly, clientId, userId: currentUser.id, isArchived: isArchivedDocHubStatus, names }
  const activeCount = filterHubDocs(docs, { ...filter, view: 'active', search: '' }).length,
    archiveCount = filterHubDocs(docs, { ...filter, view: 'archive', search: '' }).length
  const shown = filterHubDocs(docs, { ...filter, view })
  const pages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE))
  useEffect(() => {
    setPage(current => Math.min(current, pages))
  }, [pages])
  const paged = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const docClients = clients.filter(client => docs.some(doc => doc.clientId === client.id))

  const refreshOne = async (id: string) => {
    setBusy(id)
    try {
      await dochubRequest(`/api/dochub/documents/${id}/refresh`, 'POST')
      await load()
      updated()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  const removed = (message: string) => {
    setSelected(null)
    setNotice(message)
    void load()
    void loadUntracked()
  }

  if (statusError)
    return (
      <p className="dochub-hub-message" role="alert">
        {statusError}
      </p>
    )
  if (!status) return <p className="dochub-hub-message">Loading DocHub…</p>
  if (!enabled)
    return (
      <div className="dochub-hub-message">
        <strong>DocHub is not set up yet.</strong>
        <p>Ask your account Administrator to add and turn on the company DocHub account in Settings.</p>
      </div>
    )
  return (
    <section className="dochub-hub" aria-label="DocHub documents">
      <div className="dochub-hub-toolbar">
        <div className="dochub-history-tabs" role="tablist" aria-label="DocHub folders">
          {(
            [
              ['active', 'Active', activeCount, FolderOpen],
              ['archive', 'Archive', archiveCount, Archive],
            ] as const
          ).map(([id, label, count, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              className={view === id ? 'active' : ''}
              onClick={() => {
                setView(id)
                setPage(1)
              }}
            >
              <Icon size={16} /> {label} <span>{count}</span>
            </button>
          ))}
        </div>
        <input
          type="search"
          className="dochub-hub-search"
          aria-label="Search documents"
          placeholder="Search: title, client, project, task, signer…"
          value={search}
          onChange={event => {
            setSearch(event.target.value)
            setPage(1)
          }}
        />
        <label className="dochub-hub-filter">
          Show
          <select
            value={mineOnly ? 'mine' : 'all'}
            onChange={event => {
              setMineOnly(event.target.value === 'mine')
              setPage(1)
            }}
          >
            <option value="all">Everyone I can see</option>
            <option value="mine">Sent or tracked by me</option>
          </select>
        </label>
        <div className="dochub-hub-client">
          <ClientSelect
            clients={docClients}
            value={clientId}
            onChange={value => {
              setClientId(value)
              setPage(1)
            }}
            extra={[{ value: '', label: 'All clients' }]}
            placeholder="All clients"
            aria-label="Client"
          />
        </div>
        {canUpload && (
          <button type="button" className="primary" onClick={() => setUploading(true)}>
            <Upload size={15} /> Upload to DocHub
          </button>
        )}
      </div>
      {error && (
        <p className="dochub-hub-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="dochub-notify-success" role="status">
          {notice}
        </p>
      )}
      {loaded && !paged.length && !error ? (
        <div className="dochub-history-empty">
          {search || mineOnly || clientId
            ? 'No document matches these filters.'
            : view === 'archive'
              ? 'Archive is empty. Signed, voided and finished documents move here by themselves.'
              : 'No active documents. Uploaded and tracked documents appear here while they are out for signature.'}
        </div>
      ) : (
        <div
          className="dochub-hub-table"
          role="table"
          aria-label={view === 'archive' ? 'Archived documents' : 'Active documents'}
        >
          <div className="dochub-hub-row dochub-hub-head" role="row">
            {['Document', 'Linked to', 'Status', 'Signers', 'Sent', 'Follow-up'].map(label => (
              <span key={label} role="columnheader">
                {label}
              </span>
            ))}
          </div>
          {paged.map(doc => {
            const task = tasks.find(item => item.id === doc.taskId),
              parent = task?.parentTaskId ? tasks.find(item => item.id === task.parentTaskId) : undefined,
              place = [
                clients.find(client => client.id === doc.clientId)?.name,
                projects.find(project => project.id === doc.projectId)?.name,
              ].filter(Boolean),
              count = signerCount(doc),
              archived = isArchivedDocHubStatus(doc.status)
            return (
              <div className={`dochub-hub-row${archived ? ' archived' : ''}`} role="row" key={doc.id}>
                <div role="cell" data-label="Document" className="dochub-hub-doc">
                  <span className="dochub-kind">{isDocHubKind(doc.kind) ? docHubKindLabel[doc.kind] : doc.kind}</span>
                  <button type="button" className="dochub-row-title" title={doc.title} onClick={() => setSelected(doc)}>
                    {doc.title}
                  </button>
                  {doc.documentUrl && doc.status !== 'MISSING' && (
                    <a href={doc.documentUrl} target="_blank" rel="noopener noreferrer">
                      <ExternalLink size={12} /> Open in DocHub
                    </a>
                  )}
                </div>
                <div role="cell" data-label="Linked to" className="dochub-hub-link">
                  <span>{place.join(' › ') || '—'}</span>
                  {task && (
                    <small>
                      {task.title}
                      {parent ? ` (subtask of ${parent.title})` : ''}
                      {onOpenTask && (
                        <>
                          {' · '}
                          <button type="button" className="link-button" onClick={() => onOpenTask(task.id)}>
                            Open task
                          </button>
                        </>
                      )}
                    </small>
                  )}
                </div>
                <div role="cell" data-label="Status">
                  <span className={`dochub-status${archived ? ' archived' : ''}`}>
                    {docHubLabels[doc.status] || doc.status}
                  </span>
                  {doc.error && <small className="dochub-hub-error">{doc.error}</small>}
                </div>
                <div role="cell" data-label="Signers">
                  {count.total ? `${count.signed} of ${count.total} signed` : '—'}
                </div>
                <div role="cell" data-label="Sent" className="dochub-hub-sent">
                  <span>{doc.docHubOwner || doc.createdByName || '—'}</span>
                  <small>
                    {day(doc.createdAt)}
                    {doc.tracked ? ' · tracked from DocHub' : ''}
                  </small>
                </div>
                <div role="cell" data-label="Follow-up" className="dochub-hub-followup-cell">
                  <span>{doc.followUpDate ? niceDate(doc.followUpDate) : '—'}</span>
                  {!archived && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Refresh ${doc.title}`}
                      title="Refresh from DocHub"
                      disabled={busy === doc.id}
                      onClick={() => void refreshOne(doc.id)}
                    >
                      <RefreshCw size={14} className={busy === doc.id ? 'dochub-spin' : ''} />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {shown.length > PAGE_SIZE && (
        <div className="dochub-pagination">
          <span>
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, shown.length)} of {shown.length}
          </span>
          <div>
            <button
              type="button"
              className="secondary compact"
              aria-label="Previous page"
              disabled={page <= 1}
              onClick={() => setPage(current => Math.max(1, current - 1))}
            >
              <ChevronLeft size={15} /> Previous
            </button>
            <span>
              Page {page} of {pages}
            </span>
            <button
              type="button"
              className="secondary compact"
              aria-label="Next page"
              disabled={page >= pages}
              onClick={() => setPage(current => Math.min(pages, current + 1))}
            >
              Next <ChevronRight size={15} />
            </button>
          </div>
        </div>
      )}
      <section className="dochub-hub-untracked" aria-label="Found in DocHub, not tracked yet">
        <div className="dochub-hub-untracked-head">
          <div>
            <h3>
              Found in DocHub, not tracked yet <span>{untracked.length}</span>
            </h3>
            <p>Documents in the company DocHub account made or sent outside this app.</p>
          </div>
          <button
            type="button"
            className="secondary compact"
            disabled={checking}
            onClick={() => void loadUntracked(true)}
          >
            <RefreshCw size={14} className={checking ? 'dochub-spin' : ''} /> {checking ? 'Checking…' : 'Check DocHub'}
          </button>
        </div>
        {untrackedError && (
          <p className="dochub-hub-error" role="alert">
            {untrackedError}
          </p>
        )}
        {!untrackedError && !untracked.length && !checking && (
          <p className="dochub-hub-muted">Every document in the company DocHub account is tracked here.</p>
        )}
        <ul>
          {untracked.map(entry => (
            <li key={entry.documentId}>
              <div>
                <strong>{entry.title}</strong>
                <small>
                  {[entry.ownerName, day(entry.createdAt)].filter(value => value && value !== '—').join(' · ')}
                </small>
              </div>
              {entry.documentUrl && (
                <a className="secondary compact" href={entry.documentUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={13} /> Open
                </a>
              )}
              {canUpload && (
                <button type="button" className="secondary compact" onClick={() => setTracking(entry)}>
                  Track
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
      {selected && (
        <DocHubDetails
          key={selected.id}
          doc={selected}
          busy={busy === selected.id}
          refresh={() => refreshOne(selected.id)}
          onClose={() => setSelected(null)}
          onRemoved={removed}
        />
      )}
      {uploading && (
        <DocHubUploadDialog
          scope={scope}
          canCreateTasks={canCreateTasks}
          onClose={() => {
            setUploading(false)
            void load()
            void loadUntracked()
          }}
          onTaskCreated={onTaskCreated}
        />
      )}
      {tracking && (
        <DocHubTrackDialog
          entry={tracking}
          scope={scope}
          canCreateTasks={canCreateTasks}
          onClose={() => setTracking(null)}
          onTracked={message => {
            setTracking(null)
            setNotice(message)
            setView('active')
            void load()
            void loadUntracked()
          }}
          onTaskCreated={onTaskCreated}
        />
      )}
    </section>
  )
}
