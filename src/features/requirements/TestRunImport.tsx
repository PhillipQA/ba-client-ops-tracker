// RTM › Test runs › Import results: a JUnit XML or Playwright JSON report from automated tests becomes a new test run.
// The report is read here (testImport.ts); each automated test is matched to a test case by its code (TC-004) or title,
// and the match can be changed or left out before the run is made with one result per case.
import { useMemo, useState, type FormEvent } from 'react'
import { FileUp } from 'lucide-react'
import type { RtmMatrix } from './rtm'
import { Modal, type TestCaseStore } from './TestCases'
import type { RunStore } from './TestRuns'
import { RUN_ENVIRONMENTS, runnable, type TestRun, type TestRunFields } from './testRuns'
import { IMPORT_LIMITS, importResults, matchTests, parseReport, type MatchedTest } from './testImport'

type Fields = Pick<TestRunFields, 'name' | 'release' | 'build' | 'environment'>
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function TestRunImport({
  matrix,
  tests,
  runs,
  onClose,
  onImported,
}: {
  matrix: RtmMatrix
  tests: TestCaseStore
  runs: RunStore
  onClose: () => void
  onImported: (run: TestRun, message: string) => void
}) {
  const [fileName, setFileName] = useState(''),
    [found, setFound] = useState<MatchedTest[] | null>(null),
    [fields, setFields] = useState<Fields>({ name: '', release: '', build: '', environment: 'SIT' }),
    [onlyUnmatched, setOnlyUnmatched] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const usable = useMemo(() => tests.cases.filter(runnable), [tests.cases])
  const set = (patch: Partial<Fields>) => setFields(current => ({ ...current, ...patch }))
  const results = useMemo(() => (found ? importResults(found, fileName) : []), [found, fileName])
  const matched = found?.filter(test => test.caseId).length || 0

  const read = async (file: File) => {
    setError('')
    setFound(null)
    if (file.size > IMPORT_LIMITS.fileBytes) return setError('The report must be 10 MB or smaller.')
    try {
      const parsed = parseReport(file.name, await file.text())
      setFileName(file.name)
      setFound(matchTests(parsed, usable))
      set({ name: fields.name || `Automated: ${file.name.replace(/\.(xml|json)$/i, '')}`.slice(0, 200) })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !found) return
    setBusy(true)
    setError('')
    try {
      const saved = await runs.importResults({ run: fields, source: fileName, results })
      const { passed, failed, skipped } = saved.counts
      const closed = saved.defects.length ? ` · ${plural(saved.defects.length, 'defect')} updated by the retest` : ''
      onImported(
        saved.run,
        `${saved.run.name}: ${plural(results.length, 'result')} imported (${passed} passed, ${failed} failed, ${skipped} skipped)${closed}.`,
      )
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  const shown = (found || [])
    .map((test, index) => ({ test, index }))
    .filter(({ test }) => !onlyUnmatched || !test.caseId)

  return (
    <Modal title="Import automated results" onClose={onClose} busy={busy} className="rtm-run-dialog">
      <form onSubmit={submit}>
        <p className="rtm-hint">
          {`A JUnit XML report (from Playwright, Cypress, Jest, pytest, JUnit, TestNG…) or a Playwright JSON report. Each automated test is matched to a test case of ${matrix.name} by the case's code in its name (such as TC-004), or else by its title.`}
        </p>
        <label className="rtm-import-file">
          <FileUp size={18} />
          <span>{fileName || 'Choose a report file (.xml or .json)'}</span>
          <input
            type="file"
            accept=".xml,.json,application/xml,text/xml,application/json"
            aria-label="Report file"
            onChange={e => {
              const file = e.target.files?.[0]
              if (file) void read(file)
              e.target.value = ''
            }}
          />
        </label>
        {found && (
          <>
            <fieldset className="form-grid" disabled={busy}>
              <label className="span-2">
                Run name
                <input value={fields.name} onChange={e => set({ name: e.target.value })} required />
              </label>
              <label>
                Release
                <input
                  value={fields.release}
                  onChange={e => set({ release: e.target.value })}
                  list={`rtm-import-releases-${matrix.id}`}
                  placeholder="4.2"
                />
                <datalist id={`rtm-import-releases-${matrix.id}`}>
                  {runs.releases.map(item => (
                    <option key={item.id} value={item.name} />
                  ))}
                </datalist>
              </label>
              <label>
                Build
                <input value={fields.build} onChange={e => set({ build: e.target.value })} placeholder="B135" />
              </label>
              <label>
                Environment
                <select
                  value={fields.environment}
                  onChange={e => set({ environment: e.target.value as Fields['environment'] })}
                >
                  {RUN_ENVIRONMENTS.map(option => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              </label>
            </fieldset>
            <section className="rtm-import-review" aria-label="Automated tests">
              <div className="rtm-run-picker-head">
                <strong role="status">
                  {`${plural(found.length, 'automated test')} · ${matched} matched to ${plural(results.length, 'test case')} · ${found.length - matched} not matched`}
                </strong>
                <label className="rtm-checkbox">
                  <input type="checkbox" checked={onlyUnmatched} onChange={e => setOnlyUnmatched(e.target.checked)} />
                  Only not matched
                </label>
              </div>
              <ul className="rtm-import-tests">
                {shown.slice(0, 500).map(({ test, index }) => (
                  <li key={index}>
                    <span className={`rtm-status rtm-status-${test.status.toLowerCase()}`}>{test.status}</span>
                    <span className="rtm-import-name">
                      {test.name}
                      {test.message && <small>{test.message}</small>}
                    </span>
                    <select
                      aria-label={`Test case for ${test.name}`}
                      value={test.caseId}
                      onChange={e =>
                        setFound(list =>
                          (list || []).map((item, i) =>
                            i === index
                              ? { ...item, caseId: e.target.value, how: e.target.value ? 'manual' : '' }
                              : item,
                          ),
                        )
                      }
                    >
                      <option value="">Not imported</option>
                      {usable.map(item => (
                        <option key={item.id} value={item.id}>
                          {`${item.code} — ${item.title}`}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
              {shown.length > 500 && <p className="rtm-hint">{`Showing 500 of ${shown.length}.`}</p>}
            </section>
          </>
        )}
        {error && (
          <p className="rtm-error" role="alert">
            {error}
          </p>
        )}
        <footer className="rtm-dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !results.length}>
            {busy ? 'Importing…' : `Create run with ${plural(results.length, 'result')}`}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
