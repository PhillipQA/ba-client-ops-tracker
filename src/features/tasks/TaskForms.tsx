import RtmTaskLinks from '../requirements/RtmTaskLinks'
import { PriorityOptions } from '../../shared/ui/Chips'
import { type Store, defaultOpenTaskStatus, isTaskClosed } from '../../app/store'
import { businessDateKey } from '../../shared/businessDate'
import { normalizeEstimate } from './effort'
import { isArchived } from './lifecycle'
import type { RtmLink } from '../requirements/rtm'
import ClientSelect, { SearchSelect } from '../../shared/ui/SearchSelect'
import type { ItemType, Priority, WaitingOn, WorkItem } from '../../shared/types'
import { defaultWaitingOn, isWaitingOnDone, waitingOnOptions } from './waitingOn'
import { CircleDot } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { CustomFieldInputs } from './CustomFieldInputs'
import { cleanCustomValues, type TaskFieldValue } from './customFields'
import { type Recurrence } from './recurrence'
import { RepeatField } from './RepeatField'
import { SubtaskEvidencePanel, TaskDriveFiles, WorkCommentTrail } from './TaskFormPanels'
import { projectChoices, SeedsTaskField, SeedsProductField, WorkScheduleFields } from './TaskFormFields'

export function TaskForm({
  canLinkRtm,
  store,
  preset,
  onSubmit,
}: {
  canLinkRtm: boolean
  store: Store
  preset: { clientId?: string; projectId?: string; type?: ItemType; parentTaskId?: string } | null
  onSubmit: (item: WorkItem) => void
}) {
  const parent = preset?.parentTaskId ? store.items.find(item => item.id === preset.parentTaskId) : undefined
  const [clientId, setClientId] = useState(parent?.clientId || preset?.clientId || '')
  const [projectId, setProjectId] = useState(parent?.projectId || preset?.projectId || '')
  const clientLocked = Boolean(parent || preset?.clientId)
  const [rtmLinks, setRtmLinks] = useState<RtmLink[]>([])
  const [type, setType] = useState<ItemType>(preset?.type || 'Task')
  const [status, setStatus] = useState(defaultOpenTaskStatus(store.taskSettings))
  // Repeat (top-level tasks only) and the account's custom fields.
  const [repeat, setRepeat] = useState<Recurrence | undefined>(undefined)
  const [customValues, setCustomValues] = useState<Record<string, TaskFieldValue | string>>({})
  const customFields = store.taskSettings.customFields || []
  const assignableUsers = store.accounts.filter(
    account => account.status === 'Active' && (account.role === 'Administrator' || account.role === 'Contributor'),
  )
  const workloadFor = (userId: string) => {
    const active = store.items.filter(
      item =>
        item.assignedToUserId === userId &&
        !isTaskClosed(item.status, store.taskSettings) &&
        !isWaitingOnDone(item.waitingOn, store.taskSettings),
    )
    return `${active.length} active · ${active.filter(item => Boolean(item.dueDate && item.dueDate < businessDateKey())).length} overdue`
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const startDate = String(form.get('startDate') || '')
    const dueDate = String(form.get('dueDate') || '')
    const assignedToUserId = parent?.assignedToUserId || String(form.get('assignedToUserId') || '') || undefined
    if (startDate && dueDate && dueDate < startDate) {
      window.alert('Due Date cannot be earlier than Start Date.')
      return
    }
    const estimate = normalizeEstimate(form.get('estimateHours'))
    if (!estimate.ok) {
      window.alert(estimate.error)
      return
    }
    onSubmit({
      estimateHours: estimate.value,
      id: crypto.randomUUID(),
      clientId: parent?.clientId || clientId || undefined,
      projectId: parent?.projectId || projectId || undefined,
      rtmLinks,
      qaResult: String(form.get('qaResult') || 'Not Run') as WorkItem['qaResult'],
      parentTaskId: parent?.id,
      seedsTaskId: String(form.get('seedsTaskId') || '') || undefined,
      productId: parent ? undefined : String(form.get('productId') || '') || undefined,
      subtaskOrder: parent
        ? Math.max(
            -1,
            ...store.items.filter(item => item.parentTaskId === parent.id).map(item => item.subtaskOrder ?? -1),
          ) + 1
        : undefined,
      title: String(form.get('title') || '').trim(),
      type,
      priority: form.get('priority') as Priority,
      status,
      waitingOn: form.get('waitingOn') as WaitingOn,
      assignedToUserId,
      assignmentInherited: parent ? true : undefined,
      owner: assignedToUserId
        ? assignableUsers.find(account => account.id === assignedToUserId)?.name || parent?.owner || ''
        : '',
      dateRaised: businessDateKey(),
      startDate,
      dueDate,
      followUpDate: String(form.get('followUpDate') || ''),
      description: String(form.get('description') || ''),
      resolution: '',
      source: form.get('source') as WorkItem['source'],
      recurrence: parent ? undefined : repeat,
      custom: cleanCustomValues(customFields, customValues),
    })
  }
  const lockedClientId = parent?.clientId || preset?.clientId || ''
  const clientLabel = lockedClientId
    ? store.clients.find(client => client.id === lockedClientId)?.name || 'Unknown client'
    : 'Select client'
  const projectLabel = parent?.projectId
    ? store.projects.find(project => project.id === parent.projectId)?.name || 'Unknown project'
    : 'No project'
  return (
    <form className="form-grid" onSubmit={submit}>
      {parent && (
        <div className="readonly-notice span-2">
          <CircleDot size={18} />
          <div>
            <strong>Subtask of: {parent.title}</strong>
            <span>Client and project are inherited from the parent task so the hierarchy stays consistent.</span>
          </div>
        </div>
      )}
      {!parent && preset?.clientId && (
        <div className="readonly-notice span-2">
          <CircleDot size={18} />
          <div>
            <strong>Client context: {clientLabel}</strong>
            <span>
              This task is being created from the client record, so the client stays fixed. You can assign any global
              project to it.
            </span>
          </div>
        </div>
      )}
      <label className="span-2">
        {parent ? 'Subtask title' : 'Task title'}
        <input
          name="title"
          required
          placeholder={
            parent ? 'Enter the work needed under this task...' : 'Rollout, sign-off, client follow-up, QA review...'
          }
        />
      </label>
      {parent ? (
        <>
          <label>
            Client
            <input value={clientLabel} readOnly disabled />
          </label>
          <label>
            Project
            <input value={projectLabel} readOnly disabled />
          </label>
        </>
      ) : (
        <>
          <label>
            Client
            {clientLocked ? (
              <input value={clientLabel} readOnly disabled />
            ) : (
              <ClientSelect
                clients={store.clients.filter(client => !isArchived(client))}
                value={clientId}
                onChange={value => setClientId(value)}
                extra={[{ value: '', label: type === 'Inquiry' ? 'Unassigned / select client' : 'Select client' }]}
                required={type !== 'Inquiry'}
              />
            )}
          </label>
          <label>
            Project
            <SearchSelect
              choices={projectChoices(store, clientId ? 'No project' : 'Select a client first')}
              value={projectId}
              disabled={!clientId}
              onChange={setProjectId}
              placeholder="Type a project, contract number or client"
              empty="No open project matches"
              unknown="Unknown project"
              aria-label="Project"
            />
          </label>
        </>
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
        <select name="priority" defaultValue="Medium">
          <PriorityOptions />
        </select>
      </label>
      <label>
        Waiting on
        <select name="waitingOn" defaultValue={defaultWaitingOn(store.taskSettings)}>
          {waitingOnOptions(store.taskSettings).map(option => (
            <option key={option.id}>{option.label}</option>
          ))}
        </select>
      </label>
      <SeedsTaskField store={store} projectId={parent?.projectId || projectId} inherited={parent?.seedsTaskId} />
      {!parent && <SeedsProductField store={store} projectId={projectId} />}
      {parent ? (
        <label>
          Assigned to
          <input
            value={assignableUsers.find(account => account.id === parent.assignedToUserId)?.name || 'Unassigned'}
            readOnly
            disabled
          />
          <small>Inherited from the main task. You can override it after creating the subtask.</small>
        </label>
      ) : (
        <label>
          Assigned to
          <select name="assignedToUserId" defaultValue="">
            <option value="">Unassigned</option>
            {assignableUsers.map(account => (
              <option key={account.id} value={account.id}>
                {account.name} · {workloadFor(account.id)}
              </option>
            ))}
          </select>
        </label>
      )}
      {canLinkRtm && (
        <RtmTaskLinks store={store} clientId={clientId} projectId={projectId} value={rtmLinks} onChange={setRtmLinks} />
      )}
      <label>
        QA result
        <select name="qaResult" defaultValue="Not Run">
          <option>Not Run</option>
          <option>Passed</option>
          <option>Failed</option>
          <option>Blocked</option>
        </select>
        <small>Used by linked Testing stages. Passed requires completed work.</small>
      </label>
      <WorkScheduleFields itemKind={parent ? 'Subtask' : 'Task'} />
      {!parent && <RepeatField value={repeat} onChange={setRepeat} dates={{}} today={businessDateKey()} />}
      {customFields.length > 0 && (
        <CustomFieldInputs
          fields={customFields}
          values={customValues}
          onChange={(id, value) => setCustomValues(current => ({ ...current, [id]: value }))}
        />
      )}
      <label>
        Estimate (hours)
        <input
          name="estimateHours"
          type="number"
          inputMode="decimal"
          min="0"
          max="1000"
          step="0.25"
          placeholder="Optional"
        />
      </label>
      <label>
        Source
        <select name="source" defaultValue={type === 'Inquiry' ? 'Chat' : 'Internal'}>
          <option>Email</option>
          <option>Meeting</option>
          <option>Chat</option>
          <option>Discord</option>
          <option>Internal</option>
          <option>Other</option>
        </select>
      </label>
      <label className="span-2">
        Description / comments
        <textarea
          name="description"
          rows={4}
          placeholder="Context, comments, acceptance details, dependencies, or what needs to be done..."
        />
      </label>
      <div className="form-actions span-2">
        <button className="primary">
          {parent ? 'Create subtask' : type === 'Inquiry' ? 'Capture inquiry' : 'Create task'}
        </button>
      </div>
    </form>
  )
}
export { SubtaskEvidencePanel, TaskDriveFiles, WorkCommentTrail, evidenceDate, evidenceSize } from './TaskFormPanels'
export { WorkScheduleFields } from './TaskFormFields'
export { TaskEditForm } from './TaskEditForm'
