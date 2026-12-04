// The Test view of a QA ticket queue tracker: the queue of tickets by QA status on the left; on the right the chosen
// ticket, a checklist to run it through (Pass, Fail or Blocked per check, with what actually happened), screenshots kept
// with the ticket's task, a comment to paste into the ticket, and the earlier tests. Finishing a test keeps it in the
// row's history and sets the row's QA status, build, retests and last-tested date (see qaTickets.ts).
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCheck,
  ClipboardCopy,
  ExternalLink,
  Paperclip,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react'
import type { Cell, OptionColor, TrackerColumn, TrackerRow } from './trackerModel'
import {
  cellsAfterTest,
  cellText,
  CHECK_MARKS,
  checklistFor,
  draftComment,
  optionId,
  outcomeOf,
  QA_CHECKLISTS,
  QA_ENVIRONMENTS,
  qaColumns,
  qaQueue,
  type QaCheck,
  type QaTest,
} from './qaTickets'
import { trackerApi } from './trackerApi'
import { AI_CHECKLIST_LIMITS, type DraftedChecklist } from './qaChecklistAi'
import { Pill } from './trackerUi'
import { requestJson } from '../../shared/http'

type Person = { id: string; name: string }
const toneOf = (column: TrackerColumn | undefined, row: TrackerRow): OptionColor =>
  column?.options?.find(option => option.id === row.cells[column.id])?.color || 'gray'

export default function TrackerQaTest({
  trackerId,
  columns,
  rows,
  canEdit,
  today,
  me,
  onEditCells,
  onAddTicket,
  onOpenRow,
  onOpenTask,
  canAskJarvis = false,
}: {
  trackerId: string
  columns: TrackerColumn[]
  rows: TrackerRow[]
  canEdit: boolean
  today: string
  me?: Person
  /** Jarvis can draft checks for the ticket. */
  canAskJarvis?: boolean
  onEditCells: (row: TrackerRow, cells: Record<string, Cell>) => void
  /** Adds the ticket's row; the new row's id when it was added. */
  onAddTicket: (cells: Record<string, Cell>) => Promise<string | undefined>
  onOpenRow: (row: TrackerRow) => void
  onOpenTask?: (taskId: string) => void
}) {
  const qa = useMemo(() => qaColumns(columns), [columns])
  const queue = useMemo(() => qaQueue(columns, rows), [columns, rows])
  const [chosenId, setChosenId] = useState('')
  const [adding, setAdding] = useState(false)
  const order = queue.filter(group => group.status !== 'Passed').flatMap(group => group.rows)
  const chosen = rows.find(row => row.id === chosenId) || order[0]
  // The first ticket is chosen by itself, and stays chosen once tested (even when it moves to Passed).
  useEffect(() => {
    if (chosen && chosen.id !== chosenId) setChosenId(chosen.id)
  }, [chosen, chosenId])
  if (!qa.status)
    return (
      <p className="trk-qa-note">
        The Test view needs the QA status column of the QA ticket queue template. Add a Choice column named "QA status".
      </p>
    )
  const next = () => {
    const at = order.findIndex(row => row.id === chosen?.id)
    const after = order[at + 1] || order.find(row => row.id !== chosen?.id)
    if (after) setChosenId(after.id)
  }
  return (
    <div className="trk-qa">
      <div className="trk-qa-counts">
        {queue.map(group => (
          <div key={group.status}>
            <strong>{group.rows.length}</strong>
            <span>{group.status}</span>
          </div>
        ))}
      </div>
      <div className="trk-qa-body">
        <nav className="trk-qa-queue" aria-label="Ticket queue">
          {canEdit && (
            <button type="button" className="trk-button" onClick={() => setAdding(true)}>
              <Plus size={14} aria-hidden="true" /> Add ticket
            </button>
          )}
          {queue.map(group =>
            group.status === 'Passed' ? (
              <details key={group.status}>
                <summary>{`Passed (${group.rows.length})`}</summary>
                <QueueItems rows={group.rows} qa={qa} chosen={chosen} onPick={setChosenId} />
              </details>
            ) : (
              <section key={group.status} aria-label={group.status}>
                <h3>{`${group.status} (${group.rows.length})`}</h3>
                <QueueItems rows={group.rows} qa={qa} chosen={chosen} onPick={setChosenId} />
              </section>
            ),
          )}
        </nav>
        {chosen ? (
          <TicketTest
            key={chosen.id}
            trackerId={trackerId}
            columns={columns}
            row={chosen}
            canEdit={canEdit}
            today={today}
            me={me}
            hasNext={order.some(row => row.id !== chosen.id)}
            onNext={next}
            onEditCells={onEditCells}
            onOpenRow={onOpenRow}
            onOpenTask={onOpenTask}
            canAskJarvis={canAskJarvis}
          />
        ) : (
          <section className="trk-qa-ticket trk-qa-empty">
            <h3>No ticket to test</h3>
            <p>Add the tickets that are ready for QA. Each becomes a row and a task, so your time log goes to Seeds.</p>
          </section>
        )}
      </div>
      {adding && (
        <AddTicket
          columns={columns}
          today={today}
          me={me}
          onClose={() => setAdding(false)}
          onAdd={async cells => {
            const id = await onAddTicket(cells)
            if (id) {
              setChosenId(id)
              setAdding(false)
            }
          }}
        />
      )}
    </div>
  )
}

function QueueItems({
  rows,
  qa,
  chosen,
  onPick,
}: {
  rows: TrackerRow[]
  qa: ReturnType<typeof qaColumns>
  chosen?: TrackerRow
  onPick: (id: string) => void
}) {
  if (!rows.length) return <p className="trk-qa-none">None</p>
  return (
    <ul>
      {rows.map(row => (
        <li key={row.id}>
          <button
            type="button"
            className={row.id === chosen?.id ? 'on' : ''}
            aria-current={row.id === chosen?.id ? 'true' : undefined}
            onClick={() => onPick(row.id)}
          >
            <small>{[cellText(qa.ticket, row.cells), cellText(qa.type, row.cells)].filter(Boolean).join(' · ')}</small>
            <span>{cellText(qa.title, row.cells) || cellText(qa.ticket, row.cells) || 'Untitled ticket'}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

const JARVIS_LIST = 'jarvis'

/** Draft with Jarvis: an optional note, then the drafted checks to keep (all ticked to start) and questions to ask. */
function JarvisChecklist({
  trackerId,
  rowId,
  build,
  environment,
  marked,
  onUse,
}: {
  trackerId: string
  rowId: string
  build: string
  environment: string
  /** Some checks already have a result, so replacing them asks first. */
  marked: boolean
  onUse: (checks: DraftedChecklist['checks'], how: 'replace' | 'add') => void
}) {
  const [open, setOpen] = useState(false),
    [note, setNote] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [draft, setDraft] = useState<DraftedChecklist | null>(null),
    [keep, setKeep] = useState<boolean[]>([])
  const pending = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => pending.current?.abort(), [])
  const close = () => {
    pending.current?.abort()
    setOpen(false)
    setDraft(null)
    setError('')
    setBusy(false)
  }
  const ask = async () => {
    if (busy) return
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    setDraft(null)
    try {
      const result = await trackerApi.qaChecklist(trackerId, rowId, { note, build, environment }, controller.signal)
      setDraft(result)
      setKeep(result.checks.map(() => true))
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const kept = draft ? draft.checks.filter((_, index) => keep[index]) : []
  const use = (how: 'replace' | 'add') => {
    if (!kept.length) return
    if (how === 'replace' && marked && !window.confirm('Replace the checks, and the results you marked, with these?'))
      return
    onUse(kept, how)
    close()
  }
  if (!open)
    return (
      <div className="trk-qa-jarvis-open">
        <button type="button" className="trk-button" onClick={() => setOpen(true)}>
          <Sparkles size={14} aria-hidden="true" /> Draft checks with Jarvis
        </button>
      </div>
    )
  return (
    <section className="trk-qa-jarvis" aria-label="Draft checks with Jarvis">
      <label>
        What should Jarvis focus on? (optional)
        <textarea
          rows={2}
          value={note}
          maxLength={AI_CHECKLIST_LIMITS.note}
          placeholder="e.g. senior and PWD discounts on partial refunds"
          onChange={e => setNote(e.target.value)}
        />
      </label>
      <p className="trk-qa-jarvis-hint">
        Jarvis gets this ticket's ID, title, type, description, build and environment. Nothing changes until you use the
        checks.
      </p>
      <div className="trk-qa-tools">
        <button type="button" className="trk-button primary" disabled={busy} onClick={() => void ask()}>
          <Sparkles size={14} aria-hidden="true" />{' '}
          {busy ? 'Jarvis is drafting…' : draft ? 'Draft again' : 'Draft checks'}
        </button>
        <button type="button" className="trk-button" onClick={close}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="trk-qa-error" role="alert">
          {error}
        </p>
      )}
      {draft && (
        <>
          <ul className="trk-qa-jarvis-checks" aria-label="Drafted checks">
            {draft.checks.map((item, index) => (
              <li key={`${index}:${item.check}`}>
                <label>
                  <input
                    type="checkbox"
                    checked={keep[index] ?? false}
                    onChange={e => setKeep(list => list.map((value, i) => (i === index ? e.target.checked : value)))}
                    aria-label={`Keep: ${item.check}`}
                  />
                  <span>
                    <strong>{item.check}</strong>
                    {item.expected && <small>{`Expected: ${item.expected}`}</small>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {draft.questions.length > 0 && (
            <div className="trk-qa-jarvis-questions" aria-label="Questions for the developer" role="note">
              <strong>Questions for the developer</strong>
              <ul>
                {draft.questions.map(question => (
                  <li key={question}>{question}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="trk-qa-tools">
            <button type="button" className="trk-button primary" disabled={!kept.length} onClick={() => use('replace')}>
              {`Use these ${kept.length} check${kept.length === 1 ? '' : 's'}`}
            </button>
            <button type="button" className="trk-button" disabled={!kept.length} onClick={() => use('add')}>
              Add to the current checks
            </button>
          </div>
        </>
      )}
    </section>
  )
}

const fromList = (id: string): QaCheck[] =>
  (QA_CHECKLISTS.find(list => list.id === id) || QA_CHECKLISTS[0]).checks.map(item => ({
    ...item,
    mark: '',
    actual: '',
  }))

/** One ticket: its details, the checklist being run, the comment for the ticket, and its earlier tests. */
function TicketTest({
  trackerId,
  columns,
  row,
  canEdit,
  today,
  me,
  hasNext,
  onNext,
  onEditCells,
  onOpenRow,
  onOpenTask,
  canAskJarvis,
}: {
  trackerId: string
  columns: TrackerColumn[]
  row: TrackerRow
  canAskJarvis: boolean
  canEdit: boolean
  today: string
  me?: Person
  hasNext: boolean
  onNext: () => void
  onEditCells: (row: TrackerRow, cells: Record<string, Cell>) => void
  onOpenRow: (row: TrackerRow) => void
  onOpenTask?: (taskId: string) => void
}) {
  const qa = qaColumns(columns)
  const text = (key: keyof typeof qa) => cellText(qa[key], row.cells)
  const status = text('status') || 'Ready for QA'
  const type = text('type')
  const [tests, setTests] = useState<QaTest[] | null>(null),
    [listId, setListId] = useState(() => checklistFor(type).id),
    [checks, setChecks] = useState<QaCheck[]>(() => fromList(checklistFor(type).id)),
    [build, setBuild] = useState(text('build')),
    [environment, setEnvironment] = useState(text('environment') || 'UAT'),
    [comment, setComment] = useState(''),
    [commentEdited, setCommentEdited] = useState(false),
    [files, setFiles] = useState<string[]>([]),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [finished, setFinished] = useState<QaTest | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    trackerApi
      .qaTests(trackerId, row.id, controller.signal)
      .then(result => setTests(result.tests))
      .catch(e => {
        if (!controller.signal.aborted) setError((e as Error).message)
      })
    return () => controller.abort()
  }, [trackerId, row.id])
  const retest = tests?.length || 0
  const outcome = outcomeOf(checks)
  const drafted = draftComment({ outcome, build, environment, retest, checks })
  const shownComment = commentEdited ? comment : drafted
  const setCheck = (index: number, patch: Partial<QaCheck>) =>
    setChecks(list => list.map((check, i) => (i === index ? { ...check, ...patch } : check)))
  const setStatus = (label: string, extra: Record<string, Cell> = {}) => {
    const id = optionId(qa.status, label)
    if (id) onEditCells(row, { [qa.status!.id]: id, ...extra })
  }
  /** A fresh run of the same checks, after a fix or once a blocker is cleared. */
  const again = (status?: string) => {
    if (status) setStatus(status)
    setFinished(null)
    setChecks(list => list.map(check => ({ ...check, mark: '', actual: '' })))
    setCommentEdited(false)
    setFiles([])
  }
  const start = () => setStatus('Testing', qa.tester && me && !row.cells[qa.tester.id] ? { [qa.tester.id]: me.id } : {})
  const finish = async () => {
    if (!outcome || busy) return
    setBusy('Saving the test…')
    setError('')
    try {
      const { test } = await trackerApi.addQaTest(trackerId, row.id, {
        checks,
        build,
        environment,
        comment: shownComment,
      })
      onEditCells(row, cellsAfterTest(columns, test, today))
      setTests(list => [test, ...(list || [])])
      setFinished(test)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  const attach = async (file: File) => {
    if (!row.taskId) return setError('This ticket has no task yet, so there is nowhere to keep the file.')
    if (file.size > 10 * 1024 * 1024) return setError('Files must be 10 MB or smaller.')
    setBusy(`Attaching ${file.name}…`)
    setError('')
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
        reader.onerror = () => reject(new Error('The file could not be read.'))
        reader.readAsDataURL(file)
      })
      await requestJson(`/api/tasks/${row.taskId}/evidence`, {
        method: 'POST',
        body: { fileName: file.name, mimeType: file.type, dataBase64 },
      })
      setFiles(list => [...list, file.name])
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
      if (fileInput.current) fileInput.current.value = ''
    }
  }
  const link = text('link').match(/https?:\/\/[^\s)]+/)?.[0] || ''
  const canTest = canEdit && !finished
  return (
    <section className="trk-qa-ticket" aria-label={`Test ${text('ticket') || text('title')}`}>
      <div className="trk-qa-head">
        <div>
          <small>
            {[
              text('ticket'),
              type,
              text('developer') && `Developer: ${text('developer')}`,
              (finished ? finished.retest : retest) ? `Retest ${finished ? finished.retest : retest}` : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
          <h3>{text('title') || text('ticket') || 'Untitled ticket'}</h3>
        </div>
        <div className="trk-qa-head-actions">
          <Pill tone={toneOf(qa.status, row)}>{status}</Pill>
          {link && (
            <a className="trk-button" href={link} target="_blank" rel="noreferrer">
              <ExternalLink size={14} aria-hidden="true" /> Open ticket
            </a>
          )}
          <button type="button" className="trk-button" onClick={() => onOpenRow(row)}>
            Row and comments
          </button>
          {row.taskId && onOpenTask && (
            <button type="button" className="trk-button" onClick={() => onOpenTask(row.taskId)}>
              Task and time log
            </button>
          )}
        </div>
      </div>
      {text('description') && <p className="trk-qa-description">{text('description')}</p>}
      {canEdit && !finished && (
        <div className="trk-qa-status-actions">
          {status !== 'Testing' && status !== 'Passed' && (
            <button type="button" className="trk-button" onClick={start}>
              <Play size={14} aria-hidden="true" /> Start testing
            </button>
          )}
          {status === 'Failed' && (
            <button type="button" className="trk-button" onClick={() => again('To retest')}>
              <RotateCcw size={14} aria-hidden="true" /> Fixed: ready to retest
            </button>
          )}
        </div>
      )}
      {finished ? (
        <div className={`trk-qa-done trk-qa-${finished.outcome.toLowerCase()}`} role="status">
          <strong>{`${finished.outcome}${finished.retest ? ` (retest ${finished.retest})` : ''}`}</strong>
          <span>
            {finished.outcome === 'Failed'
              ? 'Saved. Paste the comment into the ticket and send it back to the developer.'
              : finished.outcome === 'Blocked'
                ? 'Saved. Paste the comment into the ticket so the blocker gets cleared.'
                : 'Saved, and the ticket’s task is completed. Paste the comment into the ticket.'}
          </span>
          <CommentBox value={finished.comment} readOnly />
          <div className="trk-qa-status-actions">
            {canEdit && finished.outcome === 'Failed' && (
              <button type="button" className="trk-button" onClick={() => again('To retest')}>
                <RotateCcw size={14} aria-hidden="true" /> Fixed: ready to retest
              </button>
            )}
            {canEdit && finished.outcome === 'Blocked' && (
              <button type="button" className="trk-button" onClick={() => again()}>
                <RotateCcw size={14} aria-hidden="true" /> Test again
              </button>
            )}
            {hasNext && (
              <button type="button" className="trk-button primary" onClick={onNext}>
                Next ticket
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="trk-qa-fields">
            <label>
              Build
              <input value={build} disabled={!canTest} onChange={e => setBuild(e.target.value)} placeholder="4.1.7" />
            </label>
            <label>
              Environment
              <select value={environment} disabled={!canTest} onChange={e => setEnvironment(e.target.value)}>
                {QA_ENVIRONMENTS.map(env => (
                  <option key={env}>{env}</option>
                ))}
              </select>
            </label>
            <label>
              Checklist
              <select
                value={listId}
                disabled={!canTest}
                onChange={e => {
                  const id = e.target.value
                  if (
                    checks.some(check => check.mark || check.actual) &&
                    !window.confirm('Start over with this checklist?')
                  )
                    return
                  setListId(id)
                  setChecks(fromList(id))
                }}
              >
                {QA_CHECKLISTS.map(list => (
                  <option key={list.id} value={list.id}>
                    {list.name}
                  </option>
                ))}
                {listId === JARVIS_LIST && <option value={JARVIS_LIST}>Drafted by Jarvis</option>}
              </select>
            </label>
          </div>
          {canTest && canAskJarvis && (
            <JarvisChecklist
              trackerId={trackerId}
              rowId={row.id}
              build={build}
              environment={environment}
              marked={checks.some(check => check.mark || check.actual)}
              onUse={(drafted, how) => {
                const fresh = drafted.map(item => ({ ...item, mark: '' as const, actual: '' }))
                if (how === 'replace') {
                  setListId(JARVIS_LIST)
                  setChecks(fresh)
                } else setChecks(list => [...list, ...fresh])
              }}
            />
          )}
          <ol className="trk-qa-checks">
            {checks.map((check, index) => (
              <li key={index} className={check.mark === 'Fail' ? 'failed' : ''}>
                <div className="trk-qa-check-text">
                  <input
                    aria-label={`Check ${index + 1}`}
                    value={check.check}
                    disabled={!canTest}
                    onChange={e => setCheck(index, { check: e.target.value })}
                  />
                  <input
                    aria-label={`Check ${index + 1} expected`}
                    value={check.expected}
                    disabled={!canTest}
                    placeholder="Expected"
                    onChange={e => setCheck(index, { expected: e.target.value })}
                  />
                </div>
                <div className="trk-qa-marks" role="group" aria-label={`Check ${index + 1} result`}>
                  {CHECK_MARKS.map(mark => (
                    <button
                      key={mark}
                      type="button"
                      className={`trk-qa-mark trk-qa-mark-${mark.toLowerCase()}`}
                      aria-pressed={check.mark === mark}
                      disabled={!canTest}
                      onClick={() => setCheck(index, { mark: check.mark === mark ? '' : mark })}
                    >
                      {mark}
                    </button>
                  ))}
                  {canTest && checks.length > 1 && (
                    <button
                      type="button"
                      className="trk-icon-button"
                      aria-label={`Remove check ${index + 1}`}
                      onClick={() => setChecks(list => list.filter((_, i) => i !== index))}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {(check.mark === 'Fail' || check.mark === 'Blocked' || check.actual) && (
                  <textarea
                    aria-label={`Check ${index + 1} actual result`}
                    rows={2}
                    value={check.actual}
                    disabled={!canTest}
                    placeholder={check.mark === 'Blocked' ? 'What blocks it' : 'What actually happened'}
                    onChange={e => setCheck(index, { actual: e.target.value })}
                  />
                )}
              </li>
            ))}
          </ol>
          {canTest && (
            <div className="trk-qa-tools">
              <button
                type="button"
                className="trk-button"
                onClick={() => setChecks(list => [...list, { check: '', expected: '', mark: '', actual: '' }])}
              >
                <Plus size={14} aria-hidden="true" /> Add check
              </button>
              <button
                type="button"
                className="trk-button"
                onClick={() => setChecks(list => list.map(check => ({ ...check, mark: 'Pass' })))}
              >
                <CheckCheck size={14} aria-hidden="true" /> Pass all
              </button>
              <input
                ref={fileInput}
                type="file"
                hidden
                accept="image/*,.pdf,.txt,.csv,.zip,.doc,.docx,.xls,.xlsx"
                onChange={e => {
                  const file = e.target.files?.[0]
                  if (file) void attach(file)
                }}
              />
              <button
                type="button"
                className="trk-button"
                disabled={Boolean(busy) || !row.taskId}
                title={
                  row.taskId
                    ? 'Kept with the ticket’s task, in Google Drive when connected'
                    : 'This ticket has no task yet'
                }
                onClick={() => fileInput.current?.click()}
              >
                <Paperclip size={14} aria-hidden="true" /> Attach screenshot
              </button>
              {files.length > 0 && <small>{`Attached: ${files.join(', ')}`}</small>}
            </div>
          )}
          {outcome && (
            <CommentBox
              value={shownComment}
              readOnly={!canTest}
              onChange={value => {
                setComment(value)
                setCommentEdited(true)
              }}
            />
          )}
          {error && (
            <p className="trk-qa-error" role="alert">
              {error}
            </p>
          )}
          {busy && <p className="trk-qa-note">{busy}</p>}
          {canTest && (
            <div className="trk-qa-finish">
              <span>
                {outcome
                  ? 'Finishing keeps this test in the ticket’s history and updates its QA status.'
                  : 'Mark every check, or fail or block one, to finish.'}
              </span>
              <button
                type="button"
                className={`trk-button primary${outcome === 'Failed' ? ' danger' : ''}`}
                disabled={!outcome || Boolean(busy)}
                onClick={() => void finish()}
              >
                {outcome === 'Failed'
                  ? 'Failed: send back'
                  : outcome === 'Blocked'
                    ? 'Blocked: save'
                    : outcome === 'Passed'
                      ? 'Passed: finish'
                      : 'Finish test'}
              </button>
            </div>
          )}
        </>
      )}
      <section className="trk-qa-history" aria-label="Earlier tests">
        <h4>Earlier tests</h4>
        {!tests && !error && <p className="trk-qa-none">Loading…</p>}
        {tests && !tests.length && <p className="trk-qa-none">Not tested yet.</p>}
        <ul>
          {(tests || []).map(test => (
            <li key={test.id}>
              <details>
                <summary>
                  <Pill tone={test.outcome === 'Passed' ? 'green' : test.outcome === 'Failed' ? 'red' : 'amber'}>
                    {test.outcome}
                  </Pill>
                  <span>
                    {[
                      test.retest ? `Retest ${test.retest}` : 'First test',
                      test.build && `build ${test.build}`,
                      test.environment,
                      `${test.byName} · ${new Date(test.at).toLocaleString()}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </summary>
                <ul>
                  {test.checks.map((check, index) => (
                    <li
                      key={index}
                    >{`${check.mark || '—'}: ${check.check}${check.actual ? ` — ${check.actual}` : ''}`}</li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      </section>
    </section>
  )
}

function CommentBox({
  value,
  readOnly,
  onChange,
}: {
  value: string
  readOnly?: boolean
  onChange?: (value: string) => void
}) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="trk-qa-comment">
      <span>
        Comment for the ticket
        <button
          type="button"
          className="trk-button"
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => setCopied(true))
          }}
        >
          <ClipboardCopy size={14} aria-hidden="true" /> {copied ? 'Copied' : 'Copy'}
        </button>
      </span>
      <textarea
        aria-label="Comment for the ticket"
        rows={4}
        value={value}
        readOnly={readOnly}
        onChange={e => onChange?.(e.target.value)}
      />
    </div>
  )
}

/** A ticket for the queue: its ID, title, type, developer, build and link. It becomes a row (and a task). */
function AddTicket({
  columns,
  today,
  me,
  onClose,
  onAdd,
}: {
  columns: TrackerColumn[]
  today: string
  me?: Person
  onClose: () => void
  onAdd: (cells: Record<string, Cell>) => Promise<void>
}) {
  const qa = qaColumns(columns)
  const [form, setForm] = useState({ ticket: '', title: '', type: 'Bug', developer: '', build: '', link: '' })
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<typeof form>) => setForm(current => ({ ...current, ...patch }))
  const submit = async () => {
    if (!form.ticket.trim() && !form.title.trim()) return
    const cells: Record<string, Cell> = {}
    const put = (key: keyof typeof qa, value: Cell) => {
      if (qa[key] && value !== '' && value !== null) cells[qa[key]!.id] = value
    }
    put('ticket', form.ticket.trim())
    put('title', form.title.trim())
    put('type', optionId(qa.type, form.type))
    put('status', optionId(qa.status, 'Ready for QA'))
    put('developer', form.developer.trim())
    put('build', form.build.trim())
    put('link', form.link.trim())
    put('readySince', today)
    if (me) put('tester', me.id)
    setBusy(true)
    try {
      await onAdd(cells)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="trk-qa-add" role="dialog" aria-label="Add ticket">
      <h3>Add ticket</h3>
      <div className="trk-qa-fields">
        <label>
          Ticket ID
          <input value={form.ticket} onChange={e => set({ ticket: e.target.value })} placeholder="POS-1418" autoFocus />
        </label>
        <label className="wide">
          Title
          <input
            value={form.title}
            onChange={e => set({ title: e.target.value })}
            placeholder="What the ticket is about"
          />
        </label>
        <label>
          Type
          <select value={form.type} onChange={e => set({ type: e.target.value })}>
            {(qa.type?.options || []).map(option => (
              <option key={option.id}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          Developer
          <input value={form.developer} onChange={e => set({ developer: e.target.value })} />
        </label>
        <label>
          Build
          <input value={form.build} onChange={e => set({ build: e.target.value })} />
        </label>
        <label className="wide">
          Ticket link
          <input value={form.link} onChange={e => set({ link: e.target.value })} placeholder="https://…" />
        </label>
      </div>
      <div className="trk-qa-finish">
        <button type="button" className="trk-button" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="trk-button primary"
          disabled={busy || (!form.ticket.trim() && !form.title.trim())}
          onClick={() => void submit()}
        >
          {busy ? 'Adding…' : 'Add to the queue'}
        </button>
      </div>
    </div>
  )
}
