import type { AppState, SignedInUser } from '../../app/useAppState'
import { DashboardActionTable, DashboardActivityTimeline } from './ActionCenterParts'
import { ChevronRight, LayoutGrid, Plus, Sparkles, Users } from 'lucide-react'
import { canBrowseTeamActionCenter, type ActionCenterScopeSelection } from './actionCenterScope'
import GoogleCalendarPanel from '../integrations/GoogleCalendarPanel'
import ClientSelect from '../../shared/ui/SearchSelect'
import { isClosedProject } from '../tasks/lifecycle'
import { lazy, type ReactNode, Suspense, useMemo, useState } from 'react'
import { isBeforeSeedsWork } from '../../shared/seeds'
import { type SourceFilter, SourceFilterSelect, sourceMatches } from '../seeds/SeedsPage'
import { MorningBrief } from './MorningBrief'
import {
  type ActionCenterLayout,
  type LayoutItem,
  addWidget,
  keyOf,
  LAYOUT_LIMIT,
  removeWidget,
  setWidgetSettings,
  setWidgetWidth,
  type WidgetId,
  widgetLabel,
  widgetsToAdd,
} from '../../shared/actionCenterLayout'
import { type CountTile, type QuickLink, tilesOf, weeklyHoursOf } from '../../shared/actionCenterSettings'
import { businessDateKey } from '../../shared/businessDate'
import type { UserAccount } from '../../shared/types'
import { fieldValues, type ReportData, sourceFields, sourceRecords } from '../reports/custom/reportData'
import { CountTiles, CountTilesDialog } from './ActionCenterCounts'
import { FollowUpsWidget, LinksWidget, TimeWidget, TrackerChangesWidget } from './ActionCenterMore'
import {
  BuildWidgetDialog,
  CustomWidget,
  newSqlWidget,
  PinnedWidget,
  useActionCenterExplorer,
  useReportEngine,
  useSavedReports,
} from './ActionCenterReports'
import type { Widget } from '../reports/custom/reportModel'
import { builtinValue, customValue } from './countTiles'
import { DrillPanel } from './DrillPanel'
import { type Drill, type TasksFilter, tileDrill } from './drillDown'
import { requestJson } from '../../shared/http'
import { CustomizeBar, WidgetFrame } from './ActionCenterCustomize'
import { DocHubWidget, RolloutsWidget, WorkHubWidget } from './ActionCenterWidgets'
import { LogTimeWidget } from './LogTimeWidget'
import { useActionCenterLayout } from './useActionCenterLayout'

// Jarvis downloads when it is opened.
const JarvisReportDialog = lazy(() =>
  import('../reports/explorer/Jarvis').then(module => ({ default: module.JarvisReportDialog })),
)

/** Action Center screen. It reads the app state; see app/useAppState. */
export function ActionCenterPage({ app, currentUser }: { app: AppState; currentUser: SignedInUser }) {
  const {
    actionCenterScope,
    actionCenterScopeLabel,
    actionCenterUsers,
    actionCenterWaitingDev,
    actionCenterWaitingTitle,
    actionCenterWorkItems,
    actionItems,
    activityRange,
    aiClientId,
    aiProjectId,
    assessDashboardAI,
    applyTaskUpdate,
    canEditActionItem,
    canUseAI,
    canWrite,
    dashboardAiBusy,
    dashboardAiError,
    dashboardAiPrompt,
    dashboardAiResult,
    hasModule,
    openActivityModal,
    openDashboardAiResult,
    openTaskEditor,
    openTrackerLink,
    resolvedActionCenterScope,
    setActionCenterScope,
    setActivityRange,
    setAiClientId,
    setAiProjectId,
    setDashboardAiError,
    setDashboardAiPrompt,
    setDashboardAiResult,
    setView,
    store,
    todayActivities,
    todayFollowUps,
    toggleActivityDone,
    trackerLinks,
    weekActivities,
    weekFollowUps,
  } = app
  // Once Seeds is on: show the work From Seeds or Before Seeds (or all), like the Tasks page.
  const [folder, setFolder] = useState<SourceFilter>('seeds')
  const shownActionItems = store.seeds?.cutoverAt
    ? actionItems.filter(item =>
        sourceMatches(folder, { beforeSeeds: isBeforeSeedsWork(item, store.projects, store.clients) }),
      )
    : actionItems
  const layout = useActionCenterLayout(currentUser, hasModule)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<ActionCenterLayout>([])
  const [dragging, setDragging] = useState('')
  const [editingTiles, setEditingTiles] = useState('')
  /** The builder: a new widget ('new', or 'new-sql' for a SQL query) or the key of the one being changed. */
  const [building, setBuilding] = useState('')
  const [jarvisOpen, setJarvisOpen] = useState(false)
  const [addNote, setAddNote] = useState('')
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([])
  const startCustomizing = () => {
    setAddNote('')
    setDraft(layout.layout)
    setEditing(true)
    // Administrators can save the layout as a role's starting layout: the roles come from Settings › Roles.
    if (currentUser.role === 'Administrator' && !roles.length)
      void requestJson<{ roles: { id: string; name: string }[] }>('/api/account/roles', { noStore: true })
        .then(result => setRoles((result.roles || []).map(role => ({ id: role.id, name: role.name }))))
        .catch(() => setRoles([]))
  }
  const widgets: Partial<Record<WidgetId, ReactNode>> = {
    brief: <MorningBrief key={`${currentUser.organizationId}:${currentUser.id}`} app={app} currentUser={currentUser} />,
    activities: (
      <div className="panel planner-panel dashboard-panel">
        <div className="panel-heading planner-heading dashboard-panel-heading">
          <div>
            <h2>Activities</h2>
            <p>
              Shared tracker activities and legacy calendar copies, plus follow-ups for{' '}
              {resolvedActionCenterScope.kind === 'all'
                ? 'all users'
                : resolvedActionCenterScope.kind === 'user'
                  ? actionCenterUsers.find(account => account.id === resolvedActionCenterScope.userId)?.name ||
                    'the selected user'
                  : 'you'}
              .
            </p>
          </div>
          <div className="planner-actions dashboard-tabs">
            <button
              className={activityRange === 'today' ? 'secondary active-tab' : 'secondary'}
              onClick={() => setActivityRange('today')}
            >
              Today
            </button>
            <button
              className={activityRange === 'week' ? 'secondary active-tab' : 'secondary'}
              onClick={() => setActivityRange('week')}
            >
              This Week
            </button>
            {canWrite && (
              <button className="secondary" onClick={() => openActivityModal()}>
                <Plus size={16} /> Add activity
              </button>
            )}
          </div>
        </div>
        <div className="activity-legend">
          <span>Legacy calendar copies = shared</span>
          <span>Tracker = shared, local only</span>
          <span>Follow-up = assigned task/subtask</span>
          <span>Week = Sunday–Saturday</span>
          {actionCenterScope === 'all' && <span>All users includes unassigned work</span>}
        </div>
        <DashboardActivityTimeline
          mode={activityRange}
          items={activityRange === 'today' ? todayActivities : weekActivities}
          followUps={activityRange === 'today' ? todayFollowUps : weekFollowUps}
          trackerLinks={trackerLinks}
          onOpenTracker={openTrackerLink}
          allItems={store.items}
          accounts={store.accounts}
          clients={store.clients}
          projects={store.projects}
          onEdit={openActivityModal}
          onToggle={toggleActivityDone}
          onEditTask={openTaskEditor}
          canEdit={canWrite}
          canEditTask={canEditActionItem}
        />
      </div>
    ),
    calendar: (
      <GoogleCalendarPanel
        key={`${currentUser.organizationId}:${currentUser.id}`}
        store={store}
        canLog={canWrite && store.seeds?.connected === true}
      />
    ),
    assistant: canUseAI ? (
      <div className="panel dashboard-panel dashboard-ai-card">
        <div className="panel-heading dashboard-panel-heading">
          <div>
            <div className="ai-title-line">
              <Sparkles size={18} />
              <h2>AI BA Assistant</h2>
            </div>
            <p>Drop a client inquiry, meeting note, or problem here and let AI organize the next steps.</p>
          </div>
          <button className="secondary" onClick={() => setView('ai')}>
            Open full assistant <ChevronRight size={16} />
          </button>
        </div>
        <form className="dashboard-ai-body" onSubmit={assessDashboardAI}>
          <div className="dashboard-ai-context">
            <label>
              Client
              <ClientSelect
                clients={store.clients}
                value={aiClientId}
                onChange={value => {
                  setAiClientId(value)
                  setAiProjectId('')
                  setDashboardAiResult(null)
                  setDashboardAiError('')
                }}
                extra={[{ value: '', label: 'General / all clients' }]}
              />
            </label>
            <label>
              Project
              <select
                value={aiProjectId}
                onChange={e => {
                  setAiProjectId(e.target.value)
                  setDashboardAiResult(null)
                  setDashboardAiError('')
                }}
              >
                <option value="">All projects</option>
                {store.projects
                  .filter(project => !isClosedProject(project) || project.id === aiProjectId)
                  .map(project => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <textarea
            value={dashboardAiPrompt}
            onChange={e => setDashboardAiPrompt(e.target.value)}
            rows={3}
            placeholder="Example: Client says search should support @gmail but it does not. Assess what I should do next."
          />
          <div className="dashboard-ai-footer">
            <span>Suggestions only — nothing is saved to tracker records until you approve it.</span>
            <button className="primary" disabled={dashboardAiBusy || !dashboardAiPrompt.trim()}>
              <Sparkles size={16} /> {dashboardAiBusy ? 'Assessing…' : 'Assess with AI'}
            </button>
          </div>
          {dashboardAiError && <div className="dashboard-ai-error">{dashboardAiError}</div>}
          {dashboardAiResult && (
            <div className="dashboard-ai-result">
              <div className="dashboard-ai-result-head">
                <strong>AI assessment</strong>
                <span>{dashboardAiResult.wordCount} words</span>
              </div>
              <textarea
                className="dashboard-ai-result-box"
                readOnly
                rows={5}
                value={
                  dashboardAiResult.wordCount >= 200
                    ? `${dashboardAiResult.message.trim().split(/\s+/).slice(0, 200).join(' ')}${dashboardAiResult.wordCount > 200 ? '…' : ''}`
                    : dashboardAiResult.message
                }
              />
              {dashboardAiResult.wordCount >= 200 && (
                <div className="dashboard-ai-result-footer">
                  <span>Showing the first 200 words here.</span>
                  <button className="secondary" type="button" onClick={openDashboardAiResult}>
                    View in AI BA Assistant <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </div>
          )}
        </form>
      </div>
    ) : null,
    attention: (
      <div className="panel dashboard-panel action-center-panel">
        <div className="panel-heading dashboard-panel-heading">
          <div>
            <h2>{actionCenterScopeLabel}</h2>
            <p>
              Open tasks and subtasks for the selected user view.{' '}
              {resolvedActionCenterScope.kind === 'all' ? 'Unassigned work is included.' : ''}
            </p>
          </div>
          <div className="dashboard-panel-actions">
            <SourceFilterSelect app={app} value={folder} onChange={setFolder} />
            {hasModule('items') && (
              <button className="secondary" onClick={() => setView('items')}>
                View all tasks
              </button>
            )}
          </div>
        </div>
        <DashboardActionTable
          key={`${actionCenterScope}:${folder}`}
          items={shownActionItems}
          accounts={store.accounts}
          clients={store.clients}
          projects={store.projects}
          planner={store.planner}
          trackerLinks={trackerLinks}
          onOpenTracker={openTrackerLink}
        />
      </div>
    ),
    workhub: <WorkHubWidget clients={store.clients} setView={setView} />,
    dochub: <DocHubWidget setView={setView} />,
    rollouts: <RolloutsWidget items={store.items} accounts={store.accounts} setView={setView} />,
  }
  // Count tiles: built-in ones read the work view; a person's own count reads the Tasks records Reports uses.
  const today = businessDateKey()
  const me: UserAccount = useMemo(
    () =>
      store.accounts.find(account => account.id === currentUser.id) ||
      ({ id: currentUser.id, name: currentUser.name || '', role: currentUser.role } as unknown as UserAccount),
    [store.accounts, currentUser.id, currentUser.name, currentUser.role],
  )
  const reportData: ReportData = useMemo(
    () => ({
      clients: store.clients,
      projects: store.projects,
      items: store.items,
      planner: store.planner,
      workEvents: [],
      accounts: store.accounts,
      taskSettings: store.taskSettings,
      today,
      currentUser: me,
      trackers: {},
      dateOf: iso => businessDateKey(iso),
    }),
    [store.clients, store.projects, store.items, store.planner, store.accounts, store.taskSettings, today, me],
  )
  const taskFields = useMemo(() => sourceFields('tasks'), [])
  const taskRecords = useMemo(() => sourceRecords('tasks', reportData), [reportData])
  const tileValue = (tile: CountTile) =>
    tile.builtin
      ? builtinValue(tile.builtin, {
          open: actionCenterWorkItems,
          allItems: store.items,
          taskSettings: store.taskSettings,
          today,
          meId: currentUser.id,
          activitiesToday: {
            meetings: todayActivities.filter(item => item.source === 'Google Calendar').length,
            tracker: todayActivities.filter(item => item.source === 'Local').length,
            followUps: todayFollowUps.length,
          },
          waitingTitle: actionCenterWaitingTitle,
          waitingDev: actionCenterWaitingDev,
        })
      : customValue(tile, taskRecords, taskFields, today, currentUser.id)
  // Drill-down: a tile, or a report widget's bar, slice, point or metric, opens the list behind its number.
  const [drill, setDrill] = useState<Drill | null>(null)
  const openTile = (tile: CountTile, title: string) =>
    setDrill(
      tileDrill(
        tile,
        title,
        {
          open: actionCenterWorkItems,
          allItems: store.items,
          taskSettings: store.taskSettings,
          today,
          meId: currentUser.id,
          waitingTitle: actionCenterWaitingTitle,
          waitingDev: actionCenterWaitingDev,
          activities: todayActivities,
          followUps: todayFollowUps,
        },
        { clients: store.clients, projects: store.projects, accounts: store.accounts, today },
        { records: taskRecords, fields: taskFields },
      ),
    )
  const openDrillTask = (taskId: string) => {
    const task = store.items.find(item => item.id === taskId)
    if (task && canEditActionItem(task)) openTaskEditor(task.id)
    else setView('items')
  }
  /** Tasks, filtered to show the same list (only for lists its filters can show). */
  const openInTasks = (filter: TasksFilter) => {
    app.setQuery('')
    app.setTaskArchiveView('active')
    app.setTaskClientFilter('')
    app.setTaskProjectFilter('')
    app.setTaskStatusFilter('')
    app.setTaskDateFilter(filter.date || 'All')
    app.setWaitingFilter(filter.waitingOn || 'All')
    setView('items')
  }
  // Report widgets: built here, or pinned from a saved report.
  const engine = useReportEngine(app, currentUser, hasModule('trackers'))
  // SQL widgets on the Data explorer's tables. Writing SQL (typed, built or by Jarvis) is for Administrators and people
  // given Data explorer, as in Reports; anyone can see the SQL widgets they have.
  const canWriteSql = currentUser.role === 'Administrator' || hasModule('explorer')
  const canAskJarvis =
    hasModule('ai') && (currentUser.role !== 'Viewer' || Boolean((currentUser as { askAi?: boolean }).askAi))
  const explorer = useActionCenterExplorer(app, engine, { canUseInbox: hasModule('inbox'), wholeAccount: canWriteSql })
  const sqlAccess = { explorer, canWriteSql, canAskJarvis }
  const visible = editing ? draft : layout.layout
  const reports = useSavedReports(visible.some(item => item.id === 'pinned'))
  const removeNow = (key: string) => {
    if (editing) setDraft(current => removeWidget(current, key))
    else void layout.save(removeWidget(layout.layout, key))
  }
  const openReport = (reportId: string) => {
    try {
      window.localStorage.setItem('ba.reports.custom.selected', reportId)
      window.localStorage.setItem('ba.reports.custom.mode', 'reports')
    } catch {
      /* Reports opens on its last report. */
    }
    setView('reports')
  }
  /** A widget's own settings changed on the page (a target, links): saved at once, or into the draft while customizing. */
  const saveSettings = (key: string, settings: Record<string, unknown> | undefined) => {
    if (editing) setDraft(current => setWidgetSettings(current, key, settings))
    else void layout.save(setWidgetSettings(layout.layout, key, settings))
  }
  const renderItem = (item: LayoutItem): ReactNode => {
    if (item.id === 'counts')
      return <CountTiles tiles={tilesOf(item.settings)} readValue={tileValue} onOpen={editing ? undefined : openTile} />
    if (item.id === 'logTime')
      return <LogTimeWidget store={store} canLog={canWrite && store.seeds?.connected === true} />
    if (item.id === 'time')
      return (
        <TimeWidget
          items={store.items}
          meId={currentUser.id}
          today={today}
          weeklyHours={weeklyHoursOf(item.settings)}
          onTarget={hours => saveSettings(keyOf(item), hours === 40 ? undefined : { weeklyHours: hours })}
          setView={setView}
        />
      )
    if (item.id === 'followups')
      return (
        <FollowUpsWidget
          open={actionCenterWorkItems}
          today={today}
          clients={store.clients}
          canDone={canEditActionItem}
          onDone={task =>
            applyTaskUpdate({
              tasks: [
                {
                  taskId: task.id,
                  title: task.title,
                  changes: [{ field: 'followUpDate', label: 'Follow-up date', from: task.followUpDate, to: '' }],
                },
              ],
            })
          }
          onOpenTask={task => (canEditActionItem(task) ? openTaskEditor(task.id) : setView('items'))}
        />
      )
    if (item.id === 'trackerChanges') return <TrackerChangesWidget setView={setView} />
    if (item.id === 'links')
      return (
        <LinksWidget
          links={(item.settings?.links as QuickLink[] | undefined) || []}
          note={String(item.settings?.note || '')}
          onSave={settings => saveSettings(keyOf(item), settings)}
        />
      )
    if (item.id === 'custom' && item.settings?.widget)
      return (
        <CustomWidget
          widget={item.settings.widget as Widget}
          engine={engine}
          explorer={explorer}
          onDrill={editing ? undefined : setDrill}
        />
      )
    if (item.id === 'pinned' && item.settings) {
      const { reportId, widgetId } = item.settings as { reportId: string; widgetId: string }
      return (
        <PinnedWidget
          reportId={reportId}
          widgetId={widgetId}
          reports={reports}
          engine={engine}
          explorer={explorer}
          onOpenReport={() => openReport(reportId)}
          onRemove={() => removeNow(keyOf(item))}
          onDrill={editing ? undefined : setDrill}
        />
      )
    }
    return widgets[item.id]
  }
  const editAction = (item: LayoutItem) =>
    item.id === 'counts'
      ? { label: 'Edit tiles', run: () => setEditingTiles(keyOf(item)) }
      : item.id === 'custom' && (item.settings?.widget as Widget | undefined)?.kind !== 'note'
        ? { label: 'Edit widget', run: () => setBuilding(keyOf(item)) }
        : undefined
  const frameLabel = (item: LayoutItem) =>
    item.id === 'custom'
      ? (item.settings?.widget as Widget | undefined)?.title || widgetLabel(item.id)
      : widgetLabel(item.id)
  const buildingItem = building && building !== 'new' ? draft.find(item => keyOf(item) === building) : undefined
  const tilesItem = editingTiles ? draft.find(item => keyOf(item) === editingTiles) : undefined
  const shown = editing ? draft : layout.layout
  return (
    <section className="page-stack dashboard-stack">
      <div className="ac-toolbar">
        {currentUser.role !== 'Viewer' && canBrowseTeamActionCenter(currentUser.role) && (
          <label className="action-center-scope">
            <Users size={15} />
            <span>Work view</span>
            <select
              aria-label="Action Center work view"
              value={actionCenterScope}
              onChange={event => setActionCenterScope(event.target.value as ActionCenterScopeSelection)}
            >
              <option value="mine">My Action Center</option>
              <option value="all">View all users</option>
              {actionCenterUsers
                .filter(account => account.id !== currentUser.id)
                .map(account => (
                  <option key={account.id} value={`user:${account.id}`}>
                    View {account.name}
                  </option>
                ))}
            </select>
          </label>
        )}
        {!editing && (
          <button type="button" className="secondary" data-tour="action-customize" onClick={startCustomizing}>
            <LayoutGrid size={15} /> Customize
          </button>
        )}
      </div>
      {editing && (
        <CustomizeBar
          draft={draft}
          onChange={setDraft}
          addable={widgetsToAdd(draft, hasModule)}
          role={layout.role}
          hasOwn={Boolean(layout.own)}
          isAdmin={currentUser.role === 'Administrator'}
          roles={roles}
          onBuild={hasModule('reports') ? () => setBuilding('new') : undefined}
          onBuildSql={hasModule('reports') && canWriteSql ? () => setBuilding('new-sql') : undefined}
          onJarvis={hasModule('reports') && canWriteSql && canAskJarvis ? () => setJarvisOpen(true) : undefined}
          onReset={() => {
            void layout.save(null)
            setEditing(false)
          }}
          onSaveForRole={roleId => layout.saveForRole(roleId, draft)}
          onCancel={() => setEditing(false)}
          onSave={() => {
            void layout.save(draft)
            setEditing(false)
          }}
          note={layout.stored ? '' : 'Your layout is saved in this browser until your account’s database is updated.'}
        />
      )}
      {!editing && layout.error && <p className="ac-widget-note">{layout.error}</p>}
      {editing && addNote && <p className="ac-widget-note">{addNote}</p>}
      <div className={`ac-grid${editing ? ' editing' : ''}`}>
        {shown.map((item, index) => {
          const content = renderItem(item)
          if (!content) return null
          const edit = editAction(item)
          return (
            <div key={keyOf(item)} className={`ac-cell ${item.width}`}>
              {editing ? (
                <WidgetFrame
                  id={keyOf(item)}
                  label={frameLabel(item)}
                  onEdit={edit?.run}
                  editLabel={edit?.label}
                  index={index}
                  layout={draft}
                  onChange={setDraft}
                  dragging={dragging}
                  setDragging={setDragging}
                >
                  {content}
                </WidgetFrame>
              ) : (
                content
              )}
            </div>
          )
        })}
        {editing && !draft.length && (
          <p className="ac-widget-note">Nothing on your Action Center. Add widgets above.</p>
        )}
      </div>
      {building && (building.startsWith('new') || buildingItem) && (
        <BuildWidgetDialog
          initial={building === 'new-sql' ? newSqlWidget() : (buildingItem?.settings?.widget as Widget | undefined)}
          adding={building.startsWith('new')}
          engine={engine}
          sql={sqlAccess}
          onClose={() => setBuilding('')}
          onSave={widget => {
            const settings = { widget: { ...widget, x: 0, y: 0 } }
            setDraft(current =>
              building.startsWith('new')
                ? addWidget(current, 'custom', settings)
                : setWidgetSettings(current, building, settings),
            )
            setBuilding('')
          }}
        />
      )}
      {jarvisOpen && (
        <Suspense fallback={null}>
          <JarvisReportDialog
            target="actionCenter"
            explorer={explorer}
            onClose={() => setJarvisOpen(false)}
            onCreate={async (_name, widgets) => {
              const room = LAYOUT_LIMIT - draft.length
              const fitting = widgets.slice(0, Math.max(0, room))
              setDraft(current =>
                fitting.reduce((next, widget) => {
                  // Jarvis's analyst notes become a note widget; tables go full width.
                  const notes = widget.kind === 'note'
                  const title = notes ? 'What this shows' : widget.title
                  const text = notes ? (widget.text || '').replace(/^What this shows\n/, '') : widget.text
                  const added = addWidget(next, 'custom', { widget: { ...widget, title, text, x: 0, y: 0 } })
                  const wide = notes || widget.query?.view === 'table'
                  const item = added[added.length - 1]
                  return wide && item && added !== next ? setWidgetWidth(added, keyOf(item), 'full') : added
                }, current),
              )
              const count = fitting.length
              setAddNote(
                count < widgets.length
                  ? `Only ${count} of Jarvis’s ${widgets.length} widgets fit: the most is ${LAYOUT_LIMIT}.`
                  : `Added ${count} widget${count === 1 ? '' : 's'} from Jarvis. Save the layout to keep them.`,
              )
              return true
            }}
          />
        </Suspense>
      )}
      {drill && (
        <DrillPanel
          drill={drill}
          onClose={() => setDrill(null)}
          onOpenTask={openDrillTask}
          onOpenInTasks={drill.tasks ? () => openInTasks(drill.tasks as TasksFilter) : undefined}
        />
      )}
      {tilesItem && (
        <CountTilesDialog
          tiles={tilesOf(tilesItem.settings)}
          fields={taskFields}
          valuesFor={key => {
            const field = taskFields.find(entry => entry.key === key)
            return field ? fieldValues(taskRecords, field) : []
          }}
          onClose={() => setEditingTiles('')}
          onSave={tiles => {
            setDraft(current => setWidgetSettings(current, editingTiles, { tiles }))
            setEditingTiles('')
          }}
        />
      )}
    </section>
  )
}
