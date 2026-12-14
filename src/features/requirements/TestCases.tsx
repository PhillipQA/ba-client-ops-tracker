// Requirements & Traceability › Test cases: the RTM's test cases (list, filters, editor, import) and the small views
// that show them elsewhere on the RTM page (a requirement's Testing stage, the Coverage tab).
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, FileSpreadsheet, Plus, Search, Sparkles, Trash2, Upload, X } from 'lucide-react'
import { useModalDialog } from '../../shared/ui/useModalDialog'
import { orderedRequirements, type RtmMatrix, type RtmStore } from './rtm'
import { readRtmImport } from './rtm-export'
import {
  byCode,
  casesForRequirement,
  cleanTestCase,
  guessImportMapping,
  IMPORT_FIELDS,
  rowsToTestCases,
  sourceLinkLabel,
  TEST_CASE_LIMITS,
  TEST_CASE_PRIORITIES,
  TEST_CASE_STATUSES,
  TEST_CASE_TYPES,
  testCaseCoverage,
  type ImportMapping,
  type RtmTestCase,
  type TestCaseFields,
} from './testCases'
import { CASE_RESULTS, type ResultLine } from './testRuns'
import { requestJson, type HttpMethod } from '../../shared/http'

const API = '/api/requirements/test-cases'
/** A JSON request to the app's server; the server's error message when it refuses. */
export function request(url: string, method = 'GET', body?: unknown, signal?: AbortSignal) {
  return requestJson(url, {
    method: method as HttpMethod,
    body,
    signal,
    fallback: 'Test cases are unavailable right now. Try again in a moment.',
  })
}

/** The open RTM's test cases, loaded from the server when the RTM opens, with save, delete and import. */
export function useRtmTestCases(matrixId: string | undefined) {
  const [cases, setCases] = useState<RtmTestCase[]>([]),
    [loaded, setLoaded] = useState(''),
    [error, setError] = useState(''),
    [version, setVersion] = useState(0)
  useEffect(() => {
    setCases([])
    setLoaded('')
    setError('')
    if (!matrixId) return
    const controller = new AbortController()
    request(`${API}?matrixId=${encodeURIComponent(matrixId)}`, 'GET', undefined, controller.signal)
      .then(result => {
        setCases(result.testCases || [])
        setLoaded(matrixId)
      })
      .catch(e => {
        if (!controller.signal.aborted) setError((e as Error).message)
      })
    return () => controller.abort()
  }, [matrixId, version])
  const put = (saved: RtmTestCase) =>
    setCases(list => [...list.filter(item => item.id !== saved.id), saved].sort(byCode))
  return {
    cases,
    ready: Boolean(matrixId) && loaded === matrixId,
    error,
    reload: () => setVersion(v => v + 1),
    async save(fields: TestCaseFields, existing?: RtmTestCase) {
      const result = existing
        ? await request(`${API}/${existing.id}`, 'PUT', { testCase: fields, revision: existing.revision })
        : await request(API, 'POST', { matrixId, testCase: fields })
      put(result.testCase)
      return result.testCase as RtmTestCase
    },
    async remove(testCase: RtmTestCase) {
      await request(`${API}/${testCase.id}`, 'DELETE')
      setCases(list => list.filter(item => item.id !== testCase.id))
    },
    async importMany(testCases: Partial<TestCaseFields>[]) {
      const result = await request(`${API}/import`, 'POST', { matrixId, testCases })
      setVersion(v => v + 1)
      return result as { created: number; skipped: { index: number; reason: string }[] }
    },
  }
}
export type TestCaseStore = ReturnType<typeof useRtmTestCases>

export function Modal({
  title,
  onClose,
  busy,
  children,
  className = '',
}: {
  title: string
  onClose: () => void
  busy: boolean
  children: ReactNode
  /** Another class for the dialog, such as a wider one. */
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useModalDialog(ref)
  return (
    <dialog
      ref={ref}
      className={`rtm-dialog rtm-case-dialog ${className}`.trim()}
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
export const statusClass = (value: string) => `rtm-status rtm-status-${value.toLowerCase().replace(/[^a-z]+/g, '-')}`
const codesOf = (matrix: RtmMatrix, ids: string[]) =>
  ids
    .map(id => matrix.requirements.find(r => r.id === id)?.code)
    .filter(Boolean)
    .join(', ')

/** The Test cases tab: every test case of the RTM, with filters, and the way to add or import more. */
export function TestCasesTab({
  matrix,
  tests,
  writable,
  onOpen,
  onImport,
  latest,
  onSuggest,
}: {
  matrix: RtmMatrix
  tests: TestCaseStore
  writable: boolean
  onOpen: (editor: { id?: string; requirementId?: string }) => void
  onImport: () => void
  /** Opens Suggest with AI (TestCaseSuggest.tsx). */
  onSuggest?: () => void
  /** Each case's latest finished result in a test run, by case id (when test runs are available). */
  latest?: Record<string, ResultLine>
}) {
  const [query, setQuery] = useState(''),
    [requirement, setRequirement] = useState(''),
    [type, setType] = useState(''),
    [priority, setPriority] = useState(''),
    [status, setStatus] = useState('active'),
    [result, setResult] = useState('')
  const ordered = useMemo(() => orderedRequirements(matrix.requirements), [matrix.requirements])
  const shown = tests.cases.filter(item => {
    const term = query.trim().toLowerCase()
    return (
      (!term || `${item.code} ${item.title} ${codesOf(matrix, item.requirementIds)}`.toLowerCase().includes(term)) &&
      (!requirement ||
        (requirement === 'none'
          ? !item.requirementIds.length
          : casesForRequirement(matrix, requirement, [item]).length > 0)) &&
      (!type || item.type === type) &&
      (!priority || item.priority === priority) &&
      (status === 'all' ? true : status === 'active' ? item.status !== 'Retired' : item.status === status) &&
      (!result || (latest?.[item.id]?.status || 'Not run') === result)
    )
  })
  const coverage = testCaseCoverage(matrix, tests.cases)
  if (tests.error)
    return (
      <div className="panel rtm-insights">
        <p className="rtm-error" role="alert">
          {tests.error}
        </p>
        <button type="button" className="secondary compact" onClick={tests.reload}>
          Try again
        </button>
      </div>
    )
  return (
    <div className="rtm-cases">
      <div className="rtm-toolbar">
        <label className="rtm-search">
          <Search size={16} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Find a test case…"
            aria-label="Search test cases"
          />
        </label>
        <div>
          {writable && (
            <>
              {onSuggest && (
                <button type="button" className="secondary" onClick={onSuggest}>
                  <Sparkles size={16} />
                  Suggest with AI
                </button>
              )}
              <button type="button" className="secondary" onClick={onImport}>
                <Upload size={16} />
                Import
              </button>
              <button type="button" className="primary" onClick={() => onOpen({})}>
                <Plus size={16} />
                Add test case
              </button>
            </>
          )}
        </div>
      </div>
      <div className="rtm-case-filters">
        <select value={requirement} onChange={e => setRequirement(e.target.value)} aria-label="Requirement">
          <option value="">All requirements</option>
          <option value="none">Not linked to a requirement</option>
          {ordered.map(({ requirement: r, depth }) => (
            <option key={r.id} value={r.id}>
              {' '.repeat(depth)}
              {r.code} — {r.title}
            </option>
          ))}
        </select>
        <select value={type} onChange={e => setType(e.target.value)} aria-label="Type">
          <option value="">All types</option>
          {TEST_CASE_TYPES.map(t => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select value={priority} onChange={e => setPriority(e.target.value)} aria-label="Priority">
          <option value="">All priorities</option>
          {TEST_CASE_PRIORITIES.map(p => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Status">
          <option value="active">Draft and Ready</option>
          {TEST_CASE_STATUSES.map(s => (
            <option key={s}>{s}</option>
          ))}
          <option value="all">All, retired too</option>
        </select>
        {latest && (
          <select value={result} onChange={e => setResult(e.target.value)} aria-label="Latest result">
            <option value="">Any latest result</option>
            {CASE_RESULTS.filter(r => r !== 'In progress').map(r => (
              <option key={r} value={r}>
                {r === 'Not run' ? 'Never run' : r}
              </option>
            ))}
          </select>
        )}
        <span className="rtm-case-count">
          {tests.ready
            ? `${coverage.covered} of ${coverage.checked} requirements have a test case · ${coverage.active} active cases`
            : 'Loading test cases…'}
        </span>
      </div>
      <div className="rtm-matrix-scroll">
        <table className="rtm-case-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Title</th>
              <th>Requirements</th>
              <th>Type</th>
              <th>Priority</th>
              <th>Steps</th>
              <th>Status</th>
              {latest && <th>Latest result</th>}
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
                <td>{codesOf(matrix, item.requirementIds) || <span className="rtm-case-muted">Not linked</span>}</td>
                <td>{item.type}</td>
                <td>{item.priority}</td>
                <td>{item.steps.length}</td>
                <td>
                  <span className={statusClass(item.status)}>{item.status}</span>
                </td>
                {latest && (
                  <td>
                    <LatestResult line={latest[item.id]} />
                  </td>
                )}
                <td className="rtm-case-muted">
                  {item.updatedByName} · {new Date(item.updatedAt).toLocaleDateString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {tests.ready && !shown.length && (
          <div className="rtm-empty">
            {tests.cases.length ? (
              <p>No test case matches these filters.</p>
            ) : (
              <>
                <h3>No test cases yet</h3>
                <p>
                  Add test cases under the requirements they check, or import the team's test case sheet (Excel or CSV),
                  such as one made in Document Creation.
                </p>
              </>
            )}
          </div>
        )}
      </div>
      {tests.ready && coverage.uncovered.length > 0 && (
        <section className="panel rtm-insights rtm-case-gaps" aria-label="Requirements without a test case">
          <h3>
            {coverage.uncovered.length} requirement{coverage.uncovered.length === 1 ? '' : 's'} without a test case
          </h3>
          <ul>
            {coverage.uncovered.map(r => (
              <li key={r.id}>
                <span>
                  {r.code} — {r.title}
                </span>
                {writable && (
                  <button type="button" className="secondary compact" onClick={() => onOpen({ requirementId: r.id })}>
                    <Plus size={14} />
                    Add
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

const blank = (requirementId?: string): TestCaseFields => ({
  code: '',
  title: '',
  requirementIds: requirementId ? [requirementId] : [],
  type: 'Functional',
  priority: 'Medium',
  status: 'Draft',
  preconditions: '',
  testData: '',
  steps: [{ action: '', expected: '' }],
  ownerId: '',
  sourceLinks: [],
})

/** Add or edit one test case: its details, the requirements it checks, and its steps. */
export function TestCaseEditor({
  matrix,
  store,
  tests,
  value,
  requirementId,
  writable,
  onClose,
  onSaved,
  history,
}: {
  matrix: RtmMatrix
  store: RtmStore
  tests: TestCaseStore
  value?: RtmTestCase
  requirementId?: string
  writable: boolean
  onClose: () => void
  onSaved: (message: string) => void
  /** The case's results across test runs (TestRuns.tsx CaseRunHistory), for a saved case. */
  history?: ReactNode
}) {
  const [fields, setFields] = useState<TestCaseFields>(() =>
    value
      ? {
          code: value.code,
          title: value.title,
          requirementIds: value.requirementIds,
          type: value.type,
          priority: value.priority,
          status: value.status,
          preconditions: value.preconditions,
          testData: value.testData,
          steps: value.steps.length ? value.steps : [{ action: '', expected: '' }],
          ownerId: value.ownerId,
          sourceLinks: value.sourceLinks || [],
        }
      : blank(requirementId),
  )
  // Typed one link per line; split into the list when saving.
  const [linksText, setLinksText] = useState(() => (value?.sourceLinks || []).join('\n'))
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [find, setFind] = useState('')
  const set = (patch: Partial<TestCaseFields>) => setFields(current => ({ ...current, ...patch }))
  const setStep = (index: number, patch: Partial<TestCaseFields['steps'][number]>) =>
    set({ steps: fields.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)) })
  const move = (index: number, by: number) => {
    const steps = [...fields.steps]
    const [step] = steps.splice(index, 1)
    steps.splice(index + by, 0, step)
    set({ steps })
  }
  const ordered = orderedRequirements(matrix.requirements).filter(
    ({ requirement: r }) =>
      !find.trim() ||
      `${r.code} ${r.title}`.toLowerCase().includes(find.trim().toLowerCase()) ||
      fields.requirementIds.includes(r.id),
  )
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!writable || busy) return
    setError('')
    let clean: TestCaseFields
    try {
      clean = cleanTestCase(
        {
          ...fields,
          sourceLinks: linksText
            .split('\n')
            .map(line => line.trim())
            .filter(Boolean),
        },
        matrix,
      )
    } catch (e) {
      return setError((e as Error).message)
    }
    setBusy(true)
    try {
      const saved = await tests.save(clean, value)
      onSaved(value ? `${saved.code} saved.` : `${saved.code} added.`)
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
      !window.confirm(
        `Delete ${value.code}? Its results in test runs are deleted too, and this can't be undone. Retire it to keep it and its results on file.`,
      )
    )
      return
    setBusy(true)
    setError('')
    try {
      await tests.remove(value)
      onSaved(`${value.code} deleted.`)
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <Modal title={value ? `Edit ${value.code}` : 'Add test case'} onClose={onClose} busy={busy}>
      <form onSubmit={submit}>
        <fieldset className="form-grid" disabled={!writable || busy}>
          <label>
            Test case ID
            <input
              value={fields.code}
              onChange={e => set({ code: e.target.value })}
              maxLength={TEST_CASE_LIMITS.code}
              placeholder="Next TC-number"
            />
            <small>Leave blank for the next TC-number.</small>
          </label>
          <label>
            Status
            <select value={fields.status} onChange={e => set({ status: e.target.value as TestCaseFields['status'] })}>
              {TEST_CASE_STATUSES.map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <small>Ready needs at least one step with an action and an expected result.</small>
          </label>
          <label className="span-2">
            Title
            <input
              value={fields.title}
              onChange={e => set({ title: e.target.value })}
              required
              maxLength={TEST_CASE_LIMITS.title}
              autoFocus
              placeholder="Lock the cashier after 5 wrong PINs"
            />
          </label>
          <label>
            Type
            <select value={fields.type} onChange={e => set({ type: e.target.value as TestCaseFields['type'] })}>
              {TEST_CASE_TYPES.map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select
              value={fields.priority}
              onChange={e => set({ priority: e.target.value as TestCaseFields['priority'] })}
            >
              {TEST_CASE_PRIORITIES.map(p => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <div className="span-2 rtm-case-requirements">
            <span className="rtm-case-label">
              Requirements it checks <small>{fields.requirementIds.length} selected</small>
            </span>
            <input
              value={find}
              onChange={e => setFind(e.target.value)}
              placeholder="Find a requirement…"
              aria-label="Find a requirement"
            />
            <div className="rtm-case-pick" role="group" aria-label="Requirements it checks">
              {ordered.map(({ requirement: r, depth }) => (
                <label key={r.id} style={{ paddingLeft: 8 + depth * 16 }}>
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
                  <span>
                    <b>{r.code}</b> {r.title}
                  </span>
                </label>
              ))}
              {!matrix.requirements.length && <p className="rtm-case-muted">Add requirements to this RTM first.</p>}
            </div>
          </div>
          <label className="span-2">
            Preconditions
            <textarea
              value={fields.preconditions}
              onChange={e => set({ preconditions: e.target.value })}
              rows={2}
              maxLength={TEST_CASE_LIMITS.text}
              placeholder="Data, role or setup needed before the first step"
            />
          </label>
          <div className="span-2 rtm-case-steps">
            <span className="rtm-case-label">Steps</span>
            <ol>
              {fields.steps.map((step, index) => (
                <li key={index}>
                  <span className="rtm-case-step-number">{index + 1}</span>
                  <textarea
                    value={step.action}
                    onChange={e => setStep(index, { action: e.target.value })}
                    rows={2}
                    maxLength={TEST_CASE_LIMITS.step}
                    placeholder="Action"
                    aria-label={`Step ${index + 1} action`}
                  />
                  <textarea
                    value={step.expected}
                    onChange={e => setStep(index, { expected: e.target.value })}
                    rows={2}
                    maxLength={TEST_CASE_LIMITS.step}
                    placeholder="Expected result"
                    aria-label={`Step ${index + 1} expected result`}
                  />
                  <span className="rtm-case-step-actions">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Move step ${index + 1} up`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Move step ${index + 1} down`}
                      disabled={index === fields.steps.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown size={15} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove step ${index + 1}`}
                      disabled={fields.steps.length === 1}
                      onClick={() => set({ steps: fields.steps.filter((_, i) => i !== index) })}
                    >
                      <Trash2 size={15} />
                    </button>
                  </span>
                </li>
              ))}
            </ol>
            {fields.steps.length < TEST_CASE_LIMITS.steps && (
              <button
                type="button"
                className="secondary compact"
                onClick={() => set({ steps: [...fields.steps, { action: '', expected: '' }] })}
              >
                <Plus size={14} />
                Add step
              </button>
            )}
          </div>
          <label>
            Test data
            <textarea
              value={fields.testData}
              onChange={e => set({ testData: e.target.value })}
              rows={2}
              maxLength={TEST_CASE_LIMITS.text}
            />
          </label>
          <label>
            Owner
            <select value={fields.ownerId} onChange={e => set({ ownerId: e.target.value })}>
              <option value="">Unassigned</option>
              {(store.accounts || []).map(a => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="span-2">
            Source links
            <textarea
              value={linksText}
              onChange={e => setLinksText(e.target.value)}
              rows={2}
              placeholder="https://gitlab.com/group/app/-/merge_requests/142"
            />
            <small>The merge requests, issues or commits this case checks, one https:// link per line.</small>
          </label>
          {value?.sourceLinks?.length ? (
            <p className="rtm-case-links span-2">
              {value.sourceLinks.map(link => (
                <a key={link} href={link} target="_blank" rel="noreferrer noopener">
                  {sourceLinkLabel(link)}
                </a>
              ))}
            </p>
          ) : null}
          {value && (
            <p className="rtm-hint span-2">
              Created by {value.createdByName} on {new Date(value.createdAt).toLocaleString()}; last changed by{' '}
              {value.updatedByName} on {new Date(value.updatedAt).toLocaleString()}.
            </p>
          )}
        </fieldset>
        {history}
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
              {busy ? 'Saving…' : value ? 'Save test case' : 'Add test case'}
            </button>
          )}
        </footer>
      </form>
    </Modal>
  )
}

/**
 * Import test cases from an Excel (.xlsx) or CSV file: the first sheet's first row is the header. Columns are matched
 * by name (the Document Creation test case workbook matches as it is) and can be changed before importing.
 */
export function TestCaseImport({
  matrix,
  tests,
  onClose,
  onDone,
}: {
  matrix: RtmMatrix
  tests: TestCaseStore
  onClose: () => void
  onDone: (message: string) => void
}) {
  const [file, setFile] = useState(''),
    [rows, setRows] = useState<string[][]>([]),
    [mapping, setMapping] = useState<ImportMapping | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [result, setResult] = useState<{ created: number; skipped: string[] } | null>(null)
  const header = rows[0] || []
  const parsed = mapping ? rowsToTestCases(rows, mapping, matrix) : { cases: [], problems: [] }
  const choose = async (picked?: File) => {
    if (!picked) return
    setError('')
    setResult(null)
    try {
      const read = await readRtmImport(picked)
      if (read.length < 2) throw new Error('The file has no rows under its header row.')
      setRows(read)
      setMapping(guessImportMapping(read[0] || []))
      setFile(picked.name)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const run = async () => {
    if (busy || !parsed.cases.length) return
    setBusy(true)
    setError('')
    try {
      const done = await tests.importMany(parsed.cases)
      const skipped = done.skipped.map(s => `${parsed.cases[s.index]?.title || `Case ${s.index + 1}`}: ${s.reason}`)
      setResult({ created: done.created, skipped })
      onDone(`${done.created} test case${done.created === 1 ? '' : 's'} imported.`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Import test cases" onClose={onClose} busy={busy}>
      <div className="rtm-import-preview rtm-case-import">
        <label className="rtm-case-file">
          <FileSpreadsheet size={18} />
          <span>
            <strong>{file || 'Choose an Excel (.xlsx) or CSV file'}</strong>
            <small>The first row holds the column names. Up to {TEST_CASE_LIMITS.import} test cases at a time.</small>
          </span>
          <input
            type="file"
            accept=".xlsx,.csv"
            aria-label="Test case file"
            onChange={e => void choose(e.target.files?.[0])}
          />
        </label>
        {mapping && !result && (
          <>
            <h3>Columns</h3>
            <div className="rtm-case-mapping">
              {IMPORT_FIELDS.map(field => (
                <label key={field.key}>
                  {field.label}
                  <select
                    value={mapping[field.key]}
                    onChange={e => setMapping({ ...mapping, [field.key]: Number(e.target.value) })}
                  >
                    <option value={-1}>Not in the file</option>
                    {header.map((name, i) => (
                      <option key={i} value={i}>
                        {name || `Column ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <p className="rtm-hint">
              Numbered lines in Steps become separate steps; numbered expected results pair with them, otherwise the
              expected result goes on the last step. Requirements are matched by their ID (REQ-001) or title. Cases come
              in as Draft; an ID already used in this RTM is left out.
            </p>
            <h3>
              {parsed.cases.length} test case{parsed.cases.length === 1 ? '' : 's'} ready
            </h3>
            {parsed.problems.length > 0 && (
              <ul className="rtm-case-problems">
                {parsed.problems.slice(0, 20).map(problem => (
                  <li key={problem}>{problem}</li>
                ))}
                {parsed.problems.length > 20 && <li>And {parsed.problems.length - 20} more.</li>}
              </ul>
            )}
            {parsed.cases.length > 0 && (
              <div className="rtm-matrix-scroll">
                <table className="rtm-case-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Title</th>
                      <th>Requirements</th>
                      <th>Steps</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.cases.slice(0, 8).map((item, i) => (
                      <tr key={i}>
                        <td>{item.code || 'Next TC'}</td>
                        <td>{item.title}</td>
                        <td>{codesOf(matrix, item.requirementIds || []) || 'Not linked'}</td>
                        <td>{item.steps?.length || 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
        {result && (
          <div className="rtm-case-result" role="status">
            <strong>
              {result.created} test case{result.created === 1 ? '' : 's'} imported.
            </strong>
            {result.skipped.length > 0 && (
              <ul className="rtm-case-problems">
                {result.skipped.map(line => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {error && (
          <p className="rtm-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className="rtm-dialog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>
          {result ? 'Close' : 'Cancel'}
        </button>
        {!result && (
          <button type="button" className="primary" disabled={busy || !parsed.cases.length} onClick={() => void run()}>
            {busy
              ? 'Importing…'
              : `Import ${parsed.cases.length || ''} test case${parsed.cases.length === 1 ? '' : 's'}`}
          </button>
        )}
      </footer>
    </Modal>
  )
}

/** A requirement's test cases, in its Testing stage: the ones linked to it or to its sub-requirements. */
export function RequirementTestCases({
  matrix,
  requirementId,
  tests,
  writable,
  onOpen,
  latest,
  onSuggest,
}: {
  matrix: RtmMatrix
  requirementId: string
  tests: TestCaseStore
  writable: boolean
  onOpen: (editor: { id?: string; requirementId?: string }) => void
  latest?: Record<string, ResultLine>
  onSuggest?: (requirementId: string) => void
}) {
  const cases = casesForRequirement(matrix, requirementId, tests.cases)
  return (
    <section className="rtm-case-linked" aria-label="Test cases">
      <div>
        <h3>Test cases</h3>
        {writable && (
          <div className="rtm-run-quick">
            {onSuggest && (
              <button type="button" className="secondary compact" onClick={() => onSuggest(requirementId)}>
                <Sparkles size={14} />
                Suggest
              </button>
            )}
            <button type="button" className="secondary compact" onClick={() => onOpen({ requirementId })}>
              <Plus size={14} />
              Add test case
            </button>
          </div>
        )}
      </div>
      {!tests.ready && !tests.error && <p className="rtm-hint">Loading test cases…</p>}
      {tests.error && <p className="rtm-hint">{tests.error}</p>}
      {tests.ready && !cases.length && <p className="rtm-hint">No test case checks this requirement yet.</p>}
      <ul>
        {cases.map(item => (
          <li key={item.id}>
            <button type="button" className="rtm-text-button" onClick={() => onOpen({ id: item.id })}>
              {item.code} · {item.title}
            </button>
            {latest ? (
              <LatestResult line={latest[item.id]} />
            ) : (
              <span className={statusClass(item.status)}>{item.status}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A case's latest result in a test run, or "Never run". */
export function LatestResult({ line }: { line?: Pick<ResultLine, 'status' | 'executedAt' | 'by'> }) {
  if (!line) return <span className="rtm-case-muted">Never run</span>
  return (
    <span
      className={statusClass(line.status)}
      title={`${line.by || 'Someone'} · ${line.executedAt ? new Date(line.executedAt).toLocaleString() : ''}`}
    >
      {line.status}
    </span>
  )
}
