// Work Hub › DocHub dialogs: upload a document to DocHub, and track a document already in DocHub. Both link the
// document to a task or subtask (an existing one, or one made here). Time is logged from the task window, not here.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, Loader2, Plus, Upload, X } from 'lucide-react'
import type { Client, Project, WorkItem } from '../../shared/types'
import { SearchSelect } from '../../shared/ui/SearchSelect'
import { useModalDialog } from '../../shared/ui/useModalDialog'
import { businessDateKey } from '../../shared/businessDate'
import { niceDate } from '../../shared/dates'
import { useIsClosed } from '../tasks/openWork'
import { clientOfProject, projectChoices } from '../tasks/projectChoices'
import {
  docHubLabels,
  dochubRequest,
  validateSigners,
  type DocHubDocument,
  type DocHubSigner,
} from '../documents/dochub'
import {
  DOCHUB_KINDS,
  DOCHUB_UPLOAD_MAX_BYTES,
  DOCHUB_UPLOAD_TYPES,
  docHubKindLabel,
  extensionOfFile,
  guessDocHubKind,
  newWorkDates,
  titleFromFileName,
  uploadFollowUpChoices,
  type DocHubKind,
} from '../documents/docHubWork'
import { emptyLink, linkProblem, linkRequest, linkTaskChoices, parentTaskChoices, type DocHubLink } from './docHubLinks'

export type HubScope = { items: WorkItem[]; clients: Client[]; projects: Project[] }
/** A document found in the account's DocHub that this tracker does not track yet. */
export type UntrackedDocument = {
  documentId: string
  title: string
  ownerName?: string
  createdAt?: string
  documentUrl?: string
}
const updated = () => window.dispatchEvent(new Event('dochub-updated'))
const day = (value?: string) => (value ? niceDate(value.slice(0, 10)) : '')

/** A modal on the top layer that closes with Escape or a click outside it. */
function HubDialog({
  title,
  subtitle,
  onClose,
  children,
  footer,
  className = '',
}: {
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer: ReactNode
  className?: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useModalDialog(dialog)
  return (
    <dialog
      ref={dialog}
      className={`modal dochub-hub-dialog ${className}`}
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onMouseDown={event => {
        if (event.button !== 0 || event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onClose()
      }}
    >
      <div className="modal-head">
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button className="icon-button" type="button" aria-label={`Close ${title}`} onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <div className="dochub-hub-dialog-body">{children}</div>
      <div className="dochub-hub-dialog-foot">{footer}</div>
    </dialog>
  )
}

/** Type picker: DRF, Sign-off or Other. */
function KindPicker({ value, onChange }: { value: DocHubKind; onChange: (kind: DocHubKind) => void }) {
  return (
    <div className="dochub-hub-kinds" role="radiogroup" aria-label="Document type">
      {DOCHUB_KINDS.map(kind => (
        <button
          key={kind}
          type="button"
          role="radio"
          aria-checked={value === kind}
          className={value === kind ? 'active' : ''}
          onClick={() => onChange(kind)}
        >
          {docHubKindLabel[kind]}
        </button>
      ))}
    </div>
  )
}

/**
 * "Link to": the project (completed ones left out), its client (filled in from the project), then a task or subtask
 * of the project, or a new task or subtask made for the document.
 */
function LinkFields({
  scope,
  link,
  onChange,
  canCreateTasks,
  documentTitle,
  newNote,
}: {
  scope: HubScope
  link: DocHubLink
  onChange: (link: DocHubLink) => void
  canCreateTasks: boolean
  documentTitle: string
  newNote: string
}) {
  const isClosed = useIsClosed()
  const clientId = clientOfProject(scope.projects, link.projectId)
  const clientName = scope.clients.find(client => client.id === clientId)?.name || ''
  const setMode = (mode: DocHubLink['mode']) =>
    onChange(
      mode === 'existing'
        ? { mode, projectId: link.projectId, taskId: '' }
        : mode === 'subtask'
          ? { mode, projectId: link.projectId, parentTaskId: '', title: documentTitle }
          : { mode, projectId: link.projectId, title: documentTitle },
    )
  return (
    <fieldset className="dochub-hub-section">
      <legend>Link to</legend>
      <div className="dochub-hub-grid">
        <label>
          Project
          <SearchSelect
            choices={projectChoices(scope.projects, scope.clients, '', 'Type to search projects')}
            value={link.projectId}
            onChange={projectId =>
              onChange(
                link.mode === 'existing'
                  ? { mode: 'existing', projectId, taskId: '' }
                  : link.mode === 'subtask'
                    ? { ...link, projectId, parentTaskId: '' }
                    : { ...link, projectId },
              )
            }
            placeholder="Type to search projects"
            empty="No project matches"
            aria-label="Project"
          />
          <small>Completed projects are left out.</small>
        </label>
        <label>
          Client
          <input readOnly value={clientName} placeholder="Filled in from the project" aria-label="Client" />
        </label>
        {link.mode === 'existing' && (
          <label className="span-2">
            Task or subtask
            <SearchSelect
              choices={linkTaskChoices(scope, link.projectId, isClosed)}
              value={link.taskId}
              onChange={taskId => onChange({ ...link, taskId })}
              disabled={!link.projectId}
              placeholder="Type to search tasks"
              empty="No task matches"
              aria-label="Task or subtask"
            />
          </label>
        )}
        {link.mode === 'subtask' && (
          <label>
            New subtask under
            <SearchSelect
              choices={parentTaskChoices(scope, link.projectId, isClosed)}
              value={link.parentTaskId}
              onChange={parentTaskId => onChange({ ...link, parentTaskId })}
              disabled={!link.projectId}
              placeholder="Type to search tasks"
              empty="No task matches"
              aria-label="Task the new subtask goes under"
            />
          </label>
        )}
        {link.mode !== 'existing' && (
          <label className={link.mode === 'task' ? 'span-2' : ''}>
            {link.mode === 'task' ? 'New task title' : 'Subtask title'}
            <input
              value={link.title}
              maxLength={200}
              onChange={event => onChange({ ...link, title: event.target.value })}
              aria-label={link.mode === 'task' ? 'New task title' : 'New subtask title'}
            />
          </label>
        )}
      </div>
      {canCreateTasks && (
        <div className="dochub-hub-link-modes">
          {link.mode !== 'existing' && (
            <button type="button" className="secondary compact" onClick={() => setMode('existing')}>
              Pick an existing task
            </button>
          )}
          {link.mode !== 'subtask' && (
            <button type="button" className="secondary compact" onClick={() => setMode('subtask')}>
              <Plus size={14} /> New subtask
            </button>
          )}
          {link.mode !== 'task' && (
            <button type="button" className="secondary compact" onClick={() => setMode('task')}>
              <Plus size={14} /> New task
            </button>
          )}
        </div>
      )}
      {link.mode !== 'existing' && <p className="dochub-hub-note">{newNote}</p>}
    </fieldset>
  )
}

type PickedFile = { name: string; size: number; data: string }
/** A blank signer row; its ID only keys the row here (the server keeps names and emails). */
const blankSigner = (): DocHubSigner => ({ id: crypto.randomUUID(), name: '', email: '', label: 'Signatory' })
const fileSize = (bytes: number) =>
  bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || '').replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(new Error('The file could not be read. Choose it again.'))
    reader.readAsDataURL(file)
  })
}

/**
 * Upload to DocHub: the file, its title and type, what it is linked to, and who signs. The document is uploaded as an
 * unsent draft with its recipients; signature fields are placed and the request is sent in DocHub itself.
 */
export function DocHubUploadDialog({
  scope,
  canCreateTasks,
  onClose,
  onTaskCreated,
}: {
  scope: HubScope
  canCreateTasks: boolean
  onClose: () => void
  onTaskCreated: () => Promise<void>
}) {
  const [file, setFile] = useState<PickedFile | null>(null),
    [title, setTitle] = useState(''),
    [kind, setKind] = useState<DocHubKind>('Other'),
    [link, setLinkState] = useState<DocHubLink>(emptyLink),
    [signers, setSigners] = useState<DocHubSigner[]>(() => [blankSigner()]),
    [followUp, setFollowUp] = useState<'next' | 'three'>('next'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [doc, setDoc] = useState<DocHubDocument | null>(null)
  // The same IDs for a retry of the same request (no second document or task); new ones once anything changes.
  const ids = useRef({ prep: crypto.randomUUID(), task: crypto.randomUUID() })
  const touch = () => {
    ids.current.prep = crypto.randomUUID()
    setError('')
  }
  const setLink = (next: DocHubLink) => {
    ids.current.task = crypto.randomUUID()
    touch()
    setLinkState(next)
  }
  const today = businessDateKey()
  const dates = newWorkDates(today, 'upload')
  const choices = uploadFollowUpChoices(today)
  const chosen = choices.find(choice => choice.id === followUp) || choices[0]
  const pick = async (picked?: File) => {
    if (!picked) return
    touch()
    const ext = extensionOfFile(picked.name)
    if (!DOCHUB_UPLOAD_TYPES[ext]) return setError('Choose a PDF, Word (.docx) or Excel (.xlsx) file.')
    if (!picked.size || picked.size > DOCHUB_UPLOAD_MAX_BYTES) return setError('The file must be up to 15 MB.')
    try {
      const data = await readFile(picked)
      setFile({ name: picked.name, size: picked.size, data })
      if (!title.trim()) setTitle(titleFromFileName(picked.name))
      setKind(guessDocHubKind(picked.name))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const submit = async () => {
    if (busy) return
    try {
      if (!file) throw new Error('Choose the file to upload.')
      if (!title.trim()) throw new Error('Enter the document title.')
      const problem = linkProblem(link)
      if (problem) throw new Error(problem)
      validateSigners(signers)
    } catch (e) {
      return setError((e as Error).message)
    }
    setBusy(true)
    setError('')
    try {
      const clientId = clientOfProject(scope.projects, link.projectId)
      const result = await dochubRequest('/api/dochub/prepare', 'POST', {
        id: ids.current.prep,
        source: 'upload',
        kind,
        title: title.trim(),
        fileName: file!.name,
        fileData: file!.data,
        signers: signers
          .filter(signer => signer.name.trim() || signer.email?.trim())
          .map(({ name, email, label }) => ({ name, email, label })),
        sequential: false,
        followUpDays: chosen.days,
        clientId,
        projectId: link.projectId,
        ...linkRequest(link, ids.current.task, clientId),
      })
      setDoc(result.document)
      updated()
      if (link.mode !== 'existing') await onTaskCreated().catch(() => undefined)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  // DocHub converts the upload first; the link to open it comes once that is done. Checked for up to 3 minutes.
  const checks = useRef(0)
  const waiting = Boolean(
    doc && !doc.documentUrl && ['UPLOADING', 'IMPORTING', 'UPLOADED'].includes(doc.status) && checks.current < 36,
  )
  useEffect(() => {
    if (!doc || !waiting) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      checks.current++
      void dochubRequest(`/api/dochub/documents/${doc.id}/refresh`, 'POST', undefined, controller.signal)
        .then(result => {
          setDoc(result.document)
          updated()
        })
        .catch(e => {
          if (!controller.signal.aborted)
            setDoc(current => (current ? { ...current, error: (e as Error).message } : current))
        })
    }, 5_000)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [doc, waiting])
  if (doc)
    return (
      <HubDialog
        title="Uploaded to DocHub"
        subtitle={docHubLabels[doc.status] || doc.status}
        onClose={onClose}
        footer={
          <>
            <button type="button" className="secondary" onClick={onClose}>
              Done
            </button>
            {doc.documentUrl ? (
              <a className="primary" href={doc.documentUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={15} /> Open in DocHub
              </a>
            ) : waiting ? (
              <button type="button" className="primary" disabled>
                <Loader2 size={15} className="dochub-spin" /> Getting the DocHub link…
              </button>
            ) : null}
          </>
        }
      >
        <div className="dochub-hub-done">
          <strong>{doc.title}</strong>
          <p>
            Next, open it in DocHub to place the signature fields, then send it there. It is on the DocHub list and
            updates by itself. Log time from the task window, like any task.
          </p>
          {!doc.documentUrl && !waiting && !doc.error && (
            <p className="dochub-hub-note">
              DocHub is still converting it. Open it from the DocHub list once its link is ready.
            </p>
          )}
          {doc.error && (
            <p className="dochub-hub-error" role="alert">
              {doc.error}
            </p>
          )}
        </div>
      </HubDialog>
    )
  return (
    <HubDialog
      title="Upload to DocHub"
      onClose={onClose}
      footer={
        <>
          {error && (
            <p className="dochub-hub-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={() => void submit()} disabled={busy}>
            {busy ? <Loader2 size={15} className="dochub-spin" /> : <Upload size={15} />}{' '}
            {busy ? 'Uploading…' : 'Upload to DocHub'}
          </button>
        </>
      }
    >
      <fieldset className="dochub-hub-section">
        <legend>Document</legend>
        <label className="dochub-hub-file">
          <input
            type="file"
            accept=".pdf,.docx,.xlsx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label="File to upload"
            onChange={event => void pick(event.target.files?.[0])}
          />
          <span>
            <strong>{file ? file.name : 'Choose a file'}</strong>
            <small>
              {file ? `${fileSize(file.size)} · ` : ''}PDF, Word or Excel up to 15 MB{file ? ' · Change file' : ''}
            </small>
          </span>
        </label>
        <div className="dochub-hub-grid">
          <label>
            Title
            <input
              value={title}
              maxLength={180}
              onChange={event => {
                touch()
                setTitle(event.target.value)
              }}
            />
          </label>
          <div className="dochub-hub-field">
            <span>Type</span>
            <KindPicker
              value={kind}
              onChange={next => {
                touch()
                setKind(next)
              }}
            />
          </div>
        </div>
      </fieldset>
      <LinkFields
        scope={scope}
        link={link}
        onChange={setLink}
        canCreateTasks={canCreateTasks}
        documentTitle={title.trim()}
        newNote={`A new ${link.mode === 'subtask' ? 'subtask' : 'task'} made here starts today (${niceDate(dates.startDate)}) and is followed up the next working day (${niceDate(dates.followUpDate)}).`}
      />
      <fieldset className="dochub-hub-section">
        <legend>Signers and follow-up</legend>
        <div className="dochub-hub-signers">
          {signers.map((signer, index) => (
            <div className="dochub-hub-signer" key={signer.id}>
              <input
                value={signer.name}
                placeholder="Name"
                aria-label={`Signer ${index + 1} name`}
                onChange={event => {
                  touch()
                  setSigners(list => list.map((s, i) => (i === index ? { ...s, name: event.target.value } : s)))
                }}
              />
              <input
                type="email"
                value={signer.email || ''}
                placeholder="Email"
                aria-label={`Signer ${index + 1} email`}
                onChange={event => {
                  touch()
                  setSigners(list => list.map((s, i) => (i === index ? { ...s, email: event.target.value } : s)))
                }}
              />
              <button
                type="button"
                className="icon-button"
                aria-label={`Remove signer ${index + 1}`}
                disabled={signers.length === 1}
                onClick={() => {
                  touch()
                  setSigners(list => list.filter((_, i) => i !== index))
                }}
              >
                <X size={16} />
              </button>
            </div>
          ))}
          {signers.length < 12 && (
            <button
              type="button"
              className="secondary compact"
              onClick={() => {
                touch()
                setSigners(list => [...list, blankSigner()])
              }}
            >
              <Plus size={14} /> Add signer
            </button>
          )}
        </div>
        <label className="dochub-hub-followup">
          Follow up
          <select
            value={followUp}
            onChange={event => {
              touch()
              setFollowUp(event.target.value as 'next' | 'three')
            }}
          >
            <option value="next">Next working day, {niceDate(choices[0].date)}</option>
            <option value="three">In 3 days, {niceDate(choices[1].date)}</option>
          </select>
          <small>Set on the task when it has no follow-up yet, once the document is sent for signature.</small>
        </label>
      </fieldset>
      <p className="dochub-hub-note">
        Next, DocHub opens to place the signature fields; you send it there. Log time from the task window, like any
        task.
      </p>
    </HubDialog>
  )
}

type Preview = UntrackedDocument & { status: string; signers: { name: string; signed: boolean }[] }

/** Track a document already in DocHub: link it to work and it joins the DocHub list. Nothing changes in DocHub. */
export function DocHubTrackDialog({
  entry,
  scope,
  canCreateTasks,
  onClose,
  onTracked,
  onTaskCreated,
}: {
  entry: UntrackedDocument
  scope: HubScope
  canCreateTasks: boolean
  onClose: () => void
  onTracked: (message: string) => void
  onTaskCreated: () => Promise<void>
}) {
  const [preview, setPreview] = useState<Preview | null>(null),
    [previewError, setPreviewError] = useState(''),
    [kind, setKind] = useState<DocHubKind>(() => guessDocHubKind(entry.title)),
    [link, setLinkState] = useState<DocHubLink>(emptyLink),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const ids = useRef({ track: crypto.randomUUID(), task: crypto.randomUUID() })
  const setLink = (next: DocHubLink) => {
    ids.current.task = crypto.randomUUID()
    setError('')
    setLinkState(next)
  }
  useEffect(() => {
    const controller = new AbortController()
    dochubRequest(`/api/dochub/untracked/${encodeURIComponent(entry.documentId)}`, 'GET', undefined, controller.signal)
      .then(result => setPreview(result.document))
      .catch(e => {
        if (!controller.signal.aborted) setPreviewError((e as Error).message)
      })
    return () => controller.abort()
  }, [entry.documentId])
  const submit = async () => {
    if (busy) return
    const problem = linkProblem(link)
    if (problem) return setError(problem)
    setBusy(true)
    setError('')
    try {
      const clientId = clientOfProject(scope.projects, link.projectId)
      const result = await dochubRequest('/api/dochub/track', 'POST', {
        id: ids.current.track,
        documentId: entry.documentId,
        kind,
        title: entry.title,
        followUpDays: 3,
        ...linkRequest(link, ids.current.task, clientId),
      })
      updated()
      if (link.mode !== 'existing') await onTaskCreated().catch(() => undefined)
      onTracked(`Now tracking “${result.document?.title || entry.title}”.`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const shown = preview || entry
  const signed = preview?.signers.filter(signer => signer.signed).length || 0
  return (
    <HubDialog
      title="Track this document"
      onClose={onClose}
      footer={
        <>
          {error && (
            <p className="dochub-hub-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={() => void submit()} disabled={busy}>
            {busy && <Loader2 size={15} className="dochub-spin" />} {busy ? 'Tracking…' : 'Track'}
          </button>
        </>
      }
    >
      <div className="dochub-hub-summary">
        <strong>{shown.title}</strong>
        <small>
          {[
            shown.ownerName ? `In DocHub by ${shown.ownerName}` : 'In the company DocHub',
            shown.createdAt ? `on ${day(shown.createdAt)}` : '',
          ]
            .filter(Boolean)
            .join(' ')}
          {preview &&
            ` · ${docHubLabels[preview.status] || preview.status}${preview.signers.length ? ` · ${signed} of ${preview.signers.length} signed` : ''}`}
        </small>
        {preview?.signers.length ? (
          <small>Signers: {preview.signers.map(signer => signer.name).join(', ')}</small>
        ) : null}
        {!preview && !previewError && <small>Checking DocHub…</small>}
        {previewError && <small className="dochub-hub-error">{previewError}</small>}
        {entry.documentUrl && (
          <a href={entry.documentUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={13} /> Open in DocHub
          </a>
        )}
      </div>
      <LinkFields
        scope={scope}
        link={link}
        onChange={setLink}
        canCreateTasks={canCreateTasks}
        documentTitle={entry.title}
        newNote={`A ${link.mode === 'subtask' ? 'subtask' : 'task'} made here starts today and is followed up 3 days after the document is sent, as usual.`}
      />
      <fieldset className="dochub-hub-section">
        <legend>Type</legend>
        <KindPicker value={kind} onChange={setKind} />
      </fieldset>
      <p className="dochub-hub-note">
        It joins the DocHub list and updates like the others; nothing is changed in DocHub. Log time from the task
        window.
      </p>
    </HubDialog>
  )
}
