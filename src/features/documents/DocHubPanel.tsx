import { useEffect, useRef, useState } from 'react'
import { FileSignature, RefreshCw } from 'lucide-react'
import type { Client, Project, WorkItem } from '../../shared/types'
import { isClosedProject } from '../tasks/lifecycle'
import {
  dochubRequest,
  validateSigners,
  type DocHubDocument,
  type DocHubSigner,
  type GeneratedDocument,
} from './dochub'
import { clientOfProject } from '../tasks/projectChoices'
import './dochub.css'
import { useDocumentOperation } from './useDocumentOperation'
import { usePageActive, useVisiblePolling } from '../../app/useVisiblePolling'
import { useIsClosed } from '../tasks/openWork'
import ClientSelect from '../../shared/ui/SearchSelect'
import { SearchSelect } from '../../shared/ui/SearchSelect'
import { taskChoices } from './documentDriveTargets'
import { updated } from './docHubFormat'
import { DocHubDetails, DocHubCard } from './DocHubCard'

export function useDocHubDraft(
  kind: 'DRF' | 'Sign-Off',
  onError?: (error: Error) => void,
  active = true,
  preserveChoiceOnActivation = false,
) {
  const [available, setAvailable] = useState(false),
    [enabled, setEnabled] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [doc, setDoc] = useState<DocHubDocument | null>(null)
  const [options, setOptions] = useState({ clientId: '', taskId: '', sequential: false, followUpDays: 3 })
  // The project filter: kept here so the DRF can read the contract number of a project picked without a task.
  const [projectId, setProjectId] = useState('')
  const pending = useRef<any>(null)
  const operation = useDocumentOperation()
  const pageActive = usePageActive()
  const initializedChoice = useRef(false)
  const resetCount = useRef(0)
  const [resetVersion, setResetVersion] = useState(0)
  useEffect(() => {
    if (!active || !pageActive) return
    const controller = new AbortController()
    let alive = true
    const load = () => {
      const version = resetCount.current
      void dochubRequest('/api/dochub/status', 'GET', undefined, controller.signal)
        .then(s => {
          if (alive) {
            setAvailable(s.enabled)
            if (version === resetCount.current) {
              if (!preserveChoiceOnActivation || !initializedChoice.current || !s.enabled) setEnabled(s.enabled)
              initializedChoice.current = true
              setError('')
            }
          }
        })
        .catch(e => {
          if (alive && version === resetCount.current) setError(e.message)
        })
    }
    load()
    window.addEventListener('dochub-settings-changed', load)
    return () => {
      alive = false
      controller.abort()
      window.removeEventListener('dochub-settings-changed', load)
    }
  }, [active, pageActive])
  const reset = () => {
    operation.cancel()
    resetCount.current++
    pending.current = null
    setDoc(null)
    setError('')
    setBusy(false)
    setEnabled(false)
    setOptions({ clientId: '', taskId: '', sequential: false, followUpDays: 3 })
    setProjectId('')
    setResetVersion(resetCount.current)
  }
  const submit = async (input: any) => {
    const job = operation.begin()
    setBusy(true)
    setError('')
    try {
      const result = await dochubRequest('/api/dochub/prepare', 'POST', input, job.signal)
      if (!job.isCurrent()) return
      setDoc(result.document)
      updated()
    } catch (e) {
      if (job.isCurrent()) {
        setError((e as Error).message)
        onError?.(e instanceof Error ? e : new Error('DocHub preparation failed.'))
      }
    } finally {
      if (job.isCurrent()) setBusy(false)
    }
  }
  const prepare = async (file: GeneratedDocument, signers: DocHubSigner[]) => {
    if (!enabled) return
    validateSigners(signers)
    setDoc(null)
    const input = { ...file, ...options, kind, id: crypto.randomUUID(), signers }
    pending.current = input
    await submit(input)
  }
  const refresh = async (signal?: AbortSignal) => {
    if (!doc || busy || signal?.aborted) return
    const job = operation.begin()
    setBusy(true)
    setError('')
    const abort = () => {
      if (job.isCurrent()) {
        operation.cancel()
        setBusy(false)
      }
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      const r = await dochubRequest(`/api/dochub/documents/${doc.id}/refresh`, 'POST', undefined, job.signal)
      if (!job.isCurrent()) return
      setDoc(r.document)
      updated()
    } catch (e) {
      if (job.isCurrent()) setError((e as Error).message)
    } finally {
      signal?.removeEventListener('abort', abort)
      if (job.isCurrent()) setBusy(false)
    }
  }
  useVisiblePolling(signal => refresh(signal), {
    enabled: Boolean(active && doc && ['IMPORTING', 'UPLOADING', 'UPLOADED'].includes(doc.status)),
    interval: 15_000,
    minGap: 15_000,
    immediate: false,
    scope: doc?.id,
  })
  return {
    available,
    enabled,
    setEnabled,
    busy,
    error,
    canRetry: Boolean(pending.current),
    doc,
    options,
    setOptions,
    projectId,
    setProjectId,
    prepare,
    refresh,
    reset,
    resetVersion,
    retry: () => (pending.current ? submit(pending.current) : Promise.resolve()),
    validate: (signers: DocHubSigner[]) => {
      if (enabled) validateSigners(signers)
    },
  }
}
type Draft = ReturnType<typeof useDocHubDraft>
export function DocHubOptions({
  draft,
  clients,
  projects,
  items,
  disabled = false,
  linkedIn,
}: {
  draft: Draft
  clients: Client[]
  projects: Project[]
  items: WorkItem[]
  disabled?: boolean
  /**
   * Where the client, project and task were already chosen on this form (the DRF's “2. Linked email”).
   * They are then not asked again: a line shows what the draft is linked to.
   */
  linkedIn?: string
}) {
  const { projectId, setProjectId } = draft
  const selected = items.find(i => i.id === draft.options.taskId)
  const linkedTo = [
    clients.find(c => c.id === draft.options.clientId)?.name,
    projects.find(p => p.id === projectId)?.name,
    selected?.title,
  ]
    .filter(Boolean)
    .join(' · ')
  useEffect(() => {
    if (selected?.projectId) setProjectId(selected.projectId)
  }, [draft.options.taskId])
  const isClosed = useIsClosed()
  const allowed = items.filter(
    i =>
      (i.id === draft.options.taskId || !isClosed(i.status)) &&
      (!draft.options.clientId || i.clientId === draft.options.clientId) &&
      (!projectId || i.projectId === projectId) &&
      !clients.find(c => c.id === i.clientId)?.archived &&
      !isClosedProject(projects.find(p => p.id === i.projectId)),
  )
  return (
    <section className="document-extraction-panel dochub-options">
      <h3>
        <FileSignature size={18} /> DocHub signature preparation
      </h3>
      <p>Signer emails are used for signing only and stay off the generated form.</p>
      <label className="dochub-check">
        <input
          type="checkbox"
          checked={draft.enabled}
          disabled={disabled || !draft.available || draft.busy}
          onChange={e => draft.setEnabled(e.target.checked)}
        />{' '}
        Prepare an unsent DocHub draft after generation
      </label>
      {!draft.available && <p>Ask your account Administrator to add and enable the DocHub API key in Settings.</p>}
      {draft.enabled && (
        <div className="document-field-grid">
          {linkedIn ? (
            <p className="document-field-wide dochub-linked">
              {selected
                ? `Linked to ${linkedTo}, chosen in ${linkedIn}. Updates will appear in this work item’s comments.`
                : `No task linked. Choose the project and task in ${linkedIn} to keep signing updates in one place.`}
            </p>
          ) : (
            <>
              <label>
                Link to client
                <ClientSelect
                  clients={clients.filter(c => !c.archived)}
                  value={draft.options.clientId}
                  onChange={value => {
                    draft.setOptions(o => ({ ...o, clientId: value, taskId: '' }))
                    // A project of another client is let go, so the DRF's contract number follows the new client.
                    const owner = clientOfProject(projects, projectId)
                    if (owner && owner !== value) setProjectId('')
                  }}
                  extra={[{ value: '', label: 'No client selected' }]}
                  disabled={disabled || draft.busy}
                />
              </label>
              <label>
                Filter by project
                <select
                  disabled={disabled || draft.busy}
                  value={projectId}
                  onChange={e => {
                    const id = e.target.value
                    setProjectId(id)
                    // The project brings its client.
                    draft.setOptions(o => ({ ...o, taskId: '', clientId: clientOfProject(projects, id) || o.clientId }))
                  }}
                >
                  <option value="">All projects</option>
                  {projects
                    .filter(p => !isClosedProject(p))
                    .map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="document-field-wide">
                Existing task or subtask
                <SearchSelect
                  disabled={disabled || draft.busy}
                  value={draft.options.taskId}
                  onChange={id => {
                    const task = items.find(i => i.id === id)
                    draft.setOptions(o => ({ ...o, taskId: id, clientId: task?.clientId || o.clientId }))
                  }}
                  choices={[
                    { value: '', label: 'No task association' },
                    ...taskChoices({ items: allowed, clients, projects }, ''),
                  ]}
                  placeholder="Type a task or subtask"
                  empty="No open task or subtask matches"
                />
                <small>
                  {selected
                    ? 'Updates will appear in this work item’s comments.'
                    : 'Choose the existing work item to keep signing updates in one place.'}
                </small>
              </label>
            </>
          )}
          <label>
            Signing order
            <select
              disabled={disabled || draft.busy}
              value={draft.options.sequential ? 'yes' : 'no'}
              onChange={e => draft.setOptions(o => ({ ...o, sequential: e.target.value === 'yes' }))}
            >
              <option value="no">All at once</option>
              <option value="yes">Sequential · form order</option>
            </select>
          </label>
          <label>
            Follow up after sending
            <select
              disabled={disabled || draft.busy}
              value={draft.options.followUpDays}
              onChange={e => draft.setOptions(o => ({ ...o, followUpDays: Number(e.target.value) }))}
            >
              {[0, 1, 3, 5, 7, 14, 30].map(n => (
                <option key={n} value={n}>
                  {n ? `${n} days` : 'No automatic follow-up'}
                </option>
              ))}
            </select>
            <small>Sets the linked work item’s follow-up if it has no date. Existing dates are kept.</small>
          </label>
        </div>
      )}
      {draft.enabled && (
        <p className="dochub-note">
          You will place and assign signature fields in DocHub, then review and send there. Generation does not send
          invitations.
        </p>
      )}
    </section>
  )
}
export function DocHubResult({ draft }: { draft: Draft }) {
  return (
    <div className="dochub-result" aria-live="polite">
      {draft.busy && (
        <p className="dochub-progress">
          <RefreshCw size={16} className="dochub-spin" /> Preparing DocHub document…
        </p>
      )}
      {draft.error && (
        <div role="alert">
          <p>{draft.error}</p>
          {draft.canRetry && (
            <button type="button" className="secondary" disabled={draft.busy} onClick={() => void draft.retry()}>
              Retry same preparation
            </button>
          )}
        </div>
      )}
      {draft.doc && <DocHubCard doc={draft.doc} refresh={draft.refresh} busy={draft.busy} />}
    </div>
  )
}
export { DocHubDetails } from './DocHubCard'
export { DocHubHistory } from './DocHubHistory'
export { DocHubSettings } from './DocHubSettings'
