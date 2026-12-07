// RTM › Test runs: the new / edit run form.
import { useState, type FormEvent } from 'react'
import { Plus, Search } from 'lucide-react'
import { orderedRequirements, type RtmMatrix } from './rtm'
import { casesForRequirement, TEST_CASE_TYPES } from './testCases'
import { Modal, type TestCaseStore } from './TestCases'
import { cleanRun, RUN_ENVIRONMENTS, runnable, type TestRun, type TestRunFields } from './testRuns'
import { type RunStore } from './testRunStore'
import { fieldsOf, type Person } from './TestRunDetail'

/** A new run (or a retest of one), or changes to a run: its details, its cases, and who runs each. */
export function RunEditor({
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
