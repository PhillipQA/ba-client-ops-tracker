// Requirements & Traceability › Test runs: runs of the RTM's test cases against a build, running a case step by step,
// and what the latest results say: each case's history, and the Testing stage (see rtm.ts stageResult).
import { useCallback, useEffect, useState } from 'react'
import { Plus, Upload } from 'lucide-react'
import { type MatrixVerdicts, type RtmMatrix } from './rtm'
import { LatestResult, request, statusClass, type TestCaseStore } from './TestCases'
import { TestRunImport } from './TestRunImport'
import type { DefectEditorState, DefectStore } from './Defects'
import { retestName, type ResultLine, type TestRun, type TestRunFields } from './testRuns'
import { type RunStore, type RunWithProgress } from './testRunStore'
import { RunDetail, ProgressBar, fieldsOf, dates, type Person } from './TestRunDetail'
import { RunEditor } from './TestRunEditor'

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
export { type RunStore, type RunWithProgress, useRtmTestRuns } from './testRunStore'
