// Requirements & Traceability › Defects: bugs raised from failed test cases in test runs, followed until a retest
// passes (a passing retest closes a fixed defect, a failing one reopens it; see defects.ts defectAfterResult).
import { useEffect, useState, type FormEvent } from 'react'
import { Bug, Plus, Search, Trash2, X } from 'lucide-react'
import { orderedRequirements, type RtmMatrix } from './rtm'
import {
  byUrgency,
  cleanDefect,
  defectsForRequirement,
  DEFECT_SEVERITIES,
  DEFECT_STATUSES,
  isOpenDefect,
  type DefectFields,
  type RtmDefect,
} from './defects'
import { TEST_CASE_PRIORITIES } from './testCases'
import { Modal, request, statusClass, type TestCaseStore } from './TestCases'
import { RUN_ENVIRONMENTS } from './testRuns'
import type { RunStore } from './TestRuns'

const API = '/api/requirements/defects'
type Person = { id: string; name: string }

/** The open RTM's defects, loaded when the RTM opens, with save and delete. */
export function useRtmDefects(matrixId: string | undefined) {
  const [defects, setDefects] = useState<RtmDefect[]>([]),
    [loaded, setLoaded] = useState(''),
    [error, setError] = useState(''),
    [version, setVersion] = useState(0)
  useEffect(() => {
    setDefects([])
    setLoaded('')
    setError('')
    if (!matrixId) return
    const controller = new AbortController()
    request(`${API}?matrixId=${encodeURIComponent(matrixId)}`, 'GET', undefined, controller.signal)
      .then(result => {
        setDefects(result.defects || [])
        setLoaded(matrixId)
      })
      .catch(e => {
        if (!controller.signal.aborted) setError((e as Error).message)
      })
    return () => controller.abort()
  }, [matrixId, version])
  const put = (saved: RtmDefect[]) =>
    setDefects(list => [...list.filter(item => !saved.some(s => s.id === item.id)), ...saved].sort(byUrgency))
  return {
    defects,
    ready: Boolean(matrixId) && loaded === matrixId,
    error,
    reload: () => setVersion(v => v + 1),
    /** Defects the server changed on its own (a retest closed or reopened them). */
    apply: put,
    async save(fields: DefectFields, existing?: RtmDefect, raisedFrom = '') {
      const result = existing
        ? await request(`${API}/${existing.id}`, 'PUT', { defect: fields, revision: existing.revision })
        : await request(API, 'POST', { matrixId, defect: fields, raisedFrom })
      put([result.defect])
      return result.defect as RtmDefect
    },
    async remove(defect: RtmDefect) {
      await request(`${API}/${defect.id}`, 'DELETE')
      setDefects(list => list.filter(item => item.id !== defect.id))
    },
  }
}
export type DefectStore = ReturnType<typeof useRtmDefects>
/** Which defect window is open: an existing defect, or a new one (perhaps filled in from a failed case). */
export type DefectEditorState = { id?: string; draft?: DefectFields; raisedFrom?: string }

const codesOf = (matrix: RtmMatrix, ids: string[]) =>
  ids
    .map(id => matrix.requirements.find(r => r.id === id)?.code)
    .filter(Boolean)
    .join(', ')

/** The Defects tab: the RTM's defects, open ones first by severity, with filters. */
export function DefectsTab({
  matrix,
  people,
  tests,
  defects,
  writable,
  onOpen,
}: {
  matrix: RtmMatrix
  people: Person[]
  tests: TestCaseStore
  defects: DefectStore
  writable: boolean
  onOpen: (editor: DefectEditorState) => void
}) {
  const [query, setQuery] = useState(''),
    [status, setStatus] = useState('open'),
    [severity, setSeverity] = useState('')
  if (defects.error)
    return (
      <div className="panel rtm-insights">
        <p className="rtm-error" role="alert">
          {defects.error}
        </p>
        <button type="button" className="secondary compact" onClick={defects.reload}>
          Try again
        </button>
      </div>
    )
  const caseCodes = (item: RtmDefect) =>
    [...new Set(item.links.map(link => tests.cases.find(c => c.id === link.caseId)?.code).filter(Boolean))].join(', ')
  const shown = defects.defects.filter(item => {
    const term = query.trim().toLowerCase()
    return (
      (!term || `${item.code} ${item.title} ${caseCodes(item)}`.toLowerCase().includes(term)) &&
      (status === 'all' || (status === 'open' ? isOpenDefect(item.status) : item.status === status)) &&
      (!severity || item.severity === severity)
    )
  })
  const open = defects.defects.filter(item => isOpenDefect(item.status)).length
  return (
    <div className="rtm-cases">
      <div className="rtm-toolbar">
        <label className="rtm-search">
          <Search size={16} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Find a defect…"
            aria-label="Search defects"
          />
        </label>
        {writable && (
          <button type="button" className="primary" onClick={() => onOpen({})}>
            <Plus size={16} />
            Add defect
          </button>
        )}
      </div>
      <div className="rtm-case-filters">
        <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Defect status">
          <option value="open">Open (not closed)</option>
          {DEFECT_STATUSES.map(s => (
            <option key={s}>{s}</option>
          ))}
          <option value="all">All</option>
        </select>
        <select value={severity} onChange={e => setSeverity(e.target.value)} aria-label="Severity">
          <option value="">All severities</option>
          {DEFECT_SEVERITIES.map(s => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <span className="rtm-case-count">
          {defects.ready ? `${open} open · ${defects.defects.length} in all` : 'Loading defects…'}
        </span>
      </div>
      <div className="rtm-matrix-scroll">
        <table className="rtm-case-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Title</th>
              <th>Severity</th>
              <th>Priority</th>
              <th>Status</th>
              <th>Assignee</th>
              <th>Test cases</th>
              <th>Requirements</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(item => (
              <tr key={item.id}>
                <td className="rtm-case-code">{item.code}</td>
                <td>
                  <button type="button" className="rtm-text-button" onClick={() => onOpen({ id: item.id })}>
                    {item.title}
                  </button>
                </td>
                <td>
                  <span className={statusClass(`severity ${item.severity}`)}>{item.severity}</span>
                </td>
                <td>{item.priority}</td>
                <td>
                  <span className={statusClass(`defect ${item.status}`)}>{item.status}</span>
                </td>
                <td>{people.find(p => p.id === item.assigneeId)?.name || '—'}</td>
                <td>{caseCodes(item) || '—'}</td>
                <td>{codesOf(matrix, item.requirementIds) || '—'}</td>
                <td className="rtm-case-muted">
                  {`${item.updatedByName} · ${new Date(item.updatedAt).toLocaleDateString()}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {defects.ready && !shown.length && (
          <div className="rtm-empty">
            {defects.defects.length ? (
              <p>No defect matches these filters.</p>
            ) : (
              <>
                <h3>No defects yet</h3>
                <p>
                  When a case fails in a test run, choose Raise defect in it: the defect is filled in from the failed
                  step. Mark it Fixed, and a passing retest of the case closes it; a failing one reopens it.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

const blank = (): DefectFields => ({
  title: '',
  severity: 'Major',
  priority: 'Medium',
  status: 'Open',
  stepsToReproduce: '',
  expected: '',
  actual: '',
  environment: '',
  build: '',
  assigneeId: '',
  requirementIds: [],
  links: [],
})

/** Add or edit a defect: details, status, assignee, the requirements and failed cases it is tied to, its history. */
export function DefectEditor({
  matrix,
  people,
  tests,
  runs,
  defects,
  value,
  draft,
  raisedFrom,
  writable,
  onClose,
  onSaved,
}: {
  matrix: RtmMatrix
  people: Person[]
  tests: TestCaseStore
  runs: RunStore
  defects: DefectStore
  value?: RtmDefect
  draft?: DefectFields
  raisedFrom?: string
  writable: boolean
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const [fields, setFields] = useState<DefectFields>(() => {
    if (!value) return draft || blank()
    return {
      title: value.title,
      severity: value.severity,
      priority: value.priority,
      status: value.status,
      stepsToReproduce: value.stepsToReproduce,
      expected: value.expected,
      actual: value.actual,
      environment: value.environment,
      build: value.build,
      assigneeId: value.assigneeId,
      requirementIds: value.requirementIds,
      links: value.links,
    }
  })
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const set = (patch: Partial<DefectFields>) => setFields(current => ({ ...current, ...patch }))
  const runName = (id: string) => runs.runs.find(run => run.id === id)?.name || 'a deleted run'
  const caseCode = (id: string) => tests.cases.find(c => c.id === id)?.code || 'A deleted case'
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!writable || busy) return
    setError('')
    let clean: DefectFields
    try {
      clean = cleanDefect(fields, {
        requirements: new Set(matrix.requirements.map(r => r.id)),
        cases: new Set([...tests.cases.map(c => c.id), ...(value?.links.map(l => l.caseId) || [])]),
        runs: new Set([...runs.runs.map(r => r.id), ...(value?.links.map(l => l.runId) || [])]),
      })
    } catch (e) {
      return setError((e as Error).message)
    }
    setBusy(true)
    try {
      const saved = await defects.save(clean, value, raisedFrom)
      onSaved(value ? `${saved.code} saved.` : `${saved.code} raised.`)
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const remove = async () => {
    if (
      !value ||
      busy ||
      !window.confirm(`Delete ${value.code}? This can't be undone. Set it to Won't fix to keep it.`)
    )
      return
    setBusy(true)
    try {
      await defects.remove(value)
      onSaved(`${value.code} deleted.`)
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={value ? `${value.code} · ${value.title}` : 'Raise a defect'} onClose={onClose} busy={busy}>
      <form onSubmit={submit}>
        <fieldset className="form-grid" disabled={!writable || busy}>
          <label className="span-2">
            Title
            <input value={fields.title} onChange={e => set({ title: e.target.value })} required autoFocus={!value} />
          </label>
          <label>
            Severity
            <select
              value={fields.severity}
              onChange={e => set({ severity: e.target.value as DefectFields['severity'] })}
            >
              {DEFECT_SEVERITIES.map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select
              value={fields.priority}
              onChange={e => set({ priority: e.target.value as DefectFields['priority'] })}
            >
              {TEST_CASE_PRIORITIES.map(p => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select value={fields.status} onChange={e => set({ status: e.target.value as DefectFields['status'] })}>
              {DEFECT_STATUSES.map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <small>Fixed waits for a retest: passing closes it, failing reopens it.</small>
          </label>
          <label>
            Assignee
            <select value={fields.assigneeId} onChange={e => set({ assigneeId: e.target.value })}>
              <option value="">Unassigned</option>
              {people.map(person => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Environment
            <select
              value={fields.environment}
              onChange={e => set({ environment: e.target.value as DefectFields['environment'] })}
            >
              <option value="">—</option>
              {RUN_ENVIRONMENTS.map(env => (
                <option key={env}>{env}</option>
              ))}
            </select>
          </label>
          <label>
            Build
            <input value={fields.build} onChange={e => set({ build: e.target.value })} />
          </label>
          <label className="span-2">
            Steps to reproduce
            <textarea
              rows={4}
              value={fields.stepsToReproduce}
              onChange={e => set({ stepsToReproduce: e.target.value })}
            />
          </label>
          <label>
            Expected result
            <textarea rows={3} value={fields.expected} onChange={e => set({ expected: e.target.value })} />
          </label>
          <label>
            Actual result
            <textarea rows={3} value={fields.actual} onChange={e => set({ actual: e.target.value })} />
          </label>
          <div className="span-2 rtm-case-requirements">
            <span className="rtm-case-label">Requirements</span>
            {orderedRequirements(matrix.requirements).map(({ requirement: r }) => (
              <label key={r.id} className="rtm-checkbox">
                <input
                  type="checkbox"
                  checked={fields.requirementIds.includes(r.id)}
                  onChange={e =>
                    set({
                      requirementIds: e.target.checked
                        ? [...fields.requirementIds, r.id]
                        : fields.requirementIds.filter(id => id !== r.id),
                    })
                  }
                />
                {`${r.code} — ${r.title}`}
              </label>
            ))}
          </div>
          <div className="span-2 rtm-defect-links">
            <span className="rtm-case-label">Seen in</span>
            {fields.links.length ? (
              <ul>
                {fields.links.map(link => (
                  <li key={`${link.caseId}|${link.runId}`}>
                    <span>{`${caseCode(link.caseId)} in ${link.runId ? runName(link.runId) : 'no run'}`}</span>
                    {writable && (
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Remove ${caseCode(link.caseId)}`}
                        onClick={() =>
                          set({
                            links: fields.links.filter(l => !(l.caseId === link.caseId && l.runId === link.runId)),
                          })
                        }
                      >
                        <X size={14} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <small className="rtm-case-muted">
                No failed test case yet. Raise defects from a run to tie them to the case.
              </small>
            )}
          </div>
        </fieldset>
        {value && (
          <section className="rtm-case-history" aria-label="Defect history">
            <strong>History</strong>
            <ul>
              {value.history.map((event, index) => (
                <li key={`${event.at}-${index}`}>
                  <span>{event.summary}</span>
                  <small>{`${event.byName} · ${new Date(event.at).toLocaleString()}`}</small>
                </li>
              ))}
            </ul>
          </section>
        )}
        {error && (
          <p className="rtm-error" role="alert">
            {error}
          </p>
        )}
        <footer className="rtm-dialog-actions">
          {value && writable && (
            <button type="button" className="secondary rtm-case-delete" disabled={busy} onClick={() => void remove()}>
              <Trash2 size={15} />
              Delete
            </button>
          )}
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            {writable ? 'Cancel' : 'Close'}
          </button>
          {writable && (
            <button className="primary" disabled={busy}>
              {busy ? 'Saving…' : value ? 'Save defect' : 'Raise defect'}
            </button>
          )}
        </footer>
      </form>
    </Modal>
  )
}

/** A requirement's open defects (with its sub-requirements'), in its Testing stage. */
export function RequirementDefects({
  matrix,
  requirementId,
  defects,
  onOpen,
}: {
  matrix: RtmMatrix
  requirementId: string
  defects: DefectStore
  onOpen: (editor: DefectEditorState) => void
}) {
  if (!defects.ready) return null
  const open = defectsForRequirement(matrix, requirementId, defects.defects)
  return (
    <section className="rtm-case-linked" aria-label="Open defects">
      <div>
        <h3>Open defects</h3>
      </div>
      {!open.length && <p className="rtm-hint">No open defect for this requirement.</p>}
      <ul>
        {open.map(item => (
          <li key={item.id}>
            <button type="button" className="rtm-text-button" onClick={() => onOpen({ id: item.id })}>
              <Bug size={13} />
              {`${item.code} · ${item.title}`}
            </button>
            <span className={statusClass(`defect ${item.status}`)}>{item.status}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
