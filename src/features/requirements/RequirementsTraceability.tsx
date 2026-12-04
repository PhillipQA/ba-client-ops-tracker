import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  Plus,
  Table2,
  LayoutGrid,
  List,
  Search,
  ArrowLeft,
  Download,
  Upload,
  X,
  ChevronRight,
  ChevronDown,
  Pencil,
  Link2,
  ListChecks,
  AlertTriangle,
  CheckCircle2,
  Archive,
  ExternalLink,
  BarChart3,
} from 'lucide-react'
import { archivedWorkReason, isClosedProject, stableRecord, workContext } from '../tasks/lifecycle'
import type { WorkItem } from '../../shared/types'
import {
  RTM_STAGES,
  STAGE_LABELS,
  RTM_STATUSES,
  stageResult,
  matrixCoverage,
  requirementAttention,
  orderedRequirements,
  newPhases,
  phaseSatisfied,
  reviseMatrix,
  type RtmMatrix,
  type RtmStore,
  type Requirement,
  type RtmStage,
  type RtmPhase,
  type MatrixVerdicts,
} from './rtm'
import { downloadRtmTemplate, exportRtm, readRtmImport, importRequirements } from './rtm-export'
import './rtm.css'
import RtmAiImport from './RtmAiImport'
import { RequirementTestCases, TestCaseEditor, TestCaseImport, TestCasesTab, useRtmTestCases } from './TestCases'
import { CaseRunHistory, TestRunsTab, useRtmTestRuns, useRtmVerdicts, verdictSummary } from './TestRuns'
import { DefectEditor, DefectsTab, RequirementDefects, useRtmDefects, type DefectEditorState } from './Defects'
import { isOpenDefect } from './defects'
import { ReleaseReadinessTab } from './ReleaseReadiness'
import { QaDashboard } from './QaDashboard'
import { TestCaseSuggest } from './TestCaseSuggest'
import { testCaseCoverage } from './testCases'
import ClientSelect from '../../shared/ui/SearchSelect'
import { useModalDialog } from '../../shared/ui/useModalDialog'

type Props = {
  store: RtmStore
  canEdit: boolean
  canLink: boolean
  canOverride: boolean
  context: { clientId?: string; projectId?: string }
  onSave: (matrices: RtmMatrix[], items?: WorkItem[]) => Promise<void>
  onOpenTask?: (id: string) => void
  /** The signed-in person: the "Assigned to me" filter of a test run. */
  currentUserId?: string
}
const statusClass = (value: string) => value.toLowerCase().replace(/[^a-z]+/g, '-')
function Status({ value }: { value: string }) {
  return <span className={`rtm-status rtm-status-${statusClass(value)}`}>{value}</span>
}
function Dialog({
  title,
  children,
  onClose,
  busy = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useModalDialog(ref)
  return (
    <dialog
      ref={ref}
      className="rtm-dialog"
      aria-label={title}
      onCancel={e => {
        e.preventDefault()
        if (!busy) onClose()
      }}
    >
      <header>
        <h2>{title}</h2>
        <button className="icon-button" type="button" disabled={busy} onClick={onClose} aria-label="Close">
          <X size={21} />
        </button>
      </header>
      {children}
    </dialog>
  )
}
function Actions({ busy, onClose, label = 'Save changes' }: { busy: boolean; onClose: () => void; label?: string }) {
  return (
    <footer className="rtm-dialog-actions">
      <button type="button" className="secondary" disabled={busy} onClick={onClose}>
        Cancel
      </button>
      <button className="primary" disabled={busy}>
        {busy ? 'Saving…' : label}
      </button>
    </footer>
  )
}
function MatrixEditor({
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
function RequirementEditor({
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
function StageEditor({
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

export default function RequirementsTraceability({
  store,
  canEdit,
  canLink,
  canOverride,
  context,
  onSave,
  onOpenTask,
  currentUserId,
}: Props) {
  const [entryMode, setEntryMode] = useState<'manual' | 'ai'>('manual'),
    [aiImport, setAiImport] = useState(false)
  const [matrixId, setMatrixId] = useState(''),
    [layout, setLayout] = useState<'tiles' | 'list'>('tiles'),
    [query, setQuery] = useState(''),
    [client, setClient] = useState(context.clientId || ''),
    [project, setProject] = useState(context.projectId || ''),
    [status, setStatus] = useState(''),
    [owner, setOwner] = useState(''),
    [approval, setApproval] = useState(''),
    [attention, setAttention] = useState(false),
    [dashboard, setDashboard] = useState(false)
  const [tab, setTab] = useState<
      'matrix' | 'tests' | 'runs' | 'defects' | 'release' | 'coverage' | 'impact' | 'history'
    >('matrix'),
    [rowQuery, setRowQuery] = useState(''),
    [collapsed, setCollapsed] = useState<Set<string>>(new Set()),
    [historyLimit, setHistoryLimit] = useState(100)
  const [matrixEditor, setMatrixEditor] = useState<'new' | 'edit' | null>(null),
    [reqEditor, setReqEditor] = useState<{ id?: string; parentId?: string } | null>(null),
    [stageEditor, setStageEditor] = useState<{ reqId: string; stage: RtmStage } | null>(null),
    [imported, setImported] = useState<{ requirements: Requirement[]; nextNumber: number; filename: string } | null>(
      null,
    )
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const [caseEditor, setCaseEditor] = useState<{ id?: string; requirementId?: string } | null>(null),
    [caseImport, setCaseImport] = useState(false),
    [defectEditor, setDefectEditor] = useState<DefectEditorState | null>(null),
    [caseSuggest, setCaseSuggest] = useState<{ requirementId?: string } | null>(null)
  const importInput = useRef<HTMLInputElement>(null),
    matrices = store.rtms || [],
    matrix = matrices.find(m => m.id === matrixId)
  // The open RTM's test cases and runs live in their own tables; they load when the RTM opens. What the latest results
  // say about each requirement (its Testing stage) loads for every RTM, for the list too.
  const testVerdicts = useRtmVerdicts()
  const verdictsOf = (m: RtmMatrix) => testVerdicts.verdicts[m.id]
  const tests = useRtmTestCases(matrix?.id)
  const runs = useRtmTestRuns(matrix?.id, testVerdicts.reload)
  const defects = useRtmDefects(matrix?.id)
  const openDefects = defects.ready ? defects.defects.filter(item => isOpenDefect(item.status)).length : 0
  const people = (store.accounts || []).map(account => ({ id: account.id, name: account.name }))
  const caseCoverage = matrix && tests.ready ? testCaseCoverage(matrix, tests.cases) : null
  const runSummary = matrix ? verdictSummary(verdictsOf(matrix), matrix) : null
  const writable = Boolean(canEdit && matrix && matrix.status !== 'Archived' && !archivedWorkReason(store, matrix))
  const attentionCount = (m: RtmMatrix) =>
    m.requirements.filter(r => requirementAttention(store, m, r, verdictsOf(m)).length).length
  const visible = matrices.filter(m => {
    const approved =
      m.requirements.length > 0 &&
      m.requirements.every(r => phaseSatisfied(stageResult(store, m, r, 'approval').status))
    return (
      (!client || m.clientId === client) &&
      (!project || m.projectId === project) &&
      (!status ? m.status !== 'Archived' : m.status === status) &&
      (!owner || (owner === 'unassigned' ? !m.ownerId : m.ownerId === owner)) &&
      (!approval || (approval === 'approved' ? approved : !approved)) &&
      (!attention || attentionCount(m) > 0) &&
      `${m.name} ${m.enhancement} ${m.contract} ${store.clients.find(c => c.id === m.clientId)?.name}`
        .toLowerCase()
        .includes(query.toLowerCase())
    )
  })
  const saveMatrix = async (value: RtmMatrix, items?: WorkItem[]) => {
    const previous = matrices.find(m => m.id === value.id)
    await onSave(
      previous ? matrices.map(m => (m.id === value.id ? reviseMatrix(previous, value) : m)) : [...matrices, value],
      items,
    )
    setNotice('Saved successfully.')
    setError('')
  }
  const action = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const openMatrix = (id: string) => {
    setMatrixId(id)
    setTab('matrix')
    setRowQuery('')
    setCollapsed(new Set())
    setError('')
    setNotice('')
  }
  const stageReq = matrix?.requirements.find(r => r.id === stageEditor?.reqId)
  const formReq = matrix?.requirements.find(r => r.id === reqEditor?.id)
  const importFile = async (file: File) => {
    if (!matrix) return
    await action(async () => {
      const parsed = importRequirements(await readRtmImport(file), matrix)
      setImported({ ...parsed, filename: file.name })
    })
  }
  const rowVisible = (req: Requirement) => {
    if (rowQuery) return `${req.code} ${req.title} ${req.description}`.toLowerCase().includes(rowQuery.toLowerCase())
    let parent = req.parentId
    const seen = new Set<string>()
    while (parent && !seen.has(parent)) {
      seen.add(parent)
      if (collapsed.has(parent)) return false
      parent = matrix?.requirements.find(r => r.id === parent)?.parentId || ''
    }
    return true
  }
  const frozenContext =
    (context.clientId && store.clients.find(c => c.id === context.clientId)?.archived) ||
    (context.projectId && store.projects.find(p => p.id === context.projectId)?.archived)
  return (
    <section className="rtm-page page-stack">
      {error && (
        <div className="rtm-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="rtm-notice" role="status">
          <CheckCircle2 size={16} />
          {notice}
        </div>
      )}
      {!matrix && dashboard ? (
        <QaDashboard
          store={store}
          context={context}
          onBack={() => setDashboard(false)}
          onOpenRtm={id => {
            setDashboard(false)
            openMatrix(id)
          }}
        />
      ) : !matrix ? (
        <>
          <div className="rtm-page-heading">
            <div>
              <span className="rtm-eyebrow">REQUIREMENTS & TRACEABILITY</span>
              <h2>Your traceability matrices</h2>
              <p>
                Follow requirements from documentation to approval, with progress from the work your team already does.
              </p>
            </div>
            <div className="rtm-heading-actions">
              <button className="secondary" onClick={() => setDashboard(true)}>
                <BarChart3 size={17} />
                QA dashboard
              </button>
              {canEdit && !frozenContext && (
                <button className="primary" onClick={() => setMatrixEditor('new')}>
                  <Plus size={17} />
                  Create RTM
                </button>
              )}
            </div>
          </div>
          <div className="rtm-filters panel">
            <label className="rtm-search">
              <Search size={17} />
              <input
                aria-label="Search RTMs"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search name, enhancement or contract…"
              />
            </label>
            <label>
              Client
              <ClientSelect
                clients={store.clients}
                value={client}
                onChange={value => setClient(value)}
                extra={[{ value: '', label: 'All clients' }]}
                disabled={Boolean(context.clientId)}
              />
            </label>
            <label>
              Project
              <select value={project} onChange={e => setProject(e.target.value)} disabled={Boolean(context.projectId)}>
                <option value="">All projects</option>
                {store.projects.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select value={status} onChange={e => setStatus(e.target.value)}>
                <option value="">Current RTMs</option>
                {['Draft', 'Active', 'Completed', 'Archived'].map(s => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              Owner
              <select value={owner} onChange={e => setOwner(e.target.value)}>
                <option value="">All owners</option>
                <option value="unassigned">Unassigned</option>
                {store.accounts?.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Approval
              <select value={approval} onChange={e => setApproval(e.target.value)}>
                <option value="">All approvals</option>
                <option value="approved">All approved / N/A</option>
                <option value="pending">Pending approval</option>
              </select>
            </label>
            <label className="rtm-checkbox">
              <input type="checkbox" checked={attention} onChange={e => setAttention(e.target.checked)} />
              Needs attention
            </label>
          </div>
          <div className="rtm-list-bar">
            <span>
              {visible.length} RTM{visible.length === 1 ? '' : 's'}
            </span>
            <div className="rtm-layout">
              <button
                className={layout === 'tiles' ? 'active' : ''}
                aria-label="Tile view"
                aria-pressed={layout === 'tiles'}
                onClick={() => setLayout('tiles')}
              >
                <LayoutGrid size={17} />
              </button>
              <button
                className={layout === 'list' ? 'active' : ''}
                aria-label="List view"
                aria-pressed={layout === 'list'}
                onClick={() => setLayout('list')}
              >
                <List size={17} />
              </button>
            </div>
          </div>
          {visible.length ? (
            layout === 'tiles' ? (
              <div className="rtm-tiles">
                {visible.map(m => {
                  const coverage = matrixCoverage(store, m, verdictsOf(m)),
                    count = attentionCount(m)
                  return (
                    <button className="rtm-card" key={m.id} onClick={() => openMatrix(m.id)}>
                      <div className="rtm-card-top">
                        <span className="rtm-card-icon">
                          <Table2 size={21} />
                        </span>
                        <Status value={m.status} />
                      </div>
                      <h3>{m.name}</h3>
                      <p>
                        {store.clients.find(c => c.id === m.clientId)?.name} ·{' '}
                        {store.projects.find(p => p.id === m.projectId)?.name}
                      </p>
                      <small>
                        {m.contract || 'No contract reference'} · v{m.version || '1.0'} · {m.requirements.length}{' '}
                        requirements
                      </small>
                      <div className="rtm-card-progress">
                        {coverage
                          .filter(c => ['development', 'testing', 'approval'].includes(c.stage))
                          .map(c => (
                            <div key={c.stage}>
                              <span>
                                {STAGE_LABELS[c.stage]}
                                <b>{c.total ? `${c.percent}%` : '—'}</b>
                              </span>
                              <progress value={c.percent} max={100} />
                            </div>
                          ))}
                      </div>
                      <footer>
                        <span className={count ? 'rtm-attention' : ''}>
                          {count ? `${count} need attention` : 'No attention flags'}
                        </span>
                        <small>Updated {new Date(m.updatedAt).toLocaleDateString()}</small>
                      </footer>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="panel table-scroll">
                <table className="rtm-library-table">
                  <thead>
                    <tr>
                      <th>RTM</th>
                      <th>Client / Project</th>
                      <th>Owner</th>
                      <th>Requirements</th>
                      <th>Development</th>
                      <th>Testing</th>
                      <th>Approval</th>
                      <th>Attention</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(m => (
                      <tr key={m.id}>
                        <td>
                          <button className="rtm-text-button" onClick={() => openMatrix(m.id)}>
                            {m.name}
                          </button>
                          <small>
                            {m.contract} · {m.status}
                          </small>
                        </td>
                        <td>
                          {store.clients.find(c => c.id === m.clientId)?.name}
                          <small>{store.projects.find(p => p.id === m.projectId)?.name}</small>
                        </td>
                        <td>{store.accounts?.find(a => a.id === m.ownerId)?.name || 'Unassigned'}</td>
                        <td>{m.requirements.length}</td>
                        {matrixCoverage(store, m, verdictsOf(m))
                          .filter(c => ['development', 'testing', 'approval'].includes(c.stage))
                          .map(c => (
                            <td key={c.stage}>{c.total ? `${c.percent}%` : '—'}</td>
                          ))}
                        <td>{attentionCount(m)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className="rtm-empty panel">
              <Table2 size={38} />
              <h3>No RTMs in this view</h3>
              <p>
                {matrices.length
                  ? 'Adjust your filters or create another matrix.'
                  : 'Create an RTM for a client and project, then add requirements or import your spreadsheet.'}
              </p>
            </div>
          )}
        </>
      ) : (
        <>
          <button className="back-link" onClick={() => setMatrixId('')}>
            <ArrowLeft size={15} />
            All RTMs
          </button>
          <div className="rtm-matrix-heading panel">
            <div>
              <span className="rtm-eyebrow">
                {store.clients.find(c => c.id === matrix.clientId)?.name} /{' '}
                {store.projects.find(p => p.id === matrix.projectId)?.name}
              </span>
              <h2>{matrix.name}</h2>
              <p>{matrix.enhancement || 'Requirements Traceability Matrix'}</p>
              <div className="rtm-header-meta">
                <Status value={matrix.status} />
                <span>CRF / Contract: {matrix.contract || '—'}</span>
                <span>Version {matrix.version || '1.0'}</span>
                <span>Owner: {store.accounts?.find(a => a.id === matrix.ownerId)?.name || 'Unassigned'}</span>
                <span>Environment: {matrix.environment || '—'}</span>
              </div>
            </div>
            <div className="rtm-heading-actions">
              <button className="secondary" onClick={() => exportRtm(store, matrix, 'xlsx', verdictsOf(matrix))}>
                <Download size={16} />
                Excel
              </button>
              <button className="secondary" onClick={() => exportRtm(store, matrix, 'csv', verdictsOf(matrix))}>
                CSV
              </button>
              {writable && (
                <button className="secondary" onClick={() => setMatrixEditor('edit')}>
                  <Pencil size={16} />
                  Edit
                </button>
              )}
              {canEdit && !archivedWorkReason(store, matrix) && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    if (
                      matrix.status === 'Archived' ||
                      window.confirm(
                        'Archive this RTM? It remains available in the Archived filter. Tasks keep their links.',
                      )
                    )
                      void action(() =>
                        saveMatrix({ ...matrix, status: matrix.status === 'Archived' ? 'Active' : 'Archived' }),
                      )
                  }}
                >
                  <Archive size={16} />
                  {matrix.status === 'Archived' ? 'Activate' : 'Archive'}
                </button>
              )}
            </div>
          </div>
          {!writable && (
            <p className="rtm-hint">
              {archivedWorkReason(store, matrix) ||
                (matrix.status === 'Archived'
                  ? 'Archived RTM. Activate it to edit requirements and links.'
                  : 'You have read-only access to this RTM.')}
            </p>
          )}
          <div className="rtm-coverage-strip">
            <div>
              <strong>{matrix.requirements.length}</strong>
              <span>Requirements</span>
            </div>
            <div>
              <strong>{caseCoverage ? `${caseCoverage.covered}/${caseCoverage.checked}` : '—'}</strong>
              <span>Test cases</span>
              <small>
                {caseCoverage
                  ? `${caseCoverage.active} active · requirements with a case`
                  : tests.error
                    ? 'Not available'
                    : 'Loading test cases…'}
              </small>
            </div>
            <div>
              <strong>{runSummary?.run ? `${runSummary.passed}/${runSummary.leaves}` : '—'}</strong>
              <span>Passed in test runs</span>
              <small>
                {runSummary?.run
                  ? `${runSummary.failed} failed · ${runSummary.blocked} blocked · ${runSummary.leaves - runSummary.run} not run`
                  : 'No test results yet'}
              </small>
            </div>
            {matrixCoverage(store, matrix, verdictsOf(matrix)).map(c => (
              <div key={c.stage}>
                <strong>{c.total ? `${c.percent}%` : '—'}</strong>
                <span>{STAGE_LABELS[c.stage]}</span>
                <small>
                  {c.done}/{c.total} complete{c.excluded ? ` · ${c.excluded} N/A` : ''}
                </small>
              </div>
            ))}
          </div>
          <nav className="rtm-tabs" aria-label="RTM views">
            {(['matrix', 'tests', 'runs', 'defects', 'release', 'coverage', 'impact', 'history'] as const).map(t => (
              <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
                {
                  {
                    matrix: 'RTM matrix',
                    tests: 'Test cases',
                    runs: 'Test runs',
                    defects: 'Defects',
                    release: 'Release readiness',
                    coverage: 'Coverage',
                    impact: 'Change impact',
                    history: 'Activity history',
                  }[t]
                }
                {t === 'tests' && caseCoverage && <span>{caseCoverage.active}</span>}
                {t === 'defects' && openDefects > 0 && <span>{openDefects}</span>}
                {t === 'runs' && runs.runs.some(run => run.status === 'Open') && (
                  <span>{runs.runs.filter(run => run.status === 'Open').length}</span>
                )}
                {t === 'impact' && matrix.requirements.some(r => r.needsReview) && (
                  <span>{matrix.requirements.filter(r => r.needsReview).length}</span>
                )}
              </button>
            ))}
          </nav>
          {tab === 'matrix' && (
            <>
              <div className="rtm-toolbar">
                <label className="rtm-search">
                  <Search size={16} />
                  <input
                    value={rowQuery}
                    onChange={e => setRowQuery(e.target.value)}
                    placeholder="Find a requirement…"
                    aria-label="Search requirements"
                  />
                </label>
                <div>
                  {writable && (
                    <>
                      <div className="rtm-entry-mode" role="group" aria-label="Requirement entry mode">
                        <button
                          className={entryMode === 'manual' ? 'active' : ''}
                          aria-pressed={entryMode === 'manual'}
                          onClick={() => setEntryMode('manual')}
                        >
                          Manual
                        </button>
                        <button
                          className={entryMode === 'ai' ? 'active' : ''}
                          aria-pressed={entryMode === 'ai'}
                          onClick={() => setEntryMode('ai')}
                        >
                          AI-assisted
                        </button>
                      </div>
                      {entryMode === 'ai' ? (
                        <button className="primary" disabled={busy} onClick={() => setAiImport(true)}>
                          <Upload size={16} />
                          Add from documents
                        </button>
                      ) : (
                        <>
                          <button className="secondary" disabled={busy} onClick={() => importInput.current?.click()}>
                            <Upload size={16} />
                            Import
                          </button>
                          <button className="primary" onClick={() => setReqEditor({})}>
                            <Plus size={16} />
                            Add requirement
                          </button>
                        </>
                      )}
                    </>
                  )}
                  <button className="secondary" onClick={downloadRtmTemplate}>
                    Import template
                  </button>
                  <input
                    ref={importInput}
                    type="file"
                    accept=".csv,.xlsx"
                    hidden
                    onChange={e => {
                      const f = e.target.files?.[0]
                      e.target.value = ''
                      if (f) void importFile(f)
                    }}
                  />
                </div>
              </div>
              <div className="panel rtm-matrix-scroll">
                <table className="rtm-matrix-table">
                  <thead>
                    <tr>
                      <th>Procedure / Requirement</th>
                      <th>Environment</th>
                      <th>Priority</th>
                      {RTM_STAGES.map(s => (
                        <th key={s}>{STAGE_LABELS[s]}</th>
                      ))}
                      {writable && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {orderedRequirements(matrix.requirements)
                      .filter(({ requirement }) => rowVisible(requirement))
                      .map(({ requirement: req, depth }) => {
                        const children = matrix.requirements.some(r => r.parentId === req.id)
                        return (
                          <tr key={req.id}>
                            <td>
                              <div className="rtm-requirement-title" style={{ paddingLeft: Math.min(depth, 6) * 16 }}>
                                {children && (
                                  <button
                                    className="icon-button"
                                    aria-label={collapsed.has(req.id) ? `Expand ${req.code}` : `Collapse ${req.code}`}
                                    onClick={() =>
                                      setCollapsed(old => {
                                        const n = new Set(old)
                                        if (n.has(req.id)) n.delete(req.id)
                                        else n.add(req.id)
                                        return n
                                      })
                                    }
                                  >
                                    {collapsed.has(req.id) ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                                  </button>
                                )}
                                <div>
                                  <small>
                                    {req.code} · r{req.revision}
                                  </small>
                                  <strong title={req.description}>{req.title}</strong>
                                  {req.needsReview && (
                                    <span className="rtm-attention">
                                      <AlertTriangle size={13} />
                                      Impact review
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td>{req.environment || '—'}</td>
                            <td>{req.priority}</td>
                            {RTM_STAGES.map(stage => {
                              const result = stageResult(store, matrix, req, stage, verdictsOf(matrix))
                              return (
                                <td key={stage}>
                                  <button
                                    className="rtm-stage-cell"
                                    onClick={() => setStageEditor({ reqId: req.id, stage })}
                                  >
                                    <Status value={result.status} />
                                    <small>
                                      {result.run ? (
                                        <>
                                          <ListChecks size={12} />
                                          {result.run.passed}/{result.run.total} cases passed
                                        </>
                                      ) : result.linked.length ? (
                                        <>
                                          <Link2 size={12} />
                                          {result.done}/{result.total} work units
                                        </>
                                      ) : (
                                        'Manual'
                                      )}
                                      {result.overridden ? ' · Override' : ''}
                                    </small>
                                    {req.phases[stage].code && <small>{req.phases[stage].code}</small>}
                                  </button>
                                </td>
                              )
                            })}
                            {writable && (
                              <td>
                                <div className="rtm-row-actions">
                                  <button
                                    className="icon-button"
                                    aria-label={`Edit ${req.code}`}
                                    onClick={() => setReqEditor({ id: req.id })}
                                  >
                                    <Pencil size={15} />
                                  </button>
                                  <button
                                    className="icon-button"
                                    aria-label={`Add child to ${req.code}`}
                                    onClick={() => setReqEditor({ parentId: req.id })}
                                  >
                                    <Plus size={15} />
                                  </button>
                                  <button
                                    className="icon-button"
                                    aria-label={`Remove ${req.code}`}
                                    disabled={busy}
                                    onClick={() => {
                                      if (children) {
                                        setError('Remove or reparent child requirements first.')
                                        return
                                      }
                                      if (
                                        store.items.some(t =>
                                          t.rtmLinks?.some(l => l.matrixId === matrix.id && l.requirementId === req.id),
                                        )
                                      ) {
                                        setError('Unlink this requirement’s tasks before removing it.')
                                        return
                                      }
                                      if (
                                        window.confirm(
                                          `Remove ${req.code} — ${req.title}? This is recorded in history.`,
                                        )
                                      )
                                        void action(() =>
                                          saveMatrix({
                                            ...matrix,
                                            requirements: matrix.requirements.filter(r => r.id !== req.id),
                                          }),
                                        )
                                    }}
                                  >
                                    <X size={15} />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        )
                      })}
                  </tbody>
                </table>
                {!matrix.requirements.length && (
                  <div className="rtm-empty">
                    <h3>Start with your first requirement</h3>
                    <p>Add a procedure and its child requirements, or import a CSV / Excel file using the template.</p>
                  </div>
                )}
              </div>
              <p className="rtm-hint">
                Select a stage to inspect linked work and references. A completed QA task shows Done; Passed requires an
                explicit passing result. Coverage excludes stages marked Not Applicable.
              </p>
            </>
          )}
          {tab === 'tests' && (
            <TestCasesTab
              matrix={matrix}
              tests={tests}
              writable={writable}
              onOpen={setCaseEditor}
              onImport={() => setCaseImport(true)}
              latest={runs.ready ? runs.latest : undefined}
              onSuggest={() => setCaseSuggest({})}
            />
          )}
          {tab === 'release' && (
            <ReleaseReadinessTab
              key={matrix.id}
              matrix={matrix}
              tests={tests}
              runs={runs}
              defects={defects.error ? undefined : defects}
              writable={writable}
              onNotice={message => {
                setNotice(message)
                setError('')
              }}
            />
          )}
          {tab === 'defects' && (
            <DefectsTab
              matrix={matrix}
              people={people}
              tests={tests}
              defects={defects}
              writable={writable}
              onOpen={setDefectEditor}
            />
          )}
          {tab === 'runs' && (
            <TestRunsTab
              key={matrix.id}
              matrix={matrix}
              people={people}
              tests={tests}
              runs={runs}
              writable={writable}
              currentUserId={currentUserId}
              defects={defects.error ? undefined : defects}
              onDefect={setDefectEditor}
              onNotice={message => {
                setNotice(message)
                setError('')
              }}
            />
          )}
          {tab === 'coverage' && (
            <div className="panel rtm-insights">
              <h3>Traceability gaps</h3>
              <p>
                Checks include missing FSD/test references, blocked or failed work, development awaiting testing,
                overrides, and requirements awaiting review.
              </p>
              {matrix.requirements
                .filter(r => requirementAttention(store, matrix, r, verdictsOf(matrix)).length)
                .map(r => (
                  <article key={r.id}>
                    <strong>
                      {r.code} — {r.title}
                    </strong>
                    <ul>
                      {requirementAttention(store, matrix, r, verdictsOf(matrix)).map(reason => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                    <button
                      className="secondary compact"
                      onClick={() => {
                        setTab('matrix')
                        setRowQuery(r.code)
                      }}
                    >
                      View requirement
                    </button>
                  </article>
                ))}
              {!attentionCount(matrix) && (
                <p>
                  No coverage gaps found
                  {matrix.requirements.length ? '.' : ' — add requirements to start tracking coverage.'}
                </p>
              )}
              {caseCoverage && caseCoverage.uncovered.length > 0 && (
                <article>
                  <strong>
                    {`${caseCoverage.uncovered.length} requirement${caseCoverage.uncovered.length === 1 ? '' : 's'} without a test case`}
                  </strong>
                  <ul>
                    {caseCoverage.uncovered.map(r => (
                      <li key={r.id}>
                        {r.code} — {r.title}
                      </li>
                    ))}
                  </ul>
                  <button className="secondary compact" onClick={() => setTab('tests')}>
                    Open test cases
                  </button>
                </article>
              )}
            </div>
          )}
          {tab === 'impact' && (
            <div className="panel rtm-insights">
              <h3>Requirement changes awaiting review</h3>
              <p>
                Review stage references and linked work when a requirement changes. A review flag does not change
                completed task results or approvals automatically.
              </p>
              {matrix.requirements
                .filter(r => r.needsReview)
                .map(r => (
                  <article key={r.id}>
                    <strong>
                      {r.code} — {r.title} · revision {r.revision}
                    </strong>
                    <div className="rtm-impact-stages">
                      {RTM_STAGES.map(stage => {
                        const result = stageResult(store, matrix, r, stage, verdictsOf(matrix))
                        return (
                          <button
                            className="secondary"
                            key={stage}
                            onClick={() => setStageEditor({ reqId: r.id, stage })}
                          >
                            {STAGE_LABELS[stage]}
                            <small>
                              {result.status} · {result.linked.length} links
                              {r.phases[stage].code ? ` · ${r.phases[stage].code}` : ''}
                            </small>
                          </button>
                        )
                      })}
                    </div>
                    {writable && (
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() =>
                          void action(() =>
                            saveMatrix({
                              ...matrix,
                              requirements: matrix.requirements.map(req =>
                                req.id === r.id ? { ...req, needsReview: false } : req,
                              ),
                            }),
                          )
                        }
                      >
                        Mark impact reviewed
                      </button>
                    )}
                  </article>
                ))}
              {!matrix.requirements.some(r => r.needsReview) && <p>No requirements are awaiting impact review.</p>}
            </div>
          )}
          {tab === 'history' && (
            <div className="panel rtm-history">
              <h3>Activity history</h3>
              <p>
                Requirement edits, link changes, manual overrides, and calculated stage transitions. The latest 10,000
                events are retained; Excel includes the stored history.
              </p>
              {matrix.history.slice(0, historyLimit).map(event => (
                <article key={event.id}>
                  <div>
                    <strong>{event.actorName}</strong>
                    <time>{new Date(event.at).toLocaleString()}</time>
                  </div>
                  <p>{event.summary}</p>
                  {event.taskIds?.length ? <small>Work IDs: {event.taskIds.join(', ')}</small> : null}
                </article>
              ))}
              {!matrix.history.length && <p>No recorded changes yet.</p>}
              {matrix.history.length > historyLimit && (
                <button className="secondary" onClick={() => setHistoryLimit(n => n + 100)}>
                  Show more
                </button>
              )}
            </div>
          )}
        </>
      )}
      {matrixEditor && (
        <MatrixEditor
          value={matrixEditor === 'edit' ? matrix : undefined}
          store={store}
          context={{
            clientId: context.clientId || client || undefined,
            projectId: context.projectId || project || undefined,
          }}
          onClose={() => setMatrixEditor(null)}
          onSave={async value => {
            await saveMatrix(value)
            openMatrix(value.id)
          }}
        />
      )}
      {matrix && caseEditor && (
        <TestCaseEditor
          key={caseEditor.id || `new:${caseEditor.requirementId || ''}`}
          matrix={matrix}
          store={store}
          tests={tests}
          value={tests.cases.find(c => c.id === caseEditor.id)}
          requirementId={caseEditor.requirementId}
          writable={writable}
          onClose={() => setCaseEditor(null)}
          onSaved={message => {
            setNotice(message)
            setError('')
            // A retired, deleted or relinked case changes what the latest results say about requirements.
            testVerdicts.reload()
            runs.reload()
          }}
          history={caseEditor.id ? <CaseRunHistory caseId={caseEditor.id} /> : undefined}
        />
      )}
      {matrix && defectEditor && (
        <DefectEditor
          key={defectEditor.id || defectEditor.raisedFrom || 'new'}
          matrix={matrix}
          people={people}
          tests={tests}
          runs={runs}
          defects={defects}
          value={defects.defects.find(item => item.id === defectEditor.id)}
          draft={defectEditor.draft}
          raisedFrom={defectEditor.raisedFrom}
          writable={writable}
          onClose={() => setDefectEditor(null)}
          onSaved={message => {
            setNotice(message)
            setError('')
          }}
        />
      )}
      {matrix && caseSuggest && writable && (
        <TestCaseSuggest
          key={caseSuggest.requirementId || 'all'}
          matrix={matrix}
          tests={tests}
          requirementId={caseSuggest.requirementId}
          onClose={() => setCaseSuggest(null)}
          onDone={message => {
            setNotice(message)
            setError('')
            testVerdicts.reload()
          }}
        />
      )}
      {matrix && caseImport && writable && (
        <TestCaseImport
          key={matrix.id}
          matrix={matrix}
          tests={tests}
          onClose={() => setCaseImport(false)}
          onDone={message => {
            setNotice(message)
            setError('')
          }}
        />
      )}
      {matrix && aiImport && writable && (
        <RtmAiImport
          key={matrix.id}
          matrix={matrix}
          onClose={() => setAiImport(false)}
          onSave={value => saveMatrix(value)}
        />
      )}
      {matrix && reqEditor && (
        <RequirementEditor
          matrix={matrix}
          value={formReq}
          parentId={reqEditor.parentId}
          onClose={() => setReqEditor(null)}
          onSave={async req => {
            const exists = matrix.requirements.some(r => r.id === req.id)
            const number = Number(req.code.match(/^REQ-(\d+)$/)?.[1] || 0)
            await saveMatrix({
              ...matrix,
              requirements: exists
                ? matrix.requirements.map(r => (r.id === req.id ? req : r))
                : [...matrix.requirements, req],
              nextRequirementNumber: Math.max(matrix.nextRequirementNumber, number + 1),
            })
          }}
        />
      )}
      {matrix && stageEditor && stageReq && (
        <StageEditor
          key={`${matrix.id}:${stageReq.id}:${stageEditor.stage}`}
          matrix={matrix}
          req={stageReq}
          stage={stageEditor.stage}
          store={store}
          canEdit={writable}
          canLink={canLink}
          canOverride={canOverride}
          onOpenTask={onOpenTask}
          onClose={() => setStageEditor(null)}
          verdicts={verdictsOf(matrix)}
          testCases={
            stageEditor.stage === 'testing' ? (
              <>
                <RequirementTestCases
                  matrix={matrix}
                  requirementId={stageReq.id}
                  tests={tests}
                  writable={writable}
                  latest={runs.ready ? runs.latest : undefined}
                  onSuggest={requirementId => {
                    setStageEditor(null)
                    setCaseSuggest({ requirementId })
                  }}
                  onOpen={editor => {
                    setStageEditor(null)
                    setCaseEditor(editor)
                  }}
                />
                <RequirementDefects
                  matrix={matrix}
                  requirementId={stageReq.id}
                  defects={defects}
                  onOpen={editor => {
                    setStageEditor(null)
                    setDefectEditor(editor)
                  }}
                />
              </>
            ) : undefined
          }
          onSave={async (phase, items) => {
            const next = {
              ...matrix,
              requirements: matrix.requirements.map(r =>
                r.id === stageReq.id ? { ...r, phases: { ...r.phases, [stageEditor.stage]: phase } } : r,
              ),
            }
            await saveMatrix(next, stableRecord(items) === stableRecord(store.items) ? undefined : items)
          }}
        />
      )}
      {matrix && imported && (
        <Dialog title="Review import" onClose={() => setImported(null)} busy={busy}>
          <p>
            <strong>{imported.filename}</strong> · {imported.requirements.length} new requirements
          </p>
          <p>
            Imports create new requirements with manual stage statuses and references. Existing task links and history
            are not imported. Review the preview before saving.
          </p>
          <div className="rtm-import-preview">
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Requirement</th>
                  <th>Priority</th>
                </tr>
              </thead>
              <tbody>
                {imported.requirements.map(r => (
                  <tr key={r.id}>
                    <td>{r.code}</td>
                    <td>{r.title}</td>
                    <td>{r.priority}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {error && (
            <p className="rtm-error" role="alert">
              {error}
            </p>
          )}
          <footer className="rtm-dialog-actions">
            <button className="secondary" disabled={busy} onClick={() => setImported(null)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  await saveMatrix({
                    ...matrix,
                    requirements: [...matrix.requirements, ...imported.requirements],
                    nextRequirementNumber: imported.nextNumber,
                  })
                  setImported(null)
                })
              }
            >
              {busy ? 'Importing…' : 'Import requirements'}
            </button>
          </footer>
        </Dialog>
      )}
    </section>
  )
}
