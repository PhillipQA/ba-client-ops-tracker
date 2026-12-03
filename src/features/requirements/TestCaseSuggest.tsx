// Requirements & Traceability › Test cases › Suggest with AI: the account's Document Agent drafts test cases for chosen
// requirements (from their text and any BRD, FSD or test case files), or takes the cases already written in a test case
// file. The person reviews every suggestion; only the ones kept are saved, as Draft (testCaseAi.ts).
import { useEffect, useState } from 'react'
import { FileText, Sparkles, Trash2, Upload } from 'lucide-react'
import { orderedRequirements, type RtmMatrix } from './rtm'
import { TEST_CASE_PRIORITIES, TEST_CASE_TYPES, type TestCaseFields } from './testCases'
import {
  requirementsWithoutCases,
  SUGGEST_FOCUS,
  SUGGEST_LIMITS,
  SUGGEST_SOURCE_KINDS,
  type SuggestFocus,
  type SuggestMode,
  type SuggestResult,
  type SuggestSourceKind,
} from './testCaseAi'
import { readRtmAiSource } from './rtm-ai-sources'
import { Modal, request, type TestCaseStore } from './TestCases'

type Agent = { enabled: boolean; provider?: string; name?: string; model?: string }
type File_ = { key: string; name: string; kind: SuggestSourceKind; text: string }
const kindOf = (name: string): SuggestSourceKind =>
  /brd|business/i.test(name)
    ? 'BRD'
    : /fsd|functional|spec/i.test(name)
      ? 'FSD'
      : /test|tc[_ -]/i.test(name)
        ? 'Test cases'
        : 'Other'

export function TestCaseSuggest({
  matrix,
  tests,
  requirementId,
  onClose,
  onDone,
}: {
  matrix: RtmMatrix
  tests: TestCaseStore
  requirementId?: string
  onClose: () => void
  onDone: (message: string) => void
}) {
  const [agent, setAgent] = useState<Agent | null>(null),
    [mode, setMode] = useState<SuggestMode>('draft'),
    [chosen, setChosen] = useState<string[]>(() =>
      requirementId
        ? [requirementId]
        : requirementsWithoutCases(matrix, tests.cases).slice(0, SUGGEST_LIMITS.requirements),
    ),
    [focus, setFocus] = useState<SuggestFocus[]>(['Happy path', 'Negative', 'Edge and boundary']),
    [files, setFiles] = useState<File_[]>([]),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [result, setResult] = useState<(SuggestResult & { provider: string; model: string }) | null>(null),
    [drafts, setDrafts] = useState<Record<string, TestCaseFields & { keep: boolean }>>({})
  useEffect(() => {
    request('/api/requirements/ai/provider')
      .then(found => setAgent(found as Agent))
      .catch(() => setAgent({ enabled: false }))
  }, [])
  const toggle = <T,>(list: T[], value: T, on: boolean) => (on ? [...list, value] : list.filter(item => item !== value))
  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return
    setError('')
    for (const file of [...list]) {
      if (files.length >= SUGGEST_LIMITS.sources) return setError(`Add at most ${SUGGEST_LIMITS.sources} files.`)
      try {
        const text = await readRtmAiSource(file, message => setBusy(message))
        setFiles(current => [
          ...current,
          { key: `${file.name}-${Date.now()}`, name: file.name, kind: kindOf(file.name), text },
        ])
      } catch (e) {
        setError((e as Error).message)
      }
    }
    setBusy('')
  }
  const suggest = async () => {
    setError('')
    setBusy('The Document Agent is reading the requirements… This can take a minute.')
    try {
      const found = (await request('/api/requirements/test-cases/suggest', 'POST', {
        matrixId: matrix.id,
        requirementIds: chosen,
        mode,
        focus,
        sources: files.map(file => ({ name: file.name, kind: file.kind, text: file.text })),
        consent,
        provider: agent?.provider,
        model: agent?.model,
      })) as SuggestResult & { provider: string; model: string }
      setResult(found)
      setDrafts(Object.fromEntries(found.suggestions.map(s => [s.key, { ...s.fields, keep: true }])))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  const kept = result ? result.suggestions.filter(s => drafts[s.key]?.keep) : []
  const save = async () => {
    setBusy('Saving…')
    setError('')
    try {
      const saved = await tests.importMany(
        kept.map(s => {
          const { keep: _keep, ...fields } = drafts[s.key]
          return fields
        }),
      )
      onDone(
        `${saved.created} test case${saved.created === 1 ? '' : 's'} added as Draft${saved.skipped.length ? `; ${saved.skipped.length} left out` : ''}. Review and set them Ready.`,
      )
      onClose()
    } catch (e) {
      setError((e as Error).message)
      setBusy('')
    }
  }
  const codes = (ids: string[]) =>
    ids
      .map(id => matrix.requirements.find(r => r.id === id)?.code)
      .filter(Boolean)
      .join(', ')
  return (
    <Modal title="Suggest test cases with AI" onClose={onClose} busy={Boolean(busy)} className="rtm-run-dialog">
      {!agent && <p className="rtm-hint">Checking the Document Agent…</p>}
      {agent && !agent.enabled && (
        <>
          <p className="rtm-hint">
            The Document Agent isn’t available for this account. Internal Admin sets up AI and turns it on for each
            account. You can still add test cases by hand or import a sheet.
          </p>
          <footer className="rtm-dialog-actions">
            <button type="button" className="secondary" onClick={onClose}>
              Close
            </button>
          </footer>
        </>
      )}
      {agent?.enabled && !result && (
        <div className="rtm-suggest">
          <fieldset className="rtm-suggest-mode" disabled={Boolean(busy)}>
            <legend>What should the AI do?</legend>
            <label className="rtm-checkbox">
              <input type="radio" name="mode" checked={mode === 'draft'} onChange={() => setMode('draft')} />
              Draft new test cases from the requirements (and any BRD or FSD you add)
            </label>
            <label className="rtm-checkbox">
              <input type="radio" name="mode" checked={mode === 'extract'} onChange={() => setMode('extract')} />
              Take the test cases already written in a test case file
            </label>
          </fieldset>
          <section aria-label="Requirements">
            <div className="rtm-run-picker-head">
              <strong>{`Requirements · ${chosen.length} chosen (at most ${SUGGEST_LIMITS.requirements})`}</strong>
              <div className="rtm-run-quick">
                <button
                  type="button"
                  className="secondary compact"
                  onClick={() =>
                    setChosen(requirementsWithoutCases(matrix, tests.cases).slice(0, SUGGEST_LIMITS.requirements))
                  }
                >
                  Without a test case
                </button>
                <button type="button" className="secondary compact" onClick={() => setChosen([])}>
                  Clear
                </button>
              </div>
            </div>
            <ul className="rtm-run-choices">
              {orderedRequirements(matrix.requirements).map(({ requirement: r }) => (
                <li key={r.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={chosen.includes(r.id)}
                      disabled={!chosen.includes(r.id) && chosen.length >= SUGGEST_LIMITS.requirements}
                      onChange={e => setChosen(list => toggle(list, r.id, e.target.checked))}
                    />
                    <span className="rtm-case-code">{r.code}</span>
                    <span>{r.title}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
          {mode === 'draft' && (
            <fieldset className="rtm-suggest-focus" disabled={Boolean(busy)}>
              <legend>Cover</legend>
              {SUGGEST_FOCUS.map(item => (
                <label key={item} className="rtm-checkbox">
                  <input
                    type="checkbox"
                    checked={focus.includes(item)}
                    onChange={e => setFocus(list => toggle(list, item, e.target.checked))}
                  />
                  {item}
                </label>
              ))}
            </fieldset>
          )}
          <section className="rtm-run-evidence" aria-label="Files">
            <strong>{mode === 'extract' ? 'Test case file' : 'BRD, FSD or other files (optional)'}</strong>
            <small className="rtm-case-muted">
              Word, PDF, text or Excel. The AI uses only what is in them and in the requirements.
            </small>
            <ul>
              {files.map(file => (
                <li key={file.key}>
                  <FileText size={14} />
                  <span>{file.name}</span>
                  <select
                    aria-label={`Type of ${file.name}`}
                    value={file.kind}
                    onChange={e =>
                      setFiles(list =>
                        list.map(f => (f.key === file.key ? { ...f, kind: e.target.value as SuggestSourceKind } : f)),
                      )
                    }
                  >
                    {SUGGEST_SOURCE_KINDS.map(kind => (
                      <option key={kind}>{kind}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove ${file.name}`}
                    onClick={() => setFiles(list => list.filter(f => f.key !== file.key))}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
            <label className="secondary compact rtm-suggest-upload">
              <Upload size={14} />
              Add files
              <input
                type="file"
                multiple
                hidden
                accept=".docx,.pdf,.txt,.md,.xlsx,.csv"
                onChange={e => {
                  void addFiles(e.target.files)
                  e.target.value = ''
                }}
              />
            </label>
          </section>
          <label className="rtm-checkbox">
            <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
            {`Send the chosen requirements, their existing test cases and these files to this account’s Document Agent (${agent.name || 'AI'} · ${agent.model || ''}).`}
          </label>
          {busy && (
            <p className="rtm-hint" role="status">
              {busy}
            </p>
          )}
          {error && (
            <p className="rtm-error" role="alert">
              {error}
            </p>
          )}
          <footer className="rtm-dialog-actions">
            <button type="button" className="secondary" disabled={Boolean(busy)} onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              disabled={Boolean(busy) || !consent || !chosen.length || (mode === 'draft' && !focus.length)}
              onClick={() => void suggest()}
            >
              <Sparkles size={16} />
              Suggest test cases
            </button>
          </footer>
        </div>
      )}
      {result && (
        <div className="rtm-suggest">
          <p className="rtm-hint">
            {`${result.suggestions.length} suggestion${result.suggestions.length === 1 ? '' : 's'} from ${result.provider} · ${result.model}. Untick what you don't want; the rest are saved as Draft, to review and set Ready.`}
          </p>
          {(result.unclear.length > 0 || result.notes.length > 0) && (
            <section className="panel rtm-insights" aria-label="Notes from the AI">
              <ul>
                {result.unclear.map(item => (
                  <li key={item.code}>{`${item.code} is too vague to test: ${item.reason}`}</li>
                ))}
                {result.notes.map(note => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </section>
          )}
          <ul className="rtm-suggestions">
            {result.suggestions.map(s => {
              const draft = drafts[s.key]
              const set = (patch: Partial<TestCaseFields & { keep: boolean }>) =>
                setDrafts(all => ({ ...all, [s.key]: { ...all[s.key], ...patch } }))
              return (
                <li key={s.key} className={draft.keep ? '' : 'dropped'}>
                  <div className="rtm-suggestion-head">
                    <input
                      type="checkbox"
                      aria-label={`Keep ${draft.title}`}
                      checked={draft.keep}
                      onChange={e => set({ keep: e.target.checked })}
                    />
                    <input
                      className="rtm-suggestion-title"
                      aria-label="Suggested title"
                      value={draft.title}
                      onChange={e => set({ title: e.target.value })}
                    />
                    <select
                      aria-label="Type"
                      value={draft.type}
                      onChange={e => set({ type: e.target.value as TestCaseFields['type'] })}
                    >
                      {TEST_CASE_TYPES.map(t => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                    <select
                      aria-label="Priority"
                      value={draft.priority}
                      onChange={e => set({ priority: e.target.value as TestCaseFields['priority'] })}
                    >
                      {TEST_CASE_PRIORITIES.map(p => (
                        <option key={p}>{p}</option>
                      ))}
                    </select>
                  </div>
                  <small className="rtm-case-muted">{`${codes(draft.requirementIds)}${s.why ? ` · ${s.why}` : ''}`}</small>
                  {draft.preconditions && <small>{`Preconditions: ${draft.preconditions}`}</small>}
                  <ol>
                    {draft.steps.map((step, index) => (
                      <li key={`${s.key}-${index}`}>
                        <span>{step.action}</span>
                        <small>{`Expected: ${step.expected || '—'}`}</small>
                      </li>
                    ))}
                  </ol>
                  {s.quote && <blockquote>{`“${s.quote.text}” — ${s.quote.sourceName}`}</blockquote>}
                </li>
              )
            })}
          </ul>
          {!result.suggestions.length && <p className="rtm-hint">No test case to suggest. See the notes above.</p>}
          {error && (
            <p className="rtm-error" role="alert">
              {error}
            </p>
          )}
          <footer className="rtm-dialog-actions">
            <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => setResult(null)}>
              Back
            </button>
            <button
              type="button"
              className="primary"
              disabled={Boolean(busy) || !kept.length}
              onClick={() => void save()}
            >
              {busy || `Save ${kept.length} as Draft`}
            </button>
          </footer>
        </div>
      )}
    </Modal>
  )
}
