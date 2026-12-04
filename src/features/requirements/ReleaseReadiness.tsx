// Requirements & Traceability › Release readiness: one page per release that answers "can we ship?" from the RTM's
// test cases, the latest results in the release's runs, and open defects; exit criteria checked automatically, and a
// Go / No-go sign-off recorded with who gave it and what the page said (releaseReadiness.ts).
import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Download, Printer, XCircle } from 'lucide-react'
import type { RtmMatrix } from './rtm'
import {
  CRITERION_IDS,
  cleanCriteria,
  criterionLabel,
  releaseReadiness,
  takesValue,
  type ExitCriterion,
  type ReleaseRecord,
} from './releaseReadiness'
import type { ResultLine, TestRun } from './testRuns'
import { request, statusClass, type TestCaseStore } from './TestCases'
import type { RunStore } from './TestRuns'
import type { DefectStore } from './Defects'

const API = '/api/requirements/releases'
const VALUE_LABELS: Record<string, string> = {
  'critical-defects': 'Open Critical defects allowed',
  'major-defects': 'Open Major defects allowed',
  'pass-rate': 'Lowest pass rate (%)',
}
type Page = { release: ReleaseRecord; runs: TestRun[]; lines: ResultLine[]; defectsAvailable: boolean }

/** The Release readiness tab: pick a release; see whether it can ship, its exit criteria, and its sign-offs. */
export function ReleaseReadinessTab({
  matrix,
  tests,
  runs,
  defects,
  writable,
  onNotice,
}: {
  matrix: RtmMatrix
  tests: TestCaseStore
  runs: RunStore
  defects?: DefectStore
  writable: boolean
  onNotice: (message: string) => void
}) {
  const newest = runs.releases[runs.releases.length - 1]?.id || ''
  const [releaseId, setReleaseId] = useState(newest),
    [page, setPage] = useState<Page | null>(null),
    [error, setError] = useState(''),
    [version, setVersion] = useState(0)
  const chosen = releaseId || newest
  useEffect(() => {
    setPage(null)
    setError('')
    if (!chosen) return
    const controller = new AbortController()
    request(`${API}/${chosen}`, 'GET', undefined, controller.signal)
      .then(result => setPage(result as Page))
      .catch(e => {
        if (!controller.signal.aborted) setError((e as Error).message)
      })
    return () => controller.abort()
  }, [chosen, version])
  const readiness = useMemo(
    () =>
      page
        ? releaseReadiness(
            { matrix, cases: tests.cases, lines: page.lines, defects: defects?.ready ? defects.defects : [] },
            page.release.criteria,
          )
        : null,
    [page, matrix, tests.cases, defects?.ready, defects?.defects],
  )
  if (runs.error) return <p className="rtm-error">{runs.error}</p>
  if (runs.ready && !runs.releases.length)
    return (
      <div className="rtm-empty">
        <h3>No releases yet</h3>
        <p>
          A release comes from its test runs: give a run a release, such as 4.2, and it appears here with its results,
          open defects, exit criteria and Go / No-go sign-off.
        </p>
      </div>
    )
  const caseList = (ids: string[]) =>
    ids
      .map(id => tests.cases.find(item => item.id === id))
      .filter(Boolean)
      .map(item => `${item!.code} ${item!.title}`)
  return (
    <div className="rtm-release">
      <div className="rtm-toolbar rtm-release-noprint">
        <div className="rtm-case-filters">
          <select value={chosen} onChange={e => setReleaseId(e.target.value)} aria-label="Release">
            {runs.releases
              .slice()
              .reverse()
              .map(item => (
                <option key={item.id} value={item.id}>
                  {`Release ${item.name}`}
                </option>
              ))}
          </select>
        </div>
        {page && readiness && (
          <div>
            <button type="button" className="secondary" onClick={() => window.print()}>
              <Printer size={16} />
              Print or save as PDF
            </button>
            <button type="button" className="secondary" onClick={() => downloadSummary(matrix, page, readiness, tests)}>
              <Download size={16} />
              CSV summary
            </button>
          </div>
        )}
      </div>
      {error && (
        <p className="rtm-error" role="alert">
          {error}
        </p>
      )}
      {!page && !error && <p className="rtm-hint">Loading the release…</p>}
      {page && readiness && (
        <>
          <section className={`rtm-release-verdict ${readiness.ready ? 'ready' : 'not-ready'}`} aria-live="polite">
            {readiness.ready ? <CheckCircle2 size={26} /> : <XCircle size={26} />}
            <div>
              <h3>{`Release ${page.release.name}: ${readiness.ready ? 'ready to ship' : 'not ready'}`}</h3>
              <p>
                {readiness.checks.length
                  ? `${readiness.checks.filter(c => c.met).length} of ${readiness.checks.length} exit criteria met · ${page.runs.length} test run${page.runs.length === 1 ? '' : 's'}`
                  : 'No exit criteria set'}
              </p>
            </div>
          </section>
          <div className="rtm-coverage-strip">
            <div>
              <strong>{`${readiness.coverage.passed}/${readiness.coverage.requirements}`}</strong>
              <span>Requirements passed</span>
              <small>{`${readiness.coverage.withCase} with a case · ${readiness.coverage.run} run`}</small>
            </div>
            <div>
              <strong>{readiness.results.passRate === null ? '—' : `${readiness.results.passRate}%`}</strong>
              <span>Pass rate</span>
              <small>{`${readiness.results.passed.length} of ${readiness.results.total - readiness.results.notRun.length - readiness.results.skipped.length} run cases`}</small>
            </div>
            <div>
              <strong>{readiness.results.failed.length}</strong>
              <span>Failed</span>
            </div>
            <div>
              <strong>{readiness.results.blocked.length}</strong>
              <span>Blocked</span>
            </div>
            <div>
              <strong>{readiness.results.notRun.length}</strong>
              <span>Not run</span>
              <small>{`of ${readiness.results.total} active cases`}</small>
            </div>
            <div>
              <strong>{page.defectsAvailable ? readiness.defects.open : '—'}</strong>
              <span>Open defects</span>
              <small>
                {page.defectsAvailable
                  ? `${readiness.defects.bySeverity.Critical} Critical · ${readiness.defects.bySeverity.Major} Major`
                  : 'Needs database update v50'}
              </small>
            </div>
          </div>
          <Criteria
            key={`${page.release.id}:${page.release.revision}`}
            page={page}
            checks={readiness.checks}
            writable={writable}
            onSaved={release => {
              setPage({ ...page, release })
              onNotice('Exit criteria saved.')
            }}
          />
          <div className="rtm-release-grid">
            <section className="panel rtm-insights" aria-label="Cases behind the numbers">
              <h3>Cases behind the numbers</h3>
              {(
                [
                  ['Failed', readiness.results.failed],
                  ['Blocked', readiness.results.blocked],
                  ['Not run', readiness.results.notRun],
                ] as const
              ).map(([label, ids]) => (
                <details key={label} open={label !== 'Not run' && ids.length > 0}>
                  <summary>{`${label} (${ids.length})`}</summary>
                  <ul>
                    {caseList(ids).map(item => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </details>
              ))}
            </section>
            <section className="panel rtm-insights" aria-label="Requirements at risk">
              <h3>{`Requirements at risk (${readiness.atRisk.length})`}</h3>
              {!readiness.atRisk.length && <p className="rtm-hint">Every requirement passed in this release.</p>}
              <ul>
                {readiness.atRisk.map(item => (
                  <li key={item.id}>
                    <strong>{item.code}</strong>
                    <span>{item.title}</span>
                    <small>{item.reason}</small>
                  </li>
                ))}
              </ul>
            </section>
            <section className="panel rtm-insights" aria-label="Open Critical and Major defects">
              <h3>Open Critical and Major defects</h3>
              {!readiness.defects.serious.length && <p className="rtm-hint">None open.</p>}
              <ul>
                {readiness.defects.serious.map(item => (
                  <li key={item.id}>
                    <strong>{item.code}</strong>
                    <span>{item.title}</span>
                    <span className={statusClass(`severity ${item.severity}`)}>{item.severity}</span>
                    <small>{item.status}</small>
                  </li>
                ))}
              </ul>
            </section>
            <section className="panel rtm-insights" aria-label="Test runs in this release">
              <h3>Test runs in this release</h3>
              <ul>
                {page.runs.map(run => {
                  const progress = runs.runs.find(item => item.id === run.id)?.progress
                  return (
                    <li key={run.id}>
                      <strong>{run.name}</strong>
                      <span>{[run.build && `Build ${run.build}`, run.environment].filter(Boolean).join(' · ')}</span>
                      {progress && (
                        <small>{`${progress.passed} passed · ${progress.failed} failed · ${progress.blocked} blocked · ${progress.notRun} not run`}</small>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          </div>
          <SignOff
            key={`signoff:${page.release.id}`}
            page={page}
            ready={readiness.ready}
            writable={writable}
            onSaved={release => {
              setPage({ ...page, release })
              onNotice(`${release.signoffs?.[0]?.decision} recorded for release ${release.name}.`)
              setVersion(v => v + 1)
            }}
          />
        </>
      )}
    </div>
  )
}

/** The release's exit criteria: each checked; editors switch them on or off and set their numbers. */
function Criteria({
  page,
  checks,
  writable,
  onSaved,
}: {
  page: Page
  checks: { id: string; label: string; met: boolean; detail: string }[]
  writable: boolean
  onSaved: (release: ReleaseRecord) => void
}) {
  const [editing, setEditing] = useState(false),
    [draft, setDraft] = useState<ExitCriterion[]>(page.release.criteria || []),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const criteria = cleanCriteria(draft)
      const result = await request(`${API}/${page.release.id}/criteria`, 'PUT', {
        criteria,
        revision: page.release.revision || 0,
      })
      onSaved(result.release)
      setEditing(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel rtm-insights rtm-release-criteria" aria-label="Exit criteria">
      <div className="rtm-release-head">
        <h3>Exit criteria</h3>
        {writable && !editing && (
          <button type="button" className="secondary compact rtm-release-noprint" onClick={() => setEditing(true)}>
            Change criteria
          </button>
        )}
      </div>
      {!editing ? (
        <ul>
          {!checks.length && <li className="rtm-hint">No exit criteria set for this release.</li>}
          {checks.map(check => (
            <li key={check.id} className={check.met ? 'met' : 'unmet'}>
              {check.met ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
              <span>{check.label}</span>
              <small>{check.detail}</small>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rtm-release-edit">
          {CRITERION_IDS.map(id => {
            const criterion = draft.find(item => item.id === id) || { id, on: false, value: 0 }
            const set = (patch: Partial<ExitCriterion>) =>
              setDraft(list => [...list.filter(item => item.id !== id), { ...criterion, ...patch }])
            return (
              <div key={id} className="rtm-release-edit-row">
                <label className="rtm-checkbox">
                  <input type="checkbox" checked={criterion.on} onChange={e => set({ on: e.target.checked })} />
                  {criterionLabel(criterion)}
                </label>
                {takesValue(id) && (
                  <input
                    type="number"
                    min={0}
                    max={id === 'pass-rate' ? 100 : 999}
                    value={criterion.value}
                    aria-label={VALUE_LABELS[id]}
                    onChange={e => set({ value: Number(e.target.value) })}
                  />
                )}
              </div>
            )
          })}
          {error && (
            <p className="rtm-error" role="alert">
              {error}
            </p>
          )}
          <div className="rtm-dialog-actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save criteria'}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

/** Go or No-go, with a note; every sign-off is kept with who gave it, when, and what the page said. */
function SignOff({
  page,
  ready,
  writable,
  onSaved,
}: {
  page: Page
  ready: boolean
  writable: boolean
  onSaved: (release: ReleaseRecord) => void
}) {
  const [note, setNote] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const sign = async (decision: 'Go' | 'No-go') => {
    if (decision === 'Go' && !ready && !window.confirm('Not every exit criterion is met. Record a Go anyway?')) return
    setBusy(true)
    setError('')
    try {
      const result = await request(`${API}/${page.release.id}/signoff`, 'POST', { decision, note })
      setNote('')
      onSaved(result.release)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const signoffs = page.release.signoffs || []
  return (
    <section className="panel rtm-insights rtm-release-signoff" aria-label="Sign-off">
      <h3>Sign-off</h3>
      {writable && (
        <div className="rtm-release-noprint">
          <label className="rtm-run-note">
            Note
            <textarea
              rows={2}
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder="Why Go or No-go: known issues accepted, what has to happen first…"
            />
          </label>
          <div className="rtm-release-decide">
            <button type="button" className="primary" disabled={busy} onClick={() => void sign('Go')}>
              <CheckCircle2 size={16} />
              Go
            </button>
            <button
              type="button"
              className="secondary rtm-case-delete"
              disabled={busy}
              onClick={() => void sign('No-go')}
            >
              <XCircle size={16} />
              No-go
            </button>
          </div>
          {error && (
            <p className="rtm-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
      {!signoffs.length && <p className="rtm-hint">Not signed off yet.</p>}
      <ul>
        {signoffs.map(item => (
          <li key={item.id}>
            <span className={statusClass(item.decision === 'Go' ? 'Passed' : 'Failed')}>{item.decision}</span>
            <span>{`${item.byName} · ${new Date(item.at).toLocaleString()}`}</span>
            <small>{`${item.ready ? 'Ready' : 'Not ready'} at the time: ${item.summary}`}</small>
            {item.note && <p>{item.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** A test summary of the release as a CSV file. */
function downloadSummary(
  matrix: RtmMatrix,
  page: Page,
  readiness: ReturnType<typeof releaseReadiness>,
  tests: TestCaseStore,
) {
  const cell = (value: unknown) => {
    const text = String(value ?? '')
    return `"${(/^[=+@\-\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`
  }
  const code = (id: string) => tests.cases.find(item => item.id === id)?.code || id
  const rows: unknown[][] = [
    ['Test summary', `${matrix.name} · Release ${page.release.name}`],
    ['Verdict', readiness.ready ? 'Ready to ship' : 'Not ready'],
    ['Requirements passed', `${readiness.coverage.passed} of ${readiness.coverage.requirements}`],
    ['Pass rate', readiness.results.passRate === null ? '' : `${readiness.results.passRate}%`],
    ['Passed', readiness.results.passed.length],
    ['Failed', readiness.results.failed.map(code).join(', ')],
    ['Blocked', readiness.results.blocked.map(code).join(', ')],
    ['Not run', readiness.results.notRun.length],
    ['Open defects', readiness.defects.open],
    [],
    ['Exit criterion', 'Met', 'Detail'],
    ...readiness.checks.map(check => [check.label, check.met ? 'Yes' : 'No', check.detail]),
    [],
    ['Requirement at risk', 'Title', 'Reason'],
    ...readiness.atRisk.map(item => [item.code, item.title, item.reason]),
    [],
    ['Test run', 'Build', 'Environment'],
    ...page.runs.map(run => [run.name, run.build, run.environment]),
    [],
    ['Sign-off', 'By', 'When', 'Note'],
    ...(page.release.signoffs || []).map(item => [item.decision, item.byName, item.at, item.note]),
  ]
  const blob = new Blob([`﻿${rows.map(row => row.map(cell).join(',')).join('\r\n')}`], {
    type: 'text/csv;charset=utf-8',
  })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `${matrix.name} release ${page.release.name} test summary.csv`.replace(/[\\/:*?"<>|]+/g, '-')
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
