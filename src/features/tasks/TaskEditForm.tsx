// Task forms: the edit form for an existing task or subtask.
import { DocHubHistory } from '../documents/DocHubPanel'
import RtmTaskLinks from '../requirements/RtmTaskLinks'
import TaskEffort from './TaskEffort'
import { PriorityOptions } from '../../shared/ui/Chips'
import { type Store, isTaskClosed } from '../../app/store'
import { businessDateKey } from '../../shared/businessDate'
import { effortSummary, formatHours, normalizeEstimate, seedsTimeRule } from './effort'
import { isBeforeSeedsWork } from '../../shared/seeds'
import type { RtmLink } from '../requirements/rtm'
import ClientSelect, { SearchSelect } from '../../shared/ui/SearchSelect'
import { type TaskCommentMutationResult } from './taskComments'
import { type TaskEvidenceMutationResult } from './taskEvidence'
import type { TimeEntryMutationResult } from './timeEntries'
import type { ItemType, Priority, WaitingOn, WorkItem } from '../../shared/types'
import { findWaitingOn, isWaitingOnDone, waitingOnOptions } from './waitingOn'
import { formSnapshot } from './taskDock'
import { LockKeyhole, Trash2 } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { BlockedByField } from './BlockedByField'
import { blockedBy, blockerIds, cleanBlockers } from './dependencies'
import { CustomFieldInputs } from './CustomFieldInputs'
import { cleanCustomValues, cleanFieldValue, type TaskFieldValue } from './customFields'
import { cleanRecurrence, type Recurrence, recurrenceText } from './recurrence'
import { RepeatField } from './RepeatField'
import { SubtaskEvidencePanel, TaskDriveFiles, WorkCommentTrail } from './TaskFormPanels'
import { Fold, projectChoices, SeedsTaskField, SeedsProductField, WorkScheduleFields } from './TaskFormFields'

export function TaskEditForm({
  autoRefreshDocuments = true,
  canLinkRtm,
  store,
  item,
  onSubmit,
  onDelete,
  onEvidenceMutation,
  onCommentMutation,
  onTimeEntryMutation,
  currentUser,
  today,
  onMoveToSeeds,
  dirtyCheck,
}: {
  autoRefreshDocuments?: boolean
  canLinkRtm: boolean
  store: Store
  item: WorkItem
  onSubmit: (item: WorkItem) => Promise<void>
  onDelete: (id: string) => void
  onEvidenceMutation: (result: TaskEvidenceMutationResult) => void
  onCommentMutation: (result: TaskCommentMutationResult) => void
  onTimeEntryMutation: (result: TimeEntryMutationResult) => void
  currentUser: { id: string; role?: string }
  today: string
  /** Administrators, once Seeds is on: moves this Before Seeds task (with its subtasks) to a Seeds project. */
  onMoveToSeeds?: () => void
  /** Filled in with a check of whether the form was changed since it opened (before minimizing it). */
  dirtyCheck?: { current: () => boolean }
}) {
  const [rtmLinks, setRtmLinks] = useState<RtmLink[]>(item.rtmLinks || [])
  const [editProjectId, setEditProjectId] = useState(item.projectId || '')
  // A task with no client, under a project with no client of its own, can be given one (once): a project that works
  // for several clients needs each task to say whose work it is.
  const [fillClientId, setFillClientId] = useState('')
  const [type, setType] = useState<ItemType>(item.type)
  const [status, setStatus] = useState(item.status)
  // Tasks that block this one (dependencies.ts).
  const [blockers, setBlockers] = useState<string[]>(() => blockerIds(item))
  // Repeat (top-level tasks only) and the account's custom fields.
  const [repeat, setRepeat] = useState<Recurrence | undefined>(() => cleanRecurrence(item.recurrence))
  const [customValues, setCustomValues] = useState<Record<string, TaskFieldValue | string>>(() => ({ ...item.custom }))
  const customFields = store.taskSettings.customFields || []
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  // What the form held when it opened (or was last saved), to tell unsaved changes apart before minimizing.
  const formRef = useRef<HTMLFormElement>(null)
  const opened = useRef('')
  const snapshot = () =>
    formSnapshot(formRef.current, [rtmLinks, editProjectId, type, status, blockers, repeat || null, customValues])
  useEffect(() => {
    opened.current = formSnapshot(formRef.current, [
      item.rtmLinks || [],
      item.projectId || '',
      item.type,
      item.status,
      blockerIds(item),
      cleanRecurrence(item.recurrence) || null,
      { ...item.custom },
    ])
  }, [item])
  if (dirtyCheck) dirtyCheck.current = () => Boolean(opened.current) && snapshot() !== opened.current
  const parent = item.parentTaskId ? store.items.find(candidate => candidate.id === item.parentTaskId) : undefined
  const chosenProject = store.projects.find(project => project.id === editProjectId)
  const canFillClient = !parent && !item.clientId && !chosenProject?.clientId
  const inheritAssignmentValue = '__inherit_parent_assignment__'
  const inheritsParentAssignment = Boolean(
    parent &&
      (typeof item.assignmentInherited === 'boolean'
        ? item.assignmentInherited
        : String(item.assignedToUserId || '') === String(parent.assignedToUserId || '')),
  )
  const assignableUsers = store.accounts.filter(
    account => account.status === 'Active' && (account.role === 'Administrator' || account.role === 'Contributor'),
  )
  const workloadFor = (userId: string) => {
    const active = store.items.filter(
      candidate =>
        candidate.assignedToUserId === userId &&
        !isTaskClosed(candidate.status, store.taskSettings) &&
        !isWaitingOnDone(candidate.waitingOn, store.taskSettings),
    )
    return `${active.length} active · ${active.filter(candidate => Boolean(candidate.dueDate && candidate.dueDate < businessDateKey())).length} overdue`
  }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving) return
    const form = new FormData(event.currentTarget)
    const startDate = String(form.get('startDate') || '')
    const dueDate = String(form.get('dueDate') || '')
    const assignmentSelection = String(form.get('assignedToUserId') || '')
    const assignedToUserId =
      parent && assignmentSelection === inheritAssignmentValue
        ? parent.assignedToUserId
        : assignmentSelection || undefined
    if (startDate && dueDate && dueDate < startDate) {
      window.alert('Due Date cannot be earlier than Start Date.')
      return
    }
    const estimate = normalizeEstimate(form.get('estimateHours'))
    if (!estimate.ok) {
      setSaveError(estimate.error)
      return
    }
    const changes: WorkItem = {
      ...item,
      estimateHours: estimate.value,
      rtmLinks,
      qaResult: String(form.get('qaResult') || 'Not Run') as WorkItem['qaResult'],
      title: item.title,
      clientId: item.clientId || (canFillClient && fillClientId) || undefined,
      projectId: parent ? item.projectId : editProjectId || undefined,
      type,
      status,
      priority: form.get('priority') as Priority,
      waitingOn: form.get('waitingOn') as WaitingOn,
      assignedToUserId,
      assignmentInherited: parent ? assignmentSelection === inheritAssignmentValue : undefined,
      owner: assignedToUserId ? assignableUsers.find(account => account.id === assignedToUserId)?.name || '' : '',
      startDate,
      dueDate,
      followUpDate: String(form.get('followUpDate') || ''),
      source: form.get('source') as WorkItem['source'],
      description: String(form.get('description') || ''),
      seedsTaskId: String(form.get('seedsTaskId') || '') || undefined,
      productId: parent ? item.productId : String(form.get('productId') || '') || undefined,
      blockedBy: (() => {
        const kept = cleanBlockers(item.id, blockers, store.items)
        return kept.length ? kept : undefined
      })(),
      recurrence: parent ? undefined : repeat,
      custom: cleanCustomValues(customFields, customValues, item.custom),
    }
    setSaveError('')
    setSaving(true)
    try {
      await onSubmit(changes)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Your changes could not be saved. Please try again.')
    } finally {
      setSaving(false)
    }
  }
  const clientLabel = item.clientId
    ? store.clients.find(client => client.id === item.clientId)?.name || 'Unknown client'
    : 'General / no client'
  const projectLabel = item.projectId
    ? store.projects.find(project => project.id === item.projectId)?.name || 'Unknown project'
    : 'No project'
  // One line under each folded section's title, so the essentials show without opening it.
  const short = (date?: string) =>
    date ? new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—'
  const scheduleMeta = `Due ${short(item.dueDate)} · Follow-up ${short(item.followUpDate)}`
  const openBlockers = blockers.filter(id => {
    const blocker = store.items.find(candidate => candidate.id === id)
    return blocker && !isTaskClosed(blocker.status, store.taskSettings)
  }).length
  const blockingCount = blockedBy(item.id, store.items).length
  const dependencyMeta =
    [
      blockers.length ? `Blocked by ${blockers.length}${openBlockers ? ` (${openBlockers} open)` : ''}` : '',
      blockingCount ? `Blocks ${blockingCount}` : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'None'
  const effortMeta = `${formatHours(effortSummary(item, store.items).logged)} logged`
  const docCount = item.docHubDocuments?.length || 0
  const docMeta = docCount ? `${docCount} document${docCount === 1 ? '' : 's'}` : 'None yet'
  const assignee = store.accounts.find(account => account.id === item.assignedToUserId)?.name || 'Unassigned'
  const detailsMeta = `${status} · ${item.priority || 'No priority'} · ${assignee}`
  const moreMeta = `QA ${item.qaResult || 'Not Run'}${item.estimateHours ? ` · Est. ${formatHours(item.estimateHours)}` : ''}`
  const descriptionMeta = item.description?.trim() ? item.description.trim().slice(0, 60) : 'Empty'
  return (
    <form ref={formRef} className="form-grid task-edit-folds" onSubmit={event => void submit(event)}>
      <label className="span-2">
        {parent ? 'Subtask title' : 'Task title'}
        <input value={item.title} readOnly disabled />
      </label>
      <Fold id="schedule" title={`${parent ? 'Subtask' : 'Task'} schedule`} meta={scheduleMeta} defaultOpen>
        <WorkScheduleFields
          itemKind={parent ? 'Subtask' : 'Task'}
          startDate={item.startDate || ''}
          dueDate={item.dueDate || ''}
          followUpDate={item.followUpDate || ''}
        />
      </Fold>
      <Fold
        id="dependencies"
        title="Dependencies"
        meta={dependencyMeta}
        defaultOpen={blockers.length > 0 || blockingCount > 0}
      >
        <BlockedByField
          task={item}
          items={store.items}
          clients={store.clients}
          projects={store.projects}
          taskSettings={store.taskSettings}
          value={blockers}
          onChange={setBlockers}
        />
      </Fold>
      {!parent && (
        <Fold
          id="repeat"
          title="Repeat"
          meta={repeat ? recurrenceText(repeat) : 'Doesn’t repeat'}
          defaultOpen={Boolean(repeat)}
        >
          <RepeatField
            value={repeat}
            onChange={setRepeat}
            dates={{ dueDate: item.dueDate, startDate: item.startDate, followUpDate: item.followUpDate }}
            today={businessDateKey()}
          />
          {item.recurrenceNextId && (
            <p className="muted span-2">
              The next one was already made when this task was closed
              {store.items.find(candidate => candidate.id === item.recurrenceNextId)
                ? `: “${store.items.find(candidate => candidate.id === item.recurrenceNextId)?.title}”`
                : ''}
              . Closing it again won’t make another.
            </p>
          )}
        </Fold>
      )}
      {customFields.length > 0 && (
        <Fold
          id="custom-fields"
          title="Custom fields"
          meta={`${customFields.filter(field => cleanFieldValue(field, customValues[field.id]) !== undefined).length} of ${customFields.length} filled`}
          defaultOpen
        >
          <CustomFieldInputs
            fields={customFields}
            values={customValues}
            onChange={(id, value) => setCustomValues(current => ({ ...current, [id]: value }))}
          />
        </Fold>
      )}
      <Fold id="effort" title="Effort" meta={effortMeta} defaultOpen>
        <TaskEffort
          item={item}
          allItems={store.items}
          currentUser={currentUser}
          canLog={currentUser.role !== 'Viewer'}
          today={today}
          onMutation={onTimeEntryMutation}
          seedsRule={target => seedsTimeRule(store, target)}
        />
      </Fold>
      <Fold id="dochub" title="DocHub documents" meta={docMeta} defaultOpen={docCount > 0}>
        <DocHubHistory
          active={autoRefreshDocuments}
          taskId={item.id}
          canCreate
          onComplete={() => {
            const closed = store.taskSettings.statuses.find(s => s.closed)
            if (closed) setStatus(closed.label)
          }}
        />
      </Fold>
      <Fold id="details" title="Details" meta={detailsMeta}>
        <div className="readonly-notice span-2">
          <LockKeyhole size={18} />
          <div>
            <strong>{parent ? `Subtask of: ${parent.title}` : 'Task identity is locked'}</strong>
            <span>
              {parent
                ? 'Subtask name, client, and parent project stay fixed. You can update its execution fields below.'
                : canFillClient
                  ? 'Task name cannot be changed. It has no client yet: choose whose work it is, once.'
                  : 'Task name and client cannot be changed after creation.'}
            </span>
          </div>
        </div>
        {canFillClient ? (
          <label>
            Client
            <ClientSelect
              clients={store.clients}
              value={fillClientId}
              onChange={setFillClientId}
              extra={[{ value: '', label: 'General / no client' }]}
              aria-label="Client"
            />
          </label>
        ) : (
          <label>
            Client
            <input value={clientLabel} readOnly disabled />
          </label>
        )}
        {parent ? (
          <label>
            Project
            <input value={projectLabel} readOnly disabled />
          </label>
        ) : (
          <label>
            Project
            <SearchSelect
              name="projectId"
              choices={projectChoices(store, 'No project', item.projectId)}
              value={editProjectId}
              onChange={setEditProjectId}
              placeholder="Type a project, contract number or client"
              empty="No open project matches"
              unknown="Unknown project"
              aria-label="Project"
            />
            {onMoveToSeeds && !item.archived && isBeforeSeedsWork(item, store.projects, store.clients) && (
              <button type="button" className="secondary compact task-move-seeds" onClick={onMoveToSeeds}>
                Move to Seeds…
              </button>
            )}
          </label>
        )}
        <label>
          Type
          <select value={type} onChange={event => setType(event.target.value as ItemType)}>
            <option>Task</option>
            <option>Inquiry</option>
            <option>Requirement</option>
            <option>Issue</option>
            <option>Decision</option>
            <option>Follow-up</option>
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={event => setStatus(event.target.value)}>
            {store.taskSettings.statuses.map(taskStatus => (
              <option key={taskStatus.id} value={taskStatus.label}>
                {taskStatus.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Priority
          <select name="priority" defaultValue={item.priority}>
            <PriorityOptions />
          </select>
        </label>
        <label>
          Waiting on
          <select name="waitingOn" defaultValue={item.waitingOn}>
            {waitingOnOptions(store.taskSettings).map(option => (
              <option key={option.id}>{option.label}</option>
            ))}
            {item.waitingOn && !findWaitingOn(item.waitingOn, store.taskSettings) && <option>{item.waitingOn}</option>}
          </select>
        </label>
        <SeedsTaskField
          store={store}
          projectId={parent ? item.projectId : editProjectId}
          value={item.seedsTaskId}
          inherited={parent?.seedsTaskId}
        />
        {!parent && (
          <SeedsProductField
            store={store}
            projectId={editProjectId}
            value={item.productId}
            seedsTaskId={item.seedsTaskId}
          />
        )}
        <label>
          Assigned to
          <select
            name="assignedToUserId"
            defaultValue={parent && inheritsParentAssignment ? inheritAssignmentValue : item.assignedToUserId || ''}
          >
            {parent && (
              <option value={inheritAssignmentValue}>
                Same as main task ·{' '}
                {assignableUsers.find(account => account.id === parent.assignedToUserId)?.name || 'Unassigned'}
              </option>
            )}
            <option value="">Unassigned</option>
            {assignableUsers.map(account => (
              <option key={account.id} value={account.id}>
                {account.name} · {workloadFor(account.id)}
              </option>
            ))}
          </select>
          {parent && (
            <small>
              {inheritsParentAssignment
                ? 'This subtask follows main-task assignment changes.'
                : 'This subtask has its own assignee override.'}
            </small>
          )}
        </label>
      </Fold>
      {canLinkRtm && (
        <Fold
          id="rtm"
          title="Requirements & Traceability"
          meta={rtmLinks.length ? `${rtmLinks.length} linked` : 'None linked'}
        >
          <RtmTaskLinks
            store={store}
            clientId={item.clientId || parent?.clientId}
            projectId={editProjectId || parent?.projectId}
            value={rtmLinks}
            onChange={setRtmLinks}
          />
        </Fold>
      )}
      <Fold id="more" title="QA, estimate & source" meta={moreMeta}>
        <label>
          QA result
          <select name="qaResult" defaultValue={item.qaResult || 'Not Run'}>
            <option>Not Run</option>
            <option>Passed</option>
            <option>Failed</option>
            <option>Blocked</option>
          </select>
          <small>Completed work without an explicit pass shows Done, not Passed.</small>
        </label>
        <label>
          Estimate (hours)
          <input
            name="estimateHours"
            type="number"
            inputMode="decimal"
            min="0"
            max="1000"
            step="0.25"
            defaultValue={item.estimateHours ?? ''}
            placeholder="Optional"
          />
          <small>
            {parent
              ? 'Rolls up to the main task when it has no estimate.'
              : 'Leave blank to use the sum of subtask estimates.'}
          </small>
        </label>
        <label>
          Source
          <select name="source" defaultValue={item.source}>
            <option>Email</option>
            <option>Meeting</option>
            <option>Chat</option>
            <option>Discord</option>
            <option>Internal</option>
            <option>Other</option>
          </select>
        </label>
      </Fold>
      <Fold id="description" title="Description" meta={descriptionMeta}>
        <label className="span-2">
          Description / comments
          <textarea name="description" rows={4} defaultValue={item.description} />
        </label>
      </Fold>
      <Fold id="comments" title="Comments" meta={`${item.comments?.length || 0}`}>
        <WorkCommentTrail item={item} onMutation={onCommentMutation} />
      </Fold>
      <Fold id="evidence" title="Evidence" meta={`${item.evidence?.length || 0}`}>
        <SubtaskEvidencePanel item={item} onMutation={onEvidenceMutation} />
      </Fold>
      {Boolean(item.driveFiles?.length) && (
        <Fold id="drive" title="Drive files" meta={`${item.driveFiles?.length || 0}`}>
          <TaskDriveFiles item={item} />
        </Fold>
      )}
      {saveError && (
        <p className="record-editor-error span-2" role="alert">
          {saveError}
        </p>
      )}
      <div className="form-actions span-2 task-edit-actions">
        <button type="button" className="secondary danger-button" disabled={saving} onClick={() => onDelete(item.id)}>
          <Trash2 size={16} /> Delete {parent ? 'subtask' : 'task'}
        </button>
        <button className="primary" disabled={saving}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}
