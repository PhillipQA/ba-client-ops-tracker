// RTM › Test runs: an opened run and its cases, where results are recorded.
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ArrowLeft, CheckCheck, Lock, Paperclip, Pencil, Play, RotateCcw, Search, Trash2, X } from 'lucide-react'
import { type RtmMatrix } from './rtm'
import { sourceLinkLabel, type RtmTestCase } from './testCases'
import { Modal, statusClass, type TestCaseStore } from './TestCases'
import { defectFromResult, isOpenDefect, type RtmDefect } from './defects'
import type { DefectEditorState, DefectStore } from './Defects'
import {
  CASE_RESULTS,
  caseResult,
  retestCaseIds,
  STEP_MARKS,
  type EvidenceFile,
  type RunProgress,
  type StepMark,
  type StepResult,
  type TestResult,
  type TestRun,
  type TestRunFields,
} from './testRuns'
import { type RunStore, RUNS, type RunWithProgress } from './testRunStore'

export type Person = { id: string; name: string }
export const fieldsOf = (run: TestRun): TestRunFields => ({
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
export const dates = (run: Pick<TestRun, 'startDate' | 'endDate'>) =>
  run.startDate && run.endDate && run.startDate !== run.endDate
    ? `${run.startDate} – ${run.endDate}`
    : run.startDate || run.endDate || ''
/** A run's progress as a bar: passed, failed, blocked, skipped and not run. */
export function ProgressBar({ progress }: { progress: RunProgress }) {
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
/** One run: its cases with their results here, and the run's actions. */
export function RunDetail({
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
        {(testCase.preconditions || testCase.testData || testCase.sourceLinks?.length) && (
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
            {!!testCase.sourceLinks?.length && (
              <div>
                <strong>Source</strong>
                <p className="rtm-case-links">
                  {testCase.sourceLinks.map(link => (
                    <a key={link} href={link} target="_blank" rel="noreferrer noopener">
                      {sourceLinkLabel(link)}
                    </a>
                  ))}
                </p>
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
