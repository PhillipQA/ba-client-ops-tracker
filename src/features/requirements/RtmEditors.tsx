// Requirements & Traceability: the matrix, requirement and stage editors.
import { useState, type FormEvent, type ReactNode } from 'react'
import { Search, ExternalLink } from 'lucide-react'
import { isClosedProject, stableRecord, workContext } from '../tasks/lifecycle'
import type { WorkItem } from '../../shared/types'
import {
  STAGE_LABELS,
  RTM_STATUSES,
  stageResult,
  newPhases,
  type RtmMatrix,
  type RtmStore,
  type Requirement,
  type RtmStage,
  type RtmPhase,
  type MatrixVerdicts,
} from './rtm'
import ClientSelect from '../../shared/ui/SearchSelect'
import { Status, Actions, Dialog } from './RtmDialog'
import type { Props } from './RequirementsTraceability'

export function MatrixEditor({
  value,
  store,
  context,
  onSave,
  onClose,
}: {
  value?: RtmMatrix
  store: RtmStore
  context: Props['context']
  onSave: (matrix: RtmMatrix) => Promise<void>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const f = new FormData(event.currentTarget),
      get = (n: string) => String(f.get(n) || '').trim()
    const now = new Date().toISOString()
    const matrix: RtmMatrix = {
      ...(value || {
        id: crypto.randomUUID(),
        requirements: [],
        history: [],
        revision: 1,
        nextRequirementNumber: 1,
        createdAt: now,
        updatedAt: now,
      }),
      name: get('name'),
      clientId: value?.clientId || get('clientId'),
      projectId: value?.projectId || get('projectId'),
      enhancement: get('enhancement'),
      contract: get('contract'),
      version: get('version'),
      environment: get('environment'),
      ownerId: get('ownerId'),
      status: get('status') as RtmMatrix['status'],
    }
    setBusy(true)
    setError('')
    try {
      await onSave(matrix)
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog title={value ? 'Edit RTM details' : 'Create an RTM'} onClose={onClose} busy={busy}>
      <form onSubmit={submit}>
        <fieldset className="form-grid" disabled={busy}>
          <label className="span-2">
            RTM name
            <input
              name="name"
              defaultValue={value?.name}
              required
              maxLength={200}
              autoFocus
              placeholder="POS authentication enhancement"
            />
          </label>
          <label>
            Client
            <ClientSelect
              clients={store.clients.filter(c => !c.archived || c.id === value?.clientId)}
              defaultValue={value?.clientId || context.clientId || ''}
              extra={[{ value: '', label: 'Select client' }]}
              name="clientId"
              disabled={Boolean(value || context.clientId)}
              required
            />
            {!value && context.clientId && <input type="hidden" name="clientId" value={context.clientId} />}
          </label>
          <label>
            Project
            <select
              name="projectId"
              defaultValue={value?.projectId || context.projectId || ''}
              disabled={Boolean(value || context.projectId)}
              required
            >
              <option value="">Select project</option>
              {store.projects
                .filter(p => !isClosedProject(p) || p.id === value?.projectId)
                .map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            {!value && context.projectId && <input type="hidden" name="projectId" value={context.projectId} />}
          </label>
          <label>
            Enhancement name
            <input name="enhancement" defaultValue={value?.enhancement} maxLength={500} />
          </label>
          <label>
            CRF / Contract number
            <input name="contract" defaultValue={value?.contract} maxLength={500} />
          </label>
          <label>
            Version
            <input name="version" defaultValue={value?.version || '1.0'} maxLength={500} />
          </label>
          <label>
            Environment
            <input
              name="environment"
              defaultValue={value?.environment}
              placeholder="UAT / Production"
              maxLength={500}
            />
          </label>
          <label>
            Owner
            <select name="ownerId" defaultValue={value?.ownerId || ''}>
              <option value="">Unassigned</option>
              {store.accounts?.map(a => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            RTM status
            <select name="status" defaultValue={value?.status || 'Draft'}>
              <option>Draft</option>
              <option>Active</option>
              <option>Completed</option>
            </select>
          </label>
          <p className="rtm-hint span-2">
            Client and project stay fixed after creation. RTM status is a manual lifecycle label; stage coverage is
            calculated separately.
          </p>
        </fieldset>
        {error && (
          <p role="alert" className="rtm-error">
            {error}
          </p>
        )}
        <Actions busy={busy} onClose={onClose} label={value ? 'Save changes' : 'Create RTM'} />
      </form>
    </Dialog>
  )
}
export function RequirementEditor({
  matrix,
  value,
  parentId,
  onSave,
  onClose,
}: {
  matrix: RtmMatrix
  value?: Requirement
  parentId?: string
  onSave: (req: Requirement) => Promise<void>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  let number = matrix.nextRequirementNumber
  while (matrix.requirements.some(r => r.code === `REQ-${String(number).padStart(3, '0')}`)) number++
  const code = value?.code || `REQ-${String(number).padStart(3, '0')}`
  const descendants = new Set<string>(value ? [value.id] : [])
  let count = -1
  while (count !== descendants.size) {
    count = descendants.size
    matrix.requirements.filter(r => descendants.has(r.parentId)).forEach(r => descendants.add(r.id))
  }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const f = new FormData(event.currentTarget),
      get = (n: string) => String(f.get(n) || '').trim()
    const req: Requirement = {
      ...(value || { id: crypto.randomUUID(), code, revision: 1, needsReview: false, phases: newPhases() }),
      title: get('title'),
      description: get('description'),
      parentId: get('parentId'),
      environment: get('environment'),
      priority: get('priority') as Requirement['priority'],
    }
    setBusy(true)
    setError('')
    try {
      await onSave(req)
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog title={value ? `Edit ${code}` : 'Add requirement'} onClose={onClose} busy={busy}>
      <form onSubmit={submit}>
        <fieldset className="form-grid" disabled={busy}>
          <label>
            Permanent requirement ID
            <input value={code} readOnly />
          </label>
          <label>
            Parent procedure
            <select name="parentId" defaultValue={value?.parentId || parentId || ''}>
              <option value="">Top-level requirement</option>
              {matrix.requirements
                .filter(r => !descendants.has(r.id))
                .map(r => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.title}
                  </option>
                ))}
            </select>
          </label>
          <label className="span-2">
            Procedure / Requirement
            <input name="title" defaultValue={value?.title} autoFocus required maxLength={500} />
          </label>
          <label>
            Environment
            <input name="environment" defaultValue={value?.environment || matrix.environment} maxLength={500} />
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={value?.priority || 'Medium'}>
              <option>Low</option>
              <option>Medium</option>
              <option>High</option>
              <option>Urgent</option>
            </select>
          </label>
          <label className="span-2">
            Details / Acceptance criteria
            <textarea name="description" defaultValue={value?.description} rows={5} maxLength={20000} />
          </label>
          {value && (
            <p className="rtm-hint span-2">
              Changing requirement details increments its revision and flags its linked work and approvals for impact
              review.
            </p>
          )}
        </fieldset>
        {error && (
          <p className="rtm-error" role="alert">
            {error}
          </p>
        )}
        <Actions busy={busy} onClose={onClose} label={value ? 'Save requirement' : 'Add requirement'} />
      </form>
    </Dialog>
  )
}
export function StageEditor({
  matrix,
  req,
  stage,
  store,
  canEdit,
  canLink,
  canOverride,
  onSave,
  onOpenTask,
  onClose,
  testCases,
  verdicts,
}: {
  matrix: RtmMatrix
  req: Requirement
  stage: RtmStage
  store: RtmStore
  canEdit: boolean
  canLink: boolean
  canOverride: boolean
  onSave: (phase: RtmPhase, items: WorkItem[]) => Promise<void>
  onOpenTask?: (id: string) => void
  onClose: () => void
  /** The requirement's test cases, shown in its Testing stage. */
  testCases?: ReactNode
  /** What the latest test runs say about the RTM's requirements (Testing follows them). */
  verdicts?: MatrixVerdicts
}) {
  const current = stageResult(store, matrix, req, stage, verdicts),
    [phase, setPhase] = useState(req.phases[stage]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [query, setQuery] = useState('')
  const [selection, setSelection] = useState<Record<string, boolean>>(
    Object.fromEntries(
      current.linked.map(t => [
        t.id,
        t.rtmLinks!.find(l => l.matrixId === matrix.id && l.requirementId === req.id && l.stage === stage)!
          .includeSubtasks,
      ]),
    ),
  )
  const available = store.items.filter(t => {
    const ctx = workContext(store, t)
    return ctx.clientId === matrix.clientId && ctx.projectId === matrix.projectId
  })
  const previewItems = store.items.map(t => {
    const links = [
      ...(t.rtmLinks || []).filter(l => !(l.matrixId === matrix.id && l.requirementId === req.id && l.stage === stage)),
      ...(t.id in selection
        ? [{ matrixId: matrix.id, requirementId: req.id, stage, includeSubtasks: selection[t.id] }]
        : []),
    ]
    return stableRecord(links) === stableRecord(t.rtmLinks || []) ? t : { ...t, rtmLinks: links }
  })
  const preview = stageResult(
    { ...store, items: previewItems },
    matrix,
    { ...req, phases: { ...req.phases, [stage]: phase } },
    stage,
    verdicts,
  )
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!canEdit || busy) return
    setBusy(true)
    setError('')
    try {
      await onSave(phase, canLink ? previewItems : store.items)
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Dialog title={`${req.code} · ${STAGE_LABELS[stage]}`} onClose={onClose} busy={busy}>
      <form onSubmit={submit}>
        <div className="rtm-stage-summary">
          <strong>{req.title}</strong>
          <Status value={preview.status} />
          <p>
            {preview.run
              ? `From the latest test runs: ${preview.run.passed} of ${preview.run.total} test cases passed${preview.run.failed ? `, ${preview.run.failed} failed` : ''}${preview.run.blocked ? `, ${preview.run.blocked} blocked` : ''}${preview.linked.length ? ` · ${preview.done}/${preview.total} work units complete` : ''}`
              : preview.linked.length
                ? `Automatic: ${preview.automatic} · ${preview.done}/${preview.total} work units complete`
                : 'Manual status — no linked work'}
            {preview.overridden ? ' · Administrator override active' : ''}
          </p>
        </div>
        <fieldset className="form-grid" disabled={!canEdit || busy}>
          <label>
            Manual status
            <select
              value={phase.status}
              disabled={Boolean(preview.linked.length || preview.run)}
              onChange={e => setPhase({ ...phase, status: e.target.value as RtmPhase['status'] })}
            >
              {RTM_STATUSES.map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <small>
              {preview.run
                ? 'Calculated from the latest test runs and linked work. Only an Administrator can override it.'
                : preview.linked.length
                  ? 'Calculated from linked work. Only an Administrator can override it.'
                  : 'Used while there are no task links or test runs.'}
            </small>
          </label>
          <label>
            {stage === 'development'
              ? 'Git / Jira ticket number'
              : stage === 'testing'
                ? 'Test case number(s)'
                : 'Document / Reference code'}
            <input value={phase.code} onChange={e => setPhase({ ...phase, code: e.target.value })} maxLength={2000} />
          </label>
          <label>
            GAP number
            <input value={phase.gap} onChange={e => setPhase({ ...phase, gap: e.target.value })} maxLength={2000} />
          </label>
          <label>
            Section / Reference
            <input
              value={phase.section}
              onChange={e => setPhase({ ...phase, section: e.target.value })}
              maxLength={2000}
            />
          </label>
          <label className="span-2">
            Document / Ticket URL
            <input
              type="url"
              value={phase.documentUrl}
              onChange={e => setPhase({ ...phase, documentUrl: e.target.value })}
              placeholder="https://…"
              maxLength={2000}
            />
          </label>
        </fieldset>
        {phase.documentUrl && /^https?:\/\//i.test(phase.documentUrl) && (
          <a className="rtm-external" href={phase.documentUrl} target="_blank" rel="noreferrer">
            <ExternalLink size={15} />
            Open reference
          </a>
        )}
        {req.sourceEvidence?.some(
          e => ({ BRD: 'documentation', FSD: 'fsd', 'Test cases': 'testing' })[e.kind] === stage,
        ) && (
          <details className="rtm-saved-evidence">
            <summary>Document source evidence</summary>
            {req.sourceEvidence
              .filter(e => ({ BRD: 'documentation', FSD: 'fsd', 'Test cases': 'testing' })[e.kind] === stage)
              .map((e, i) => (
                <div className="rtm-ai-evidence" key={i}>
                  <strong>{e.name}</strong>
                  <small>
                    {e.kind} · {e.reference || 'No section/code in source'}
                  </small>
                  <blockquote>{e.excerpt}</blockquote>
                </div>
              ))}
          </details>
        )}
        {testCases}
        <h3>Linked work</h3>
        <p className="rtm-hint">
          Only work for this client and project is available. With subtasks included, completion counts the subtasks
          once; a failed or blocked parent still takes priority.
        </p>
        {canEdit && canLink && (
          <label className="rtm-search">
            <Search size={16} />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a task or subtask…" />
          </label>
        )}
        <div className="rtm-work-list">
          {(canEdit && canLink ? available : current.linked)
            .filter(t => `${t.title} ${t.owner}`.toLowerCase().includes(query.toLowerCase()))
            .map(t => (
              <div className="rtm-work-row" key={t.id}>
                <label className="rtm-work-choice">
                  {canEdit && canLink && (
                    <input
                      type="checkbox"
                      checked={t.id in selection}
                      disabled={busy}
                      onChange={e =>
                        setSelection(previous => {
                          const n = { ...previous }
                          if (e.target.checked) n[t.id] = true
                          else delete n[t.id]
                          return n
                        })
                      }
                    />
                  )}
                  <span>
                    <strong>
                      {t.parentTaskId ? '↳ ' : ''}
                      {t.title}
                    </strong>
                    <small>
                      {t.parentTaskId ? 'Subtask' : 'Task'} · {t.owner || 'Unassigned'} · {t.status}
                      {t.qaResult && t.qaResult !== 'Not Run' ? ` · QA ${t.qaResult}` : ''} · Due {t.dueDate || '—'}
                    </small>
                  </span>
                </label>
                {!t.parentTaskId && t.id in selection && canEdit && canLink && (
                  <label className="rtm-checkbox">
                    <input
                      type="checkbox"
                      checked={selection[t.id]}
                      disabled={busy}
                      onChange={e => setSelection({ ...selection, [t.id]: e.target.checked })}
                    />
                    Subtasks
                  </label>
                )}
                {onOpenTask && (
                  <button
                    type="button"
                    className="secondary compact"
                    disabled={busy}
                    onClick={() => {
                      onClose()
                      onOpenTask(t.id)
                    }}
                  >
                    Open
                  </button>
                )}
              </div>
            ))}
          {!available.length && <p>No work in this client/project yet. Create a Task, then link it here.</p>}
          {!canLink && !current.linked.length && <p>No linked tasks.</p>}
        </div>
        {preview.units.some(t => !preview.linked.some(l => l.id === t.id)) && (
          <details>
            <summary>
              Included subtasks ({preview.units.filter(t => !preview.linked.some(l => l.id === t.id)).length})
            </summary>
            {preview.units
              .filter(t => !preview.linked.some(l => l.id === t.id))
              .map(t => (
                <div className="rtm-link-row" key={t.id}>
                  <span>
                    {t.title}
                    <small>
                      {t.owner || 'Unassigned'} · {t.status} · QA {t.qaResult || 'Not Run'}
                    </small>
                  </span>
                  {onOpenTask && (
                    <button
                      type="button"
                      className="secondary compact"
                      onClick={() => {
                        onClose()
                        onOpenTask(t.id)
                      }}
                    >
                      Open
                    </button>
                  )}
                </div>
              ))}
          </details>
        )}
        {(canOverride || phase.override) && (
          <fieldset className="rtm-override" disabled={!canOverride || !canEdit || busy}>
            <label className="rtm-checkbox">
              <input
                type="checkbox"
                checked={Boolean(phase.override)}
                onChange={e =>
                  setPhase({
                    ...phase,
                    override: e.target.checked ? { status: preview.automatic, reason: '' } : undefined,
                  })
                }
              />
              Administrator override
            </label>
            {phase.override && (
              <div className="form-grid">
                <label>
                  Override status
                  <select
                    value={phase.override.status}
                    onChange={e =>
                      setPhase({
                        ...phase,
                        override: { ...phase.override!, status: e.target.value as RtmPhase['status'] },
                      })
                    }
                  >
                    {RTM_STATUSES.map(s => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Reason (recorded in history)
                  <input
                    required
                    value={phase.override.reason}
                    maxLength={2000}
                    onChange={e => setPhase({ ...phase, override: { ...phase.override!, reason: e.target.value } })}
                  />
                </label>
              </div>
            )}
          </fieldset>
        )}
        {error && (
          <p className="rtm-error" role="alert">
            {error}
          </p>
        )}
        {canEdit ? (
          <Actions busy={busy} onClose={onClose} />
        ) : (
          <footer className="rtm-dialog-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Close
            </button>
          </footer>
        )}
      </form>
    </Dialog>
  )
}
