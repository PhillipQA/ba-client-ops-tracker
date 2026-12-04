// Requirements & Traceability › Test runs: runs of the RTM's test cases against a build, running a case step by step,
// and what the latest results say: each case's history, and the Testing stage (see rtm.ts stageResult).
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  ArrowLeft,
  CheckCheck,
  Lock,
  Paperclip,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { orderedRequirements, type MatrixVerdicts, type RtmMatrix } from './rtm'
import { casesForRequirement, TEST_CASE_TYPES, type RtmTestCase } from './testCases'
import { LatestResult, Modal, request, statusClass, type TestCaseStore } from './TestCases'
import { defectFromResult, isOpenDefect, type RtmDefect } from './defects'
import type { ImportResult } from './testImport'
import { TestRunImport } from './TestRunImport'
import type { DefectEditorState, DefectStore } from './Defects'
import {
  CASE_RESULTS,
  caseResult,
  cleanRun,
  retestCaseIds,
  retestName,
  RUN_ENVIRONMENTS,
  runnable,
  STEP_MARKS,
  type EvidenceFile,
  type ResultLine,
  type RunProgress,
  type StepMark,
  type StepResult,
  type TestRelease,
  type TestResult,
  type TestRun,
  type TestRunFields,
} from './testRuns'

const RUNS = '/api/requirements/test-runs'
type Person = { id: string; name: string }
export type RunWithProgress = TestRun & { progress: RunProgress }

/** What the latest test results say about each requirement of every RTM this person can see, by RTM id. */
export function useRtmVerdicts() {
  const [verdicts, setVerdicts] = useState<Record<string, MatrixVerdicts>>({}),
    [version, setVersion] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    request('/api/requirements/test-verdicts', 'GET', undefined, controller.signal)
      .then(result => setVerdicts(result.verdicts || {}))
      .catch(() => undefined)
    return () => controller.abort()
  }, [version])
  return { verdicts, reload: useCallback(() => setVersion(v => v + 1), []) }
}

/** The open RTM's releases and test runs (with progress) and each case's latest result, with the run actions. */
export function useRtmTestRuns(matrixId: string | undefined, onResults?: () => void) {
  const [data, setData] = useState<{
    releases: TestRelease[]
    runs: RunWithProgress[]
    latest: Record<string, ResultLine>
  }>({ releases: [], runs: [], latest: {} })
  const [loaded, setLoaded] = useState(''),
    [error, setError] = useState(''),
    [version, setVersion] = useState(0)
  useEffect(() => {
    setError('')
    if (!matrixId) {
      setData({ releases: [], runs: [], latest: {} })
      setLoaded('')
      return
    }
    const controller = new AbortController()
    request(`${RUNS}?matrixId=${encodeURIComponent(matrixId)}`, 'GET', undefined, controller.signal)
      .then(result => {
        setData({ releases: result.releases || [], runs: result.runs || [], latest: result.latest || {} })
        setLoaded(matrixId)
      })
      .catch(e => {
        if (!controller.signal.aborted) setError((e as Error).message)
      })
    return () => controller.abort()
  }, [matrixId, version])
  const reload = () => setVersion(v => v + 1)
  const changed = () => {
    reload()
    onResults?.()
  }
  return {
    ...data,
    ready: Boolean(matrixId) && loaded === matrixId,
    error,
    reload,
    async create(fields: TestRunFields, retestOf = '') {
      const result = await request(RUNS, 'POST', { matrixId, run: fields, retestOf })
      reload()
      return result.run as TestRun
    },
    /** A new run from an automated test report: the matched cases with their results. */
    async importResults(body: {
      run: Pick<TestRunFields, 'name' | 'release' | 'build' | 'environment'>
      source: string
      results: ImportResult[]
    }) {
      const result = await request(`${RUNS}/import`, 'POST', { matrixId, ...body })
      changed()
      return result as {
        run: TestRun
        counts: { passed: number; failed: number; skipped: number }
        defects: RtmDefect[]
      }
    },
    async update(run: TestRun, fields: TestRunFields, status?: TestRun['status']) {
      const result = await request(`${RUNS}/${run.id}`, 'PUT', { run: fields, revision: run.revision, status })
      reload()
      return result.run as TestRun
    },
    async remove(run: TestRun) {
      await request(`${RUNS}/${run.id}`, 'DELETE')
      changed()
    },
    async open(runId: string) {
      return (await request(`${RUNS}/${runId}`)) as { run: TestRun; results: TestResult[] }
    },
    /** Saves a case's result; with the defects a retest closed or reopened. */
    async record(run: TestRun, caseId: string, body: { steps: StepResult[]; note: string; revision: number }) {
      const result = await request(`${RUNS}/${run.id}/results/${caseId}`, 'PUT', body)
      changed()
      return { result: result.result as TestResult, defects: (result.defects || []) as RtmDefect[] }
    },
    async attach(run: TestRun, caseId: string, file: File) {
      if (file.size > 10 * 1024 * 1024) throw new Error('Evidence files must be 10 MB or smaller.')
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
        reader.onerror = () => reject(new Error('The file could not be read.'))
        reader.readAsDataURL(file)
      })
      const result = await request(`${RUNS}/${run.id}/results/${caseId}/evidence`, 'POST', {
        fileName: file.name,
        mimeType: file.type,
        dataBase64,
      })
      return result.result as TestResult
    },
    async detach(run: TestRun, caseId: string, file: EvidenceFile) {
      const result = await request(`${RUNS}/${run.id}/results/${caseId}/evidence/${file.id}`, 'DELETE')
      return result.result as TestResult
    },
  }
}
export type RunStore = ReturnType<typeof useRtmTestRuns>

const fieldsOf = (run: TestRun): TestRunFields => ({
  name: run.name,
  release: run.release,
  build: run.build,
  environment: run.environment,
  startDate: run.startDate,
  endDate: run.endDate,
  caseIds: run.caseIds,
  testers: run.testers,
})
const codesOf = (matrix: RtmMatrix, ids: string[]) =>
  ids
    .map(id => matrix.requirements.find(r => r.id === id)?.code)
    .filter(Boolean)
    .join(', ')
const dates = (run: Pick<TestRun, 'startDate' | 'endDate'>) =>
  run.startDate && run.endDate && run.startDate !== run.endDate
    ? `${run.startDate} – ${run.endDate}`
    : run.startDate || run.endDate || ''

/** A run's progress as a bar: passed, failed, blocked, skipped and not run. */
function ProgressBar({ progress }: { progress: RunProgress }) {
  const parts = [
    ['passed', progress.passed],
    ['failed', progress.failed],
    ['blocked', progress.blocked],
    ['skipped', progress.skipped],
    ['not-run', progress.notRun],
  ] as const
  const label = `${progress.passed} passed · ${progress.failed} failed · ${progress.blocked} blocked${progress.skipped ? ` · ${progress.skipped} skipped` : ''} · ${progress.notRun} not run`
  return (
    <div className="rtm-run-progress">
      <div className="rtm-run-bar" role="img" aria-label={label}>
        {parts.map(([key, value]) =>
          value ? <span key={key} className={`rtm-run-${key}`} style={{ flexGrow: value }} /> : null,
        )}
      </div>
      <small>{label}</small>
    </div>
  )
}

/** The Test runs tab: the RTM's runs by release, one run's cases and results, and running a case. */
export function TestRunsTab({
  matrix,
  people,
  tests,
  runs,
  writable,
  currentUserId,
  onNotice,
  defects,
  onDefect,
}: {
  matrix: RtmMatrix
  people: Person[]
  tests: TestCaseStore
  runs: RunStore
  writable: boolean
  currentUserId?: string
  onNotice: (message: string) => void
  /** The RTM's defects, when available: shown per case, and raised from a failed case. */
  defects?: DefectStore
  onDefect?: (editor: DefectEditorState) => void
}) {
  const [openId, setOpenId] = useState(''),
    [editor, setEditor] = useState<{ run?: TestRun; preset?: TestRunFields; retestOf?: string } | null>(null),
    [importing, setImporting] = useState(false),
    [release, setRelease] = useState(''),
    [show, setShow] = useState<'all' | 'Open' | 'Closed'>('all')
  const open = runs.runs.find(run => run.id === openId)
  const editorDialog = editor && (
    <RunEditor
      key={editor.run?.id || editor.retestOf || 'new'}
      matrix={matrix}
      people={people}
      tests={tests}
      runs={runs}
      value={editor.run}
      preset={editor.preset}
      retestOf={editor.retestOf}
      onClose={() => setEditor(null)}
      onSaved={(run, message) => {
        onNotice(message)
        setOpenId(run.id)
      }}
    />
  )
  if (runs.error)
    return (
      <div className="panel rtm-insights">
        <p className="rtm-error" role="alert">
          {runs.error}
        </p>
        <button type="button" className="secondary compact" onClick={runs.reload}>
          Try again
        </button>
      </div>
    )
  if (open)
    return (
      <>
        <RunDetail
          key={open.id}
          run={open}
          matrix={matrix}
          people={people}
          tests={tests}
          runs={runs}
          writable={writable}
          currentUserId={currentUserId}
          defects={defects}
          onDefect={onDefect}
          onBack={() => setOpenId('')}
          onEdit={() => setEditor({ run: open })}
          onRetest={(caseIds, testers) =>
            setEditor({
              retestOf: open.id,
              preset: {
                ...fieldsOf(open),
                name: retestName(
                  open.name,
                  runs.runs.map(run => run.name),
                ),
                build: '',
                startDate: '',
                endDate: '',
                caseIds,
                testers,
              },
            })
          }
          onNotice={onNotice}
        />
        {editorDialog}
      </>
    )
  const shown = runs.runs.filter(
    run =>
      (!release || (release === 'none' ? !run.releaseId : run.releaseId === release)) &&
      (show === 'all' || run.status === show),
  )
  const groups = [
    ...runs.releases
      .slice()
      .reverse()
      .map(item => ({
        id: item.id,
        name: `Release ${item.name}`,
        runs: shown.filter(run => run.releaseId === item.id),
      })),
    { id: 'none', name: 'No release', runs: shown.filter(run => !run.releaseId) },
  ].filter(group => group.runs.length)
  return (
    <div className="rtm-runs">
      <div className="rtm-toolbar">
        <div className="rtm-case-filters">
          <select value={release} onChange={e => setRelease(e.target.value)} aria-label="Release">
            <option value="">All releases</option>
            {runs.releases.map(item => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
            <option value="none">No release</option>
          </select>
          <select value={show} onChange={e => setShow(e.target.value as typeof show)} aria-label="Run status">
            <option value="all">Open and closed</option>
            <option value="Open">Open</option>
            <option value="Closed">Closed</option>
          </select>
        </div>
        {writable && (
          <div className="rtm-heading-actions">
            <button type="button" className="secondary" onClick={() => setImporting(true)}>
              <Upload size={16} />
              Import results
            </button>
            <button type="button" className="primary" onClick={() => setEditor({})}>
              <Plus size={16} />
              New test run
            </button>
          </div>
        )}
      </div>
      {importing && (
        <TestRunImport
          matrix={matrix}
          tests={tests}
          runs={runs}
          onClose={() => setImporting(false)}
          onImported={(run, message) => {
            setImporting(false)
            onNotice(message)
            setOpenId(run.id)
          }}
        />
      )}
      {!runs.ready && <p className="rtm-hint">Loading test runs…</p>}
      {runs.ready && !runs.runs.length && (
        <div className="rtm-empty">
          <h3>No test runs yet</h3>
          <p>
            A test run runs chosen test cases against one build, such as all Smoke cases on UAT build 135. Every result
            is kept, and each requirement's Testing stage follows the latest results of its test cases.
          </p>
        </div>
      )}
      {runs.ready && runs.runs.length > 0 && !shown.length && <p className="rtm-hint">No run matches these filters.</p>}
      {groups.map(group => (
        <section key={group.id} className="rtm-run-group" aria-label={group.name}>
          <h3>{group.name}</h3>
          <ul>
            {group.runs.map(run => (
              <li key={run.id}>
                <div>
                  <button type="button" className="rtm-text-button" onClick={() => setOpenId(run.id)}>
                    {run.name}
                  </button>
                  <small>
                    {[run.build && `Build ${run.build}`, run.environment, dates(run)].filter(Boolean).join(' · ')}
                  </small>
                </div>
                <ProgressBar progress={run.progress} />
                <span className={statusClass(run.status === 'Open' ? 'Open run' : 'Closed run')}>{run.status}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {editorDialog}
    </div>
  )
}

/** One run: its cases with their results here, and the run's actions. */
function RunDetail({
  run,
  matrix,
  people,
  tests,
  runs,
  writable,
  currentUserId,
  defects,
  onDefect,
  onBack,
  onEdit,
  onRetest,
  onNotice,
}: {
  run: RunWithProgress
  matrix: RtmMatrix
  people: Person[]
  tests: TestCaseStore
  runs: RunStore
  writable: boolean
  currentUserId?: string
  defects?: DefectStore
  onDefect?: (editor: DefectEditorState) => void
  onBack: () => void
  onEdit: () => void
  onRetest: (caseIds: string[], testers: Record<string, string>) => void
  onNotice: (message: string) => void
}) {
  const [results, setResults] = useState<Record<string, TestResult>>({}),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [running, setRunning] = useState(''),
    [result, setResult] = useState(''),
    [mine, setMine] = useState(false),
    [query, setQuery] = useState('')
  // Loaded once per run; results recorded here update the list as they are saved.
  // biome-ignore lint/correctness/useExhaustiveDependencies: load once per run
  useEffect(() => {
    let live = true
    runs
      .open(run.id)
      .then(found => {
        if (!live) return
        setResults(Object.fromEntries(found.results.map(item => [item.caseId, item])))
        setLoaded(true)
      })
      .catch(e => live && setError((e as Error).message))
    return () => {
      live = false
    }
  }, [run.id])
  const byId = useMemo(() => new Map(tests.cases.map(item => [item.id, item])), [tests.cases])
  const cases = run.caseIds.map(id => byId.get(id)).filter(Boolean) as RtmTestCase[]
  const statusOf = (id: string) => results[id]?.status || 'Not run'
  const shown = cases.filter(item => {
    const term = query.trim().toLowerCase()
    return (
      (!term || `${item.code} ${item.title}`.toLowerCase().includes(term)) &&
      (!result || statusOf(item.id) === result) &&
      (!mine || run.testers[item.id] === currentUserId)
    )
  })
  const lines = Object.values(results).map(item => ({ caseId: item.caseId, status: item.status }))
  const again = retestCaseIds(run.caseIds, lines)
  const canRecord = writable && run.status === 'Open'
  const act = async (work: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const defectsOf = (caseId: string) =>
    (defects?.ready ? defects.defects : []).filter(defect => defect.links.some(link => link.caseId === caseId))
  const raise = (testCase: RtmTestCase) =>
    onDefect?.({
      draft: defectFromResult(run, testCase, results[testCase.id]),
      raisedFrom: `${testCase.code} in ${run.name}`,
    })
  const canRaise = (caseId: string) =>
    Boolean(writable && onDefect && defects?.ready) &&
    ['Failed', 'Blocked'].includes(statusOf(caseId)) &&
    !defectsOf(caseId).some(defect => isOpenDefect(defect.status))
  const index = running ? shown.findIndex(item => item.id === running) : -1
  const runningCase = running ? byId.get(running) : undefined
  return (
    <div className="rtm-run-detail">
      <button type="button" className="rtm-text-button rtm-run-back" onClick={onBack}>
        <ArrowLeft size={15} />
        All test runs
      </button>
      <div className="rtm-run-head">
        <div>
          <h3>{run.name}</h3>
          <p>
            {[
              run.release && `Release ${run.release}`,
              run.build && `Build ${run.build}`,
              run.environment,
              dates(run),
              `by ${run.createdByName}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <span className={statusClass(run.status === 'Open' ? 'Open run' : 'Closed run')}>{run.status}</span>
        </div>
        {writable && (
          <div className="rtm-heading-actions">
            <button type="button" className="secondary" disabled={busy} onClick={onEdit}>
              <Pencil size={15} />
              Edit
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy || !again.length}
              onClick={() =>
                onRetest(
                  again,
                  Object.fromEntries(again.filter(id => run.testers[id]).map(id => [id, run.testers[id]])),
                )
              }
            >
              <RotateCcw size={15} />
              Retest failed{again.length ? ` (${again.length})` : ''}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const next = run.status === 'Open' ? 'Closed' : 'Open'
                  await runs.update(run, fieldsOf(run), next)
                  onNotice(next === 'Closed' ? `${run.name} closed.` : `${run.name} reopened.`)
                })
              }
            >
              {run.status === 'Open' ? <Lock size={15} /> : <Play size={15} />}
              {run.status === 'Open' ? 'Close run' : 'Reopen'}
            </button>
            <button
              type="button"
              className="secondary rtm-case-delete"
              disabled={busy}
              onClick={() =>
                window.confirm(
                  `Delete ${run.name}? Its results are deleted too and its evidence files go to the Drive trash. This can't be undone.`,
                ) &&
                void act(async () => {
                  await runs.remove(run)
                  onNotice(`${run.name} deleted.`)
                  onBack()
                })
              }
            >
              <Trash2 size={15} />
              Delete
            </button>
          </div>
        )}
      </div>
      <ProgressBar progress={loaded ? runProgressOf(run.caseIds, lines) : run.progress} />
      {error && (
        <p className="rtm-error" role="alert">
          {error}
        </p>
      )}
      {!canRecord && writable && <p className="rtm-hint">This run is closed. Reopen it to record results.</p>}
      <div className="rtm-toolbar">
        <label className="rtm-search">
          <Search size={16} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Find a case…"
            aria-label="Search this run"
          />
        </label>
        <div className="rtm-case-filters">
          <select value={result} onChange={e => setResult(e.target.value)} aria-label="Result">
            <option value="">All results</option>
            {CASE_RESULTS.map(item => (
              <option key={item}>{item}</option>
            ))}
          </select>
          {currentUserId && (
            <label className="rtm-run-mine">
              <input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} />
              Assigned to me
            </label>
          )}
        </div>
      </div>
      <div className="rtm-matrix-scroll">
        <table className="rtm-case-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Title</th>
              <th>Requirements</th>
              <th>Tester</th>
              <th>Result</th>
              <th>Run by</th>
              {defects?.ready && <th>Defects</th>}
              <th aria-label="Run or view" />
            </tr>
          </thead>
          <tbody>
            {shown.map(item => {
              const found = results[item.id]
              return (
                <tr key={item.id}>
                  <td className="rtm-case-code">{item.code}</td>
                  <td>{item.title}</td>
                  <td>{codesOf(matrix, item.requirementIds) || <span className="rtm-case-muted">Not linked</span>}</td>
                  <td>{people.find(p => p.id === run.testers[item.id])?.name || '—'}</td>
                  <td>
                    <span className={statusClass(statusOf(item.id))}>{statusOf(item.id)}</span>
                    {(found?.evidence.length || 0) > 0 && (
                      <span className="rtm-case-muted" title="Evidence files">
                        <Paperclip size={12} />
                        {found!.evidence.length}
                      </span>
                    )}
                  </td>
                  <td className="rtm-case-muted">
                    {found?.executedAt
                      ? `${found.executedByName} · ${new Date(found.executedAt).toLocaleString()}`
                      : '—'}
                  </td>
                  {defects?.ready && (
                    <td>
                      <div className="rtm-run-defects">
                        {defectsOf(item.id).map(defect => (
                          <button
                            key={defect.id}
                            type="button"
                            className={statusClass(`defect ${defect.status}`)}
                            title={`${defect.title} · ${defect.status}`}
                            onClick={() => onDefect?.({ id: defect.id })}
                          >
                            {defect.code}
                          </button>
                        ))}
                        {canRaise(item.id) && (
                          <button
                            type="button"
                            className="secondary compact"
                            aria-label={`Raise defect for ${item.code}`}
                            onClick={() => raise(item)}
                          >
                            Raise defect
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                  <td>
                    <button
                      type="button"
                      className="secondary compact"
                      aria-label={`${canRecord ? 'Run' : 'View'} ${item.code}`}
                      onClick={() => setRunning(item.id)}
                    >
                      {canRecord ? 'Run' : 'View'}
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {loaded && !shown.length && <p className="rtm-hint">No case matches these filters.</p>}
        {cases.length < run.caseIds.length && (
          <p className="rtm-hint">
            {`${run.caseIds.length - cases.length} case${run.caseIds.length - cases.length === 1 ? ' was' : 's were'} deleted since this run was made.`}
          </p>
        )}
      </div>
      {runningCase && (
        <RunCase
          key={runningCase.id}
          run={run}
          matrix={matrix}
          testCase={runningCase}
          result={results[runningCase.id]}
          runs={runs}
          canRecord={canRecord}
          position={index >= 0 ? `Case ${index + 1} of ${shown.length}` : ''}
          hasNext={index >= 0 && index < shown.length - 1}
          hasPrevious={index > 0}
          onResult={saved => setResults(current => ({ ...current, [saved.caseId]: saved }))}
          onDefects={changed => {
            if (!changed.length) return
            defects?.apply(changed)
            onNotice(changed.map(defect => `${defect.code} ${defect.status.toLowerCase()} by this retest.`).join(' '))
          }}
          onMove={by => {
            const next = shown[index + by]
            setRunning(next ? next.id : '')
          }}
          onClose={() => setRunning('')}
        />
      )}
    </div>
  )
}
const runProgressOf = (caseIds: string[], lines: { caseId: string; status: TestResult['status'] }[]) => {
  const status = new Map(lines.map(line => [line.caseId, line.status]))
  const progress: RunProgress = { passed: 0, failed: 0, blocked: 0, skipped: 0, notRun: 0, total: caseIds.length }
  for (const id of caseIds) {
    const value = status.get(id)
    if (value === 'Passed') progress.passed++
    else if (value === 'Failed') progress.failed++
    else if (value === 'Blocked') progress.blocked++
    else if (value === 'Skipped') progress.skipped++
    else progress.notRun++
  }
  return progress
}

const MARK_KEYS: Record<string, StepMark> = { p: 'Pass', f: 'Fail', b: 'Blocked', s: 'Skip' }
const sameSteps = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Running one case: its preconditions and test data, then each step with its expected result and a mark (Pass, Fail,
 * Blocked, Skip), an actual result for any step that did not pass, a note and evidence files. Keyboard: P, F, B and S
 * mark the current step and go to the next, the arrow keys move between steps, N saves and opens the next case.
 */
function RunCase({
  run,
  matrix,
  testCase,
  result,
  runs,
  canRecord,
  position,
  hasNext,
  hasPrevious,
  onResult,
  onDefects,
  onMove,
  onClose,
}: {
  run: TestRun
  matrix: RtmMatrix
  testCase: RtmTestCase
  result?: TestResult
  runs: RunStore
  canRecord: boolean
  position: string
  hasNext: boolean
  hasPrevious: boolean
  onResult: (result: TestResult) => void
  onDefects: (changed: RtmDefect[]) => void
  onMove: (by: number) => void
  onClose: () => void
}) {
  // A result recorded against other steps (the case changed since) is shown as it was run, but not carried over.
  const ranOther = Boolean(result && result.status !== 'Not run' && !sameSteps(result.snapshot.steps, testCase.steps))
  const steps = !canRecord && result && result.status !== 'Not run' ? result.snapshot.steps : testCase.steps
  const [marks, setMarks] = useState<StepResult[]>(() =>
    (canRecord ? !ranOther : Boolean(result)) && result && result.steps.length === steps.length
      ? result.steps
      : steps.map(() => ({ mark: '', actual: '' })),
  )
  const [note, setNote] = useState(canRecord && ranOther ? '' : result?.note || ''),
    [active, setActive] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [dirty, setDirty] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const stepRefs = useRef<(HTMLLIElement | null)[]>([])
  useEffect(() => {
    stepRefs.current[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [active])
  const status = caseResult(marks)
  const mark = (index: number, value: StepMark) => {
    setMarks(current =>
      current.map((step, i) => (i === index ? { ...step, mark: step.mark === value ? '' : value } : step)),
    )
    setDirty(true)
  }
  const save = async (then?: 'next' | 'close') => {
    if (!canRecord || busy) return
    setBusy(true)
    setError('')
    try {
      const saved = await runs.record(run, testCase.id, { steps: marks, note, revision: result?.revision || 0 })
      onResult(saved.result)
      onDefects(saved.defects)
      setDirty(false)
      setBusy(false)
      if (then === 'next') onMove(1)
      else if (then === 'close') onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const leave = (go: () => void) => {
    if (!dirty || window.confirm('Leave this case without saving its result?')) go()
  }
  const onKeyDown = (event: ReactKeyboardEvent) => {
    const target = event.target as HTMLElement
    if (
      !canRecord ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)
    )
      return
    const key = event.key.toLowerCase()
    if (MARK_KEYS[key]) {
      event.preventDefault()
      setMarks(current => current.map((step, i) => (i === active ? { ...step, mark: MARK_KEYS[key] } : step)))
      setDirty(true)
      setActive(i => Math.min(i + 1, steps.length - 1))
    } else if (key === 'arrowdown' || key === 'j') {
      event.preventDefault()
      setActive(i => Math.min(i + 1, steps.length - 1))
    } else if (key === 'arrowup' || key === 'k') {
      event.preventDefault()
      setActive(i => Math.max(i - 1, 0))
    } else if (key === 'n' && hasNext) {
      event.preventDefault()
      void save('next')
    }
  }
  const attach = async (file: File) => {
    setBusy(true)
    setError('')
    try {
      onResult(await runs.attach(run, testCase.id, file))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }
  const detach = async (file: EvidenceFile) => {
    if (!window.confirm(`Remove ${file.name}? It goes to the Drive trash.`)) return
    setBusy(true)
    setError('')
    try {
      onResult(await runs.detach(run, testCase.id, file))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const evidence = result?.evidence || []
  return (
    <Modal
      title={`${testCase.code} · ${testCase.title}`}
      onClose={() => leave(onClose)}
      busy={busy}
      className="rtm-run-dialog"
    >
      <form
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          void save('close')
        }}
        onKeyDown={onKeyDown}
      >
        <div className="rtm-run-case-head">
          <span>{`${run.name}${position ? ` · ${position}` : ''}`}</span>
          <span>{codesOf(matrix, testCase.requirementIds) || 'Not linked to a requirement'}</span>
          <span className={statusClass(status)} aria-live="polite">
            {status}
          </span>
        </div>
        {ranOther && (
          <p className="rtm-hint" role="status">
            {`This case changed since it was run here (${result!.status} by ${result!.executedByName}). Run its current steps to record a new result.`}
          </p>
        )}
        {(testCase.preconditions || testCase.testData) && (
          <div className="rtm-run-context">
            {testCase.preconditions && (
              <div>
                <strong>Preconditions</strong>
                <p>{testCase.preconditions}</p>
              </div>
            )}
            {testCase.testData && (
              <div>
                <strong>Test data</strong>
                <p>{testCase.testData}</p>
              </div>
            )}
          </div>
        )}
        {canRecord && (
          <div className="rtm-run-tools">
            <small>Keys: P pass · F fail · B blocked · S skip · ↑↓ move · N save and next case</small>
            <button
              type="button"
              className="secondary compact"
              disabled={busy}
              onClick={() => {
                setMarks(current => current.map(step => ({ ...step, mark: 'Pass' })))
                setDirty(true)
              }}
            >
              <CheckCheck size={14} />
              Pass all steps
            </button>
          </div>
        )}
        <ol className="rtm-run-steps">
          {steps.map((step, index) => {
            const value = marks[index] || { mark: '', actual: '' }
            return (
              <li
                key={index}
                ref={element => {
                  stepRefs.current[index] = element
                }}
                className={index === active ? 'active' : ''}
                onClick={() => setActive(index)}
              >
                <div className="rtm-run-step-text">
                  <span>{step.action}</span>
                  <small>Expected: {step.expected || '—'}</small>
                </div>
                <div className="rtm-run-marks" role="group" aria-label={`Step ${index + 1} result`}>
                  {STEP_MARKS.map(option => (
                    <button
                      key={option}
                      type="button"
                      className={`rtm-run-mark rtm-run-mark-${option.toLowerCase()}`}
                      aria-pressed={value.mark === option}
                      disabled={!canRecord || busy}
                      onClick={() => {
                        setActive(index)
                        mark(index, option)
                      }}
                    >
                      {option}
                    </button>
                  ))}
                </div>
                {(value.mark && value.mark !== 'Pass') || value.actual ? (
                  <label className="rtm-run-actual">
                    Actual result
                    <textarea
                      rows={2}
                      value={value.actual}
                      readOnly={!canRecord}
                      aria-label={`Step ${index + 1} actual result`}
                      onChange={e => {
                        const actual = e.target.value
                        setMarks(current => current.map((s, i) => (i === index ? { ...s, actual } : s)))
                        setDirty(true)
                      }}
                    />
                  </label>
                ) : null}
              </li>
            )
          })}
        </ol>
        <label className="rtm-run-note">
          Note
          <textarea
            rows={2}
            value={note}
            readOnly={!canRecord}
            placeholder={canRecord ? 'Anything else worth keeping about this run of the case' : ''}
            onChange={e => {
              setNote(e.target.value)
              setDirty(true)
            }}
          />
        </label>
        <section className="rtm-run-evidence" aria-label="Evidence">
          <strong>Evidence</strong>
          {evidence.length ? (
            <ul>
              {evidence.map(file => (
                <li key={file.id}>
                  <a
                    href={`${RUNS}/${run.id}/results/${testCase.id}/evidence/${file.id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Paperclip size={13} />
                    {file.name}
                  </a>
                  <small>{`${file.addedByName} · ${new Date(file.addedAt).toLocaleString()}`}</small>
                  {canRecord && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove ${file.name}`}
                      disabled={busy}
                      onClick={() => void detach(file)}
                    >
                      <X size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <small className="rtm-case-muted">No screenshots or files.</small>
          )}
          {canRecord && (
            <>
              <input
                ref={fileInput}
                type="file"
                hidden
                accept="image/*,.pdf,.txt,.csv,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                onChange={e => {
                  const file = e.target.files?.[0]
                  if (file) void attach(file)
                }}
              />
              <button
                type="button"
                className="secondary compact"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                <Paperclip size={14} />
                Attach file
              </button>
              <small className="rtm-case-muted">Kept in the account's Google Drive, under this RTM's project.</small>
            </>
          )}
        </section>
        {result?.executedAt && (
          <p className="rtm-hint">
            {`Last recorded by ${result.executedByName} on ${new Date(result.executedAt).toLocaleString()}.`}
          </p>
        )}
        {error && (
          <p className="rtm-error" role="alert">
            {error}
          </p>
        )}
        <footer className="rtm-dialog-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy || !hasPrevious}
            onClick={() => leave(() => onMove(-1))}
          >
            Previous case
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy || !hasNext}
            onClick={() => leave(() => onMove(1))}
          >
            Next case
          </button>
          {canRecord ? (
            <>
              <button type="button" className="secondary" disabled={busy || !hasNext} onClick={() => void save('next')}>
                Save and next
              </button>
              <button className="primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save result'}
              </button>
            </>
          ) : (
            <button type="button" className="primary" onClick={onClose}>
              Close
            </button>
          )}
        </footer>
      </form>
    </Modal>
  )
}

/** A new run (or a retest of one), or changes to a run: its details, its cases, and who runs each. */
function RunEditor({
  matrix,
  people,
  tests,
  runs,
  value,
  preset,
  retestOf,
  onClose,
  onSaved,
}: {
  matrix: RtmMatrix
  people: Person[]
  tests: TestCaseStore
  runs: RunStore
  value?: TestRun
  preset?: TestRunFields
  retestOf?: string
  onClose: () => void
  onSaved: (run: TestRun, message: string) => void
}) {
  const start: TestRunFields = value
    ? fieldsOf(value)
    : preset || {
        name: '',
        release: runs.releases[runs.releases.length - 1]?.name || matrix.version || '',
        build: '',
        environment: RUN_ENVIRONMENTS.includes(matrix.environment as never)
          ? (matrix.environment as TestRunFields['environment'])
          : 'SIT',
        startDate: '',
        endDate: '',
        caseIds: [],
        testers: {},
      }
  const [fields, setFields] = useState<TestRunFields>(start),
    [chosen, setChosen] = useState<Set<string>>(new Set(start.caseIds)),
    [find, setFind] = useState(''),
    [requirement, setRequirement] = useState(''),
    [everyone, setEveryone] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const set = (patch: Partial<TestRunFields>) => setFields(current => ({ ...current, ...patch }))
  const kept = new Set(value?.caseIds || [])
  const available = tests.cases.filter(item => runnable(item) || kept.has(item.id))
  const shown = available.filter(
    item =>
      (!find.trim() || `${item.code} ${item.title}`.toLowerCase().includes(find.trim().toLowerCase())) &&
      (!requirement || casesForRequirement(matrix, requirement, [item]).length > 0),
  )
  const add = (ids: string[]) => setChosen(current => new Set([...current, ...ids]))
  const toggle = (id: string, on: boolean) =>
    setChosen(current => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  const ordered = orderedRequirements(matrix.requirements)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError('')
    let clean: TestRunFields
    try {
      clean = cleanRun(
        { ...fields, caseIds: available.filter(item => chosen.has(item.id)).map(item => item.id) },
        new Set(available.map(item => item.id)),
      )
    } catch (e) {
      return setError((e as Error).message)
    }
    setBusy(true)
    try {
      const saved = value ? await runs.update(value, clean) : await runs.create(clean, retestOf)
      const count = `${saved.caseIds.length} case${saved.caseIds.length === 1 ? '' : 's'}`
      onSaved(saved, value ? `${saved.name} saved.` : `${saved.name} created with ${count}.`)
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const title = value ? `Edit ${value.name}` : retestOf ? 'Retest failed and blocked cases' : 'New test run'
  return (
    <Modal title={title} onClose={onClose} busy={busy} className="rtm-run-dialog">
      <form onSubmit={submit}>
        <fieldset className="form-grid" disabled={busy}>
          <label className="span-2">
            Run name
            <input
              value={fields.name}
              onChange={e => set({ name: e.target.value })}
              placeholder="Sprint 12 regression"
              required
              autoFocus
            />
          </label>
          <label>
            Release
            <input
              value={fields.release}
              onChange={e => set({ release: e.target.value })}
              list={`rtm-releases-${matrix.id}`}
              placeholder="4.2"
            />
            <datalist id={`rtm-releases-${matrix.id}`}>
              {runs.releases.map(item => (
                <option key={item.id} value={item.name} />
              ))}
            </datalist>
            <small>Pick one or type a new version.</small>
          </label>
          <label>
            Build
            <input value={fields.build} onChange={e => set({ build: e.target.value })} placeholder="B135" />
          </label>
          <label>
            Environment
            <select
              value={fields.environment}
              onChange={e => set({ environment: e.target.value as TestRunFields['environment'] })}
            >
              {RUN_ENVIRONMENTS.map(option => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
          <label>
            Start date
            <input type="date" value={fields.startDate} onChange={e => set({ startDate: e.target.value })} />
          </label>
          <label>
            End date
            <input type="date" value={fields.endDate} onChange={e => set({ endDate: e.target.value })} />
          </label>
        </fieldset>
        <section className="rtm-run-picker" aria-label="Test cases in this run">
          <div className="rtm-run-picker-head">
            <strong>{`Test cases · ${chosen.size} chosen of ${available.length}`}</strong>
            <div className="rtm-run-quick">
              {TEST_CASE_TYPES.map(type => {
                const ids = available.filter(item => item.type === type && runnable(item)).map(item => item.id)
                return ids.length ? (
                  <button key={type} type="button" className="secondary compact" onClick={() => add(ids)}>
                    <Plus size={13} />
                    All {type} ({ids.length})
                  </button>
                ) : null
              })}
            </div>
          </div>
          <div className="rtm-case-filters">
            <label className="rtm-search">
              <Search size={16} />
              <input
                value={find}
                onChange={e => setFind(e.target.value)}
                placeholder="Find a case…"
                aria-label="Find a case to add"
              />
            </label>
            <select
              value={requirement}
              onChange={e => setRequirement(e.target.value)}
              aria-label="Cases of requirement"
            >
              <option value="">All requirements</option>
              {ordered.map(({ requirement: r, depth }) => (
                <option key={r.id} value={r.id}>
                  {' '.repeat(depth)}
                  {r.code} — {r.title}
                </option>
              ))}
            </select>
            <button type="button" className="secondary compact" onClick={() => add(shown.map(item => item.id))}>
              Choose all shown
            </button>
            <button type="button" className="secondary compact" onClick={() => setChosen(new Set())}>
              Clear
            </button>
          </div>
          <div className="rtm-run-assign">
            <label>
              Tester for every chosen case
              <select value={everyone} onChange={e => setEveryone(e.target.value)}>
                <option value="">Choose…</option>
                {people.map(person => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="secondary compact"
              disabled={!everyone || !chosen.size}
              onClick={() => set({ testers: Object.fromEntries([...chosen].map(id => [id, everyone])) })}
            >
              Assign
            </button>
          </div>
          {!available.length && (
            <p className="rtm-hint">
              No test case can run yet. Add test cases with steps on the Test cases tab (retired cases can't run).
            </p>
          )}
          <ul className="rtm-run-choices">
            {shown.map(item => (
              <li key={item.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.has(item.id)}
                    onChange={e => toggle(item.id, e.target.checked)}
                  />
                  <span className="rtm-case-code">{item.code}</span>
                  <span>{item.title}</span>
                  <small>{`${item.type} · ${item.priority}${item.status !== 'Ready' ? ` · ${item.status}` : ''}`}</small>
                </label>
                <select
                  aria-label={`Tester for ${item.code}`}
                  value={fields.testers[item.id] || ''}
                  disabled={!chosen.has(item.id)}
                  onChange={e => {
                    const testers = { ...fields.testers }
                    if (e.target.value) testers[item.id] = e.target.value
                    else delete testers[item.id]
                    set({ testers })
                  }}
                >
                  <option value="">No tester</option>
                  {people.map(person => (
                    <option key={person.id} value={person.id}>
                      {person.name}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </section>
        {error && (
          <p className="rtm-error" role="alert">
            {error}
          </p>
        )}
        <footer className="rtm-dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {busy
              ? 'Saving…'
              : value
                ? 'Save run'
                : `Create run${chosen.size ? ` with ${chosen.size} case${chosen.size === 1 ? '' : 's'}` : ''}`}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

/** A test case's results across runs, newest first (in its editor). */
export function CaseRunHistory({ caseId }: { caseId: string }) {
  const [history, setHistory] = useState<
    (ResultLine & { run: Pick<TestRun, 'name' | 'release' | 'build' | 'environment'> })[] | null
  >(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    request(`/api/requirements/test-cases/${caseId}/results`, 'GET', undefined, controller.signal)
      .then(result => setHistory(result.history || []))
      .catch(e => {
        if (!controller.signal.aborted) setError((e as Error).message)
      })
    return () => controller.abort()
  }, [caseId])
  return (
    <section className="rtm-case-history" aria-label="Run history">
      <strong>Run history</strong>
      {error && <p className="rtm-hint">{error}</p>}
      {!error && !history && <p className="rtm-hint">Loading…</p>}
      {history && !history.length && <p className="rtm-hint">Not run in any test run yet.</p>}
      {history && history.length > 0 && (
        <ul>
          {history.map(line => (
            <li key={line.runId}>
              <LatestResult line={line} />
              <span>{`${line.run.name}${line.run.build ? ` · Build ${line.run.build}` : ''} · ${line.run.environment}`}</span>
              <small>{`${line.by} · ${line.executedAt ? new Date(line.executedAt).toLocaleString() : ''}`}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** How the latest runs read for the RTM: requirements passed, failed or blocked, of those with a case run. */
export function verdictSummary(verdicts: MatrixVerdicts | undefined, matrix: RtmMatrix) {
  const parents = new Set(matrix.requirements.map(r => r.parentId).filter(Boolean))
  const leaves = matrix.requirements.filter(r => !parents.has(r.id))
  const counts = { passed: 0, failed: 0, blocked: 0, inProgress: 0, run: 0, leaves: leaves.length }
  for (const r of leaves) {
    const verdict = verdicts?.[r.id]
    if (!verdict) continue
    counts.run++
    if (verdict.status === 'Passed') counts.passed++
    else if (verdict.status === 'Failed') counts.failed++
    else if (verdict.status === 'Blocked') counts.blocked++
    else counts.inProgress++
  }
  return counts
}
