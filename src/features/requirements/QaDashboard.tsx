// Requirements & Traceability › QA dashboard: every RTM the person can see and, with Trackers, every QA ticket queue,
// on one page: pass rate, first-time pass, retests, open defects, the newest release of each RTM, and the last 14 days
// of testing (qaDashboard.ts). Reads only.
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, CheckCircle2, RefreshCw, XCircle } from 'lucide-react'
import type { RtmStore } from './rtm'
import ClientSelect from '../../shared/ui/SearchSelect'
import {
  ACTIVITY_DAYS,
  activityByDay,
  byConcern,
  qaTotals,
  type QaEvent,
  type QueueQaRow,
  type RtmQaRow,
} from './qaDashboard'

type RtmPart = { rtms: RtmQaRow[]; events: QaEvent[]; defectsAvailable: boolean }
type QueuePart = { queues: QueueQaRow[]; events: QaEvent[] }

async function load(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: 'same-origin' })
  const data = await response.json().catch(() => ({}))
  return { status: response.status, ok: response.ok, data }
}
const rate = (value: number | null) => (value === null ? '—' : `${value}%`)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function QaDashboard({
  store,
  context,
  onOpenRtm,
  onBack,
}: {
  store: RtmStore
  context: { clientId?: string; projectId?: string }
  onOpenRtm: (id: string) => void
  onBack: () => void
}) {
  const [client, setClient] = useState(context.clientId || ''),
    [project, setProject] = useState(context.projectId || ''),
    [rtmPart, setRtmPart] = useState<RtmPart | null>(null),
    [queuePart, setQueuePart] = useState<QueuePart | null>(null),
    [queueNote, setQueueNote] = useState(''),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [version, setVersion] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    Promise.all([
      load('/api/requirements/qa-dashboard', controller.signal),
      load('/api/tracker-qa-dashboard', controller.signal).catch(() => null),
    ])
      .then(([rtms, queues]) => {
        if (!rtms.ok) throw new Error(rtms.data.error || 'The QA dashboard is unavailable right now.')
        setRtmPart(rtms.data as RtmPart)
        // Without Trackers (403) the ticket part is simply left out.
        if (queues?.ok) {
          setQueuePart(queues.data as QueuePart)
          setQueueNote('')
        } else {
          setQueuePart(null)
          setQueueNote(
            queues && queues.status !== 403 ? queues.data.error || 'QA ticket queues could not be loaded.' : '',
          )
        }
      })
      .catch(e => {
        if (!controller.signal.aborted) setError((e as Error).message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [version])

  const inScope = (clients: string[], projects: string[]) =>
    (!client || clients.includes(client)) && (!project || projects.includes(project))
  const rtms = useMemo(
    () => (rtmPart?.rtms || []).filter(r => inScope([r.clientId], [r.projectId])).sort(byConcern),
    [rtmPart, client, project],
  )
  const queues = useMemo(
    () => (queuePart?.queues || []).filter(q => inScope(q.clientIds, q.projectIds)),
    [queuePart, client, project],
  )
  const totals = qaTotals(rtms, queues)
  const days = useMemo(() => {
    const sources = new Set([...rtms.map(r => r.id), ...queues.map(q => q.id)])
    const events = [...(rtmPart?.events || []), ...(queuePart?.events || [])].filter(e => sources.has(e.source))
    return activityByDay(events, new Date())
  }, [rtmPart, queuePart, rtms, queues])
  const clientName = (id: string) => store.clients.find(c => c.id === id)?.name || ''

  return (
    <div className="rtm-qa-dash">
      <div className="rtm-page-heading">
        <div>
          <span className="rtm-eyebrow">REQUIREMENTS & TRACEABILITY</span>
          <h2>QA dashboard</h2>
          <p>How testing stands across your RTMs and QA ticket queues: results, retests, defects and releases.</p>
        </div>
        <button className="secondary" onClick={onBack}>
          <ArrowLeft size={17} />
          Back to RTMs
        </button>
      </div>
      <div className="rtm-filters panel">
        <label>
          Client
          <ClientSelect
            clients={store.clients}
            value={client}
            onChange={value => setClient(value)}
            extra={[{ value: '', label: 'All clients' }]}
            disabled={Boolean(context.clientId)}
          />
        </label>
        <label>
          Project
          <select value={project} onChange={e => setProject(e.target.value)} disabled={Boolean(context.projectId)}>
            <option value="">All projects</option>
            {store.projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <button className="secondary" onClick={() => setVersion(v => v + 1)} disabled={loading}>
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>
      {error && (
        <p className="rtm-error" role="alert">
          {error}
        </p>
      )}
      {loading && !rtmPart && !error && <p className="rtm-hint">Loading the QA dashboard…</p>}
      {rtmPart && (
        <>
          <div className="rtm-coverage-strip" aria-label="QA totals">
            <div>
              <strong>{rate(totals.passRate)}</strong>
              <span>Pass rate</span>
              <small>{`${totals.passed} of ${totals.executed} run cases, latest result`}</small>
            </div>
            <div>
              <strong>{rate(totals.firstTimePassRate)}</strong>
              <span>First-time pass</span>
              <small>{`${totals.firstPass} of ${totals.tested} cases and tickets`}</small>
            </div>
            <div>
              <strong>{totals.retests}</strong>
              <span>Retests</span>
              <small>Tests after an item's first</small>
            </div>
            <div>
              <strong>{rtmPart.defectsAvailable ? totals.openDefects : '—'}</strong>
              <span>Open defects</span>
              <small>
                {rtmPart.defectsAvailable
                  ? `${totals.critical} Critical · ${totals.major} Major`
                  : 'Needs database update v50'}
              </small>
            </div>
            <div>
              <strong>{totals.releases ? `${totals.releasesReady}/${totals.releases}` : '—'}</strong>
              <span>Releases ready</span>
              <small>Newest release of each RTM</small>
            </div>
            {queuePart && (
              <div>
                <strong>{totals.waiting}</strong>
                <span>Tickets waiting</span>
                <small>{`Ready for QA or to retest, of ${totals.tickets}`}</small>
              </div>
            )}
          </div>
          <Activity days={days} />
          <section className="panel rtm-qa-dash-section" aria-label="RTMs">
            <h3>{`RTMs (${rtms.length})`}</h3>
            {rtms.length ? (
              <div className="rtm-qa-dash-table">
                <table>
                  <thead>
                    <tr>
                      <th>RTM</th>
                      <th>Requirements passed</th>
                      <th>Pass rate</th>
                      <th>First-time pass</th>
                      <th>Retests</th>
                      <th>Failed</th>
                      <th>Blocked</th>
                      <th>Not run</th>
                      <th>Open defects</th>
                      <th className="rtm-qa-dash-wrap">Newest release</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rtms.map(r => (
                      <tr key={r.id}>
                        <td>
                          <button className="rtm-link" onClick={() => onOpenRtm(r.id)}>
                            {r.name}
                          </button>
                          <small>{clientName(r.clientId)}</small>
                        </td>
                        <td>
                          {`${r.requirementsPassed}/${r.requirements}`}
                          <small>{`${r.withCase} with a case`}</small>
                        </td>
                        <td>{rate(r.passRate)}</td>
                        <td>{rate(r.firstTimePassRate)}</td>
                        <td>{r.retests}</td>
                        <td className={r.failed ? 'rtm-qa-dash-bad' : ''}>{r.failed}</td>
                        <td className={r.blocked ? 'rtm-qa-dash-warn' : ''}>{r.blocked}</td>
                        <td>{r.notRun}</td>
                        <td>
                          {rtmPart.defectsAvailable ? r.openDefects : '—'}
                          {rtmPart.defectsAvailable && r.bySeverity.Critical + r.bySeverity.Major > 0 && (
                            <small>{`${r.bySeverity.Critical} Critical · ${r.bySeverity.Major} Major`}</small>
                          )}
                        </td>
                        <td className="rtm-qa-dash-wrap">
                          {r.release ? (
                            <span className={`rtm-qa-dash-release ${r.release.ready ? 'ready' : 'not-ready'}`}>
                              {r.release.ready ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                              {`${r.release.name}: ${r.release.ready ? 'ready' : 'not ready'}`}
                              <small>
                                {[
                                  r.release.criteria
                                    ? `${r.release.met} of ${r.release.criteria} criteria`
                                    : 'No exit criteria',
                                  r.release.decision ? `signed off ${r.release.decision}` : 'no sign-off',
                                ].join(' · ')}
                              </small>
                            </span>
                          ) : (
                            <small>No release yet</small>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rtm-hint">No RTMs here yet. Archived RTMs are left out.</p>
            )}
          </section>
          {queuePart && (
            <section className="panel rtm-qa-dash-section" aria-label="QA ticket queues">
              <h3>{`QA ticket queues (${queues.length})`}</h3>
              {queues.length ? (
                <div className="rtm-qa-dash-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Queue</th>
                        <th>Waiting</th>
                        <th>Testing</th>
                        <th>Failed</th>
                        <th>Blocked</th>
                        <th>Passed</th>
                        <th>First-time pass</th>
                        <th>Retests</th>
                        <th>Tested this week</th>
                      </tr>
                    </thead>
                    <tbody>
                      {queues.map(q => (
                        <tr key={q.id}>
                          <td>
                            <strong>{q.name}</strong>
                            <small>{plural(q.tickets, 'ticket')}</small>
                          </td>
                          <td>
                            {q.waiting}
                            {q.oldestWaitingDays !== null && q.waiting > 0 && (
                              <small>{`oldest ${plural(q.oldestWaitingDays, 'day')}`}</small>
                            )}
                          </td>
                          <td>{q.byStatus.Testing}</td>
                          <td className={q.byStatus.Failed ? 'rtm-qa-dash-bad' : ''}>{q.byStatus.Failed}</td>
                          <td className={q.byStatus.Blocked ? 'rtm-qa-dash-warn' : ''}>{q.byStatus.Blocked}</td>
                          <td>{q.byStatus.Passed}</td>
                          <td>{rate(q.firstTimePassRate)}</td>
                          <td>{q.retests}</td>
                          <td>{q.testedThisWeek}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rtm-hint">
                  No QA ticket queues here. Create one in Trackers from the QA ticket queue template.
                </p>
              )}
            </section>
          )}
          {queueNote && <p className="rtm-hint">{queueNote}</p>}
        </>
      )}
    </div>
  )
}

const SERIES = [
  { key: 'passed', label: 'Passed' },
  { key: 'failed', label: 'Failed' },
  { key: 'blocked', label: 'Blocked' },
] as const

/** Tests per day, stacked by outcome, with a hover/focus tooltip and the same numbers as a table. */
function Activity({ days }: { days: ReturnType<typeof activityByDay> }) {
  const [hover, setHover] = useState<number | null>(null)
  const totals = days.map(day => day.passed + day.failed + day.blocked)
  const most = Math.max(1, ...totals)
  const all = totals.reduce((sum, n) => sum + n, 0)
  const describe = (index: number) => {
    const day = days[index]
    return `${day.label}: ${day.passed} passed, ${day.failed} failed, ${day.blocked} blocked`
  }
  return (
    <section className="panel rtm-qa-dash-section" aria-label="Testing activity">
      <div className="rtm-qa-dash-head">
        <h3>{`Testing, last ${ACTIVITY_DAYS} days`}</h3>
        <ul className="rtm-qa-dash-legend">
          {SERIES.map(series => (
            <li key={series.key}>
              <span className={`rtm-qa-dash-swatch ${series.key}`} />
              {series.label}
            </li>
          ))}
        </ul>
      </div>
      {all ? (
        <div className="rtm-qa-dash-chart" onMouseLeave={() => setHover(null)}>
          {days.map((day, index) => (
            <div
              key={day.day}
              className={`rtm-qa-dash-day${index >= days.length / 2 ? ' late' : ''}`}
              onMouseEnter={() => setHover(index)}
            >
              <div
                className="rtm-qa-dash-bar"
                tabIndex={0}
                role="img"
                aria-label={describe(index)}
                onFocus={() => setHover(index)}
                onBlur={() => setHover(null)}
              >
                <div className="rtm-qa-dash-stack" style={{ height: `${(totals[index] / most) * 100}%` }}>
                  {SERIES.map(series =>
                    day[series.key] ? (
                      <span key={series.key} className={series.key} style={{ flexGrow: day[series.key] }} />
                    ) : null,
                  )}
                </div>
              </div>
              <small aria-hidden="true">{index % 2 === days.length % 2 ? '' : day.label}</small>
              {hover === index && (
                <div className="rtm-qa-dash-tip" role="tooltip">
                  <strong>{day.label}</strong>
                  {SERIES.map(series => (
                    <span key={series.key}>
                      <i className={`rtm-qa-dash-swatch ${series.key}`} />
                      {`${series.label} ${day[series.key]}`}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="rtm-hint">{`No tests recorded in the last ${ACTIVITY_DAYS} days.`}</p>
      )}
      {all > 0 && (
        <details className="rtm-qa-dash-data">
          <summary>Show as a table</summary>
          <table>
            <thead>
              <tr>
                <th>Day</th>
                <th>Passed</th>
                <th>Failed</th>
                <th>Blocked</th>
              </tr>
            </thead>
            <tbody>
              {days.map(day => (
                <tr key={day.day}>
                  <td>{day.label}</td>
                  <td>{day.passed}</td>
                  <td>{day.failed}</td>
                  <td>{day.blocked}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  )
}
