// DocHub: the list of documents sent for signature, with filters and layouts.
import { useEffect, useRef, useState } from 'react'
import { Archive, CheckCircle2, ChevronLeft, ChevronRight, FolderOpen, LayoutGrid, List } from 'lucide-react'
import type { Client, Project, WorkItem } from '../../shared/types'
import { dochubRequest, isArchivedDocHubStatus, type DocHubDocument } from './dochub'
import { useVisiblePolling } from '../../app/useVisiblePolling'
import { confirmRemove, updated } from './docHubFormat'
import { DocHubDetails, DocHubCard, DocHubRow, DocHubTile } from './DocHubCard'

export function DocHubHistory({
  active = true,
  taskId,
  canCreate = false,
  onComplete,
  clients = [],
  projects = [],
  items = [],
}: {
  active?: boolean
  taskId?: string
  canCreate?: boolean
  onComplete?: () => void
  /** For searching the Archive by client, project or task name. */
  clients?: Client[]
  projects?: Project[]
  items?: WorkItem[]
}) {
  const [docs, setDocs] = useState<DocHubDocument[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(''),
    [view, setView] = useState<'active' | 'archive'>('active'),
    [selected, setSelected] = useState<DocHubDocument | null>(null),
    [notice, setNotice] = useState('')
  const [layout, setLayout] = useState<'row' | 'tile'>('row'),
    [pageSize, setPageSize] = useState<3 | 5 | 10>(5),
    [page, setPage] = useState(1),
    [search, setSearch] = useState('')
  const revision = useRef<string | undefined>(undefined)
  const suffix = taskId ? `?taskId=${encodeURIComponent(taskId)}` : ''
  const load = async (signal?: AbortSignal) => {
    try {
      const r = await dochubRequest(`/api/dochub/documents${suffix}`, 'GET', undefined, signal)
      if (signal?.aborted) return
      setDocs(r.documents)
      revision.current = r.revision
      setSelected(current =>
        current ? (r.documents as DocHubDocument[]).find(d => d.id === current.id) || null : null,
      )
      setError('')
    } catch (e) {
      if (!signal?.aborted) setError((e as Error).message)
    }
  }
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
  // After a document is taken off the tracker: close its details and reload the list.
  const removed = (message: string) => {
    setSelected(null)
    setNotice(message)
    void load()
  }
  const removeOne = async (doc: DocHubDocument) => {
    if (busy || !confirmRemove(doc)) return
    setBusy(doc.id)
    setNotice('')
    try {
      const result = await dochubRequest(`/api/dochub/documents/${doc.id}`, 'DELETE')
      setNotice(result.message || 'Removed from the tracker.')
      await load()
      updated()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  // Entry loads history once. Subsequent checks read small metadata and only
  // retrieve document cards after a change. There is no server-wide scanner.
  useEffect(() => {
    revision.current = undefined
  }, [taskId])
  useVisiblePolling(
    async signal => {
      if (view === 'active') await dochubRequest(`/api/dochub/sync${suffix}`, 'POST', undefined, signal)
      if (signal.aborted) return
      const next = await dochubRequest(`/api/dochub/revision${suffix}`, 'GET', undefined, signal)
      if (signal.aborted) return
      if (next.revision !== revision.current) {
        await load(signal)
        if (!signal.aborted) updated()
      }
    },
    { enabled: active, interval: 2 * 60_000, scope: `${taskId || 'history'}:${view}`, events: ['dochub-updated'] },
  )
  const archivedDocs = docs.filter(d => isArchivedDocHubStatus(d.status)),
    activeDocs = docs.filter(d => !isArchivedDocHubStatus(d.status)),
    term = search.trim().toLowerCase(),
    // Archive search: title, type, status, client, project, task, who made it, signers and the Drive file.
    matches = (doc: DocHubDocument) =>
      [
        doc.title,
        doc.kind,
        doc.status,
        doc.createdByName,
        doc.driveFile?.name,
        clients.find(client => client.id === doc.clientId)?.name,
        projects.find(project => project.id === doc.projectId)?.name,
        items.find(item => item.id === doc.taskId)?.title,
        ...doc.signers.flatMap(signer => [signer.name, signer.email, signer.label]),
      ].some(value => value?.toLowerCase().includes(term)),
    archiveShown = term ? archivedDocs.filter(matches) : archivedDocs,
    visibleDocs = taskId ? docs : view === 'archive' ? archiveShown : activeDocs
  const totalPages = Math.max(1, Math.ceil(visibleDocs.length / pageSize))
  useEffect(() => {
    setPage(current => Math.min(current, totalPages))
  }, [totalPages])
  const pageStart = (page - 1) * pageSize
  const pagedDocs = taskId ? visibleDocs : visibleDocs.slice(pageStart, pageStart + pageSize)
  return (
    <section className={`panel dochub-history${taskId ? ' span-2' : ''}`}>
      <div className="panel-heading">
        <div>
          <h3>{taskId ? 'Linked documents' : 'Document history'}</h3>
          <p>
            {taskId
              ? 'Signing updates are added to this work item’s activity comments.'
              : 'Active documents stay here while they are being prepared, routed, or signed. Done, completed, and voided documents move to Archive automatically.'}
          </p>
        </div>
        <button type="button" className="secondary" onClick={() => void load()}>
          Reload history
        </button>
      </div>
      {!taskId && (
        <>
          <div className="dochub-history-tabs" role="tablist" aria-label="Document history folders">
            <button
              type="button"
              className={view === 'active' ? 'active' : ''}
              role="tab"
              aria-selected={view === 'active'}
              onClick={() => {
                setView('active')
                setPage(1)
              }}
            >
              <FolderOpen size={16} /> Active <span>{activeDocs.length}</span>
            </button>
            <button
              type="button"
              className={view === 'archive' ? 'active' : ''}
              role="tab"
              aria-selected={view === 'archive'}
              onClick={() => {
                setView('archive')
                setPage(1)
              }}
            >
              <Archive size={16} /> Archive <span>{archivedDocs.length}</span>
            </button>
          </div>
          <div className="dochub-history-toolbar">
            {view === 'archive' && (
              <input
                type="search"
                className="dochub-history-search"
                aria-label="Search archived documents"
                placeholder="Search archive: title, client, task, signer…"
                value={search}
                onChange={event => {
                  setSearch(event.target.value)
                  setPage(1)
                }}
              />
            )}
            <div className="dochub-layout-switch" role="group" aria-label="Document history layout">
              <button
                type="button"
                className={layout === 'row' ? 'active' : ''}
                aria-pressed={layout === 'row'}
                onClick={() => setLayout('row')}
              >
                <List size={15} /> Row
              </button>
              <button
                type="button"
                className={layout === 'tile' ? 'active' : ''}
                aria-pressed={layout === 'tile'}
                onClick={() => setLayout('tile')}
              >
                <LayoutGrid size={15} /> Tile
              </button>
            </div>
            <label>
              Items per page
              <select
                value={pageSize}
                onChange={event => {
                  setPageSize(Number(event.target.value) as 3 | 5 | 10)
                  setPage(1)
                }}
              >
                <option value={3}>3</option>
                <option value={5}>5</option>
                <option value={10}>10</option>
              </select>
            </label>
          </div>
        </>
      )}
      {taskId && canCreate && (
        <div className="dochub-actions">
          {(['drf', 'signoff'] as const).map(flow => (
            <button
              key={flow}
              type="button"
              className="secondary"
              onClick={() => window.dispatchEvent(new CustomEvent('dochub-create', { detail: { taskId, flow } }))}
            >
              Create {flow === 'drf' ? 'DRF' : 'Sign Off Document'} for this work
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="dochub-history-message" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="dochub-notify-success" role="status">
          {notice}
        </p>
      )}
      {!visibleDocs.length && !error && (
        <div className="dochub-history-empty">
          {taskId
            ? 'No documents linked yet.'
            : view === 'archive'
              ? term
                ? 'No archived document matches your search.'
                : 'Archive is empty. Completed and voided documents will appear here for tracking.'
              : 'No active documents. New or in-route documents will appear here.'}
        </div>
      )}
      {taskId ? (
        pagedDocs.map(doc => (
          <DocHubCard
            key={doc.id}
            doc={doc}
            busy={busy === doc.id}
            refresh={() => refreshOne(doc.id)}
            onRemoved={removed}
          />
        ))
      ) : layout === 'tile' ? (
        <div className="dochub-history-grid">
          {pagedDocs.map(doc => (
            <DocHubTile
              key={doc.id}
              doc={doc}
              archived={view === 'archive'}
              busy={busy === doc.id}
              onOpen={() => setSelected(doc)}
              onRefresh={() => refreshOne(doc.id)}
              onRemove={() => removeOne(doc)}
            />
          ))}
        </div>
      ) : (
        <div className="dochub-history-list">
          {pagedDocs.map(doc => (
            <DocHubRow
              key={doc.id}
              doc={doc}
              archived={view === 'archive'}
              busy={busy === doc.id}
              onOpen={() => setSelected(doc)}
              onRefresh={() => refreshOne(doc.id)}
              onRemove={() => removeOne(doc)}
            />
          ))}
        </div>
      )}
      {!taskId && visibleDocs.length > 0 && (
        <div className="dochub-pagination">
          <span>
            {pageStart + 1}–{Math.min(pageStart + pageSize, visibleDocs.length)} of {visibleDocs.length}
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
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              className="secondary compact"
              aria-label="Next page"
              disabled={page >= totalPages}
              onClick={() => setPage(current => Math.min(totalPages, current + 1))}
            >
              Next <ChevronRight size={15} />
            </button>
          </div>
        </div>
      )}
      {onComplete && docs.some(d => d.status === 'COMPLETED') && (
        <div className="dochub-completion">
          <CheckCircle2 size={18} />
          <span>Signatures complete. Mark this task/subtask completed?</span>
          <button className="secondary" type="button" onClick={onComplete}>
            Set completed status
          </button>
          <small>Review and save your task changes to confirm.</small>
        </div>
      )}
      {active && selected && (
        <DocHubDetails
          key={selected.id}
          doc={selected}
          busy={busy === selected.id}
          refresh={() => refreshOne(selected.id)}
          onClose={() => setSelected(null)}
          onRemoved={removed}
        />
      )}
    </section>
  )
}
