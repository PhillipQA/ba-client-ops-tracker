// Creating tasks and making the safe changes to them on the server, for callers that are not the task screens (the MCP
// server, for one). The screens keep saving through the workspace save; these follow the same rules:
//
//   POST /api/tasks           a new task (client required, project optional), or a subtask under an open task
//   POST /api/tasks/updates   due date, follow-up date, priority, an open status, or waiting on, for tasks the person
//                             may change (an Administrator, or the assignee), exactly as Jarvis's approved updates do.
//                             Closing, reopening, reassigning and deleting stay on the task itself.

import type express from 'express'
import type { Express } from 'express'
import { randomUUID } from 'node:crypto'
import {
  applyTaskUpdates,
  draftTaskUpdates,
  taskUpdateMessage,
  TASK_UPDATE_LIMIT,
} from '../../src/features/ai/taskUpdate'
import { isClosedProject, isWorkDone } from '../../src/features/tasks/lifecycle'
import { withStartedSubtaskDates } from '../../src/features/tasks/subtaskStart'
import { defaultWaitingOn } from '../../src/features/tasks/waitingOn'
import {
  findSubtaskDuplicate,
  nextSubtaskOrder,
  subtaskParentProblem,
} from '../../src/features/work-hub/communicationTasks'
import { moduleAllowed, requireAuth, requireTenantWorkspace, type SessionUser } from '../core/auth'
import { followUpTimeZone } from '../core/config'
import { openTaskStatus } from '../core/constants'
import { ensureTenantFollowUpsCurrent, tenantIdForUser } from '../core/tenant-state'
import { mayEditTask } from '../ai/assistant-actions'
import { dateKeyInTimeZone } from '../services/follow-up-rollover'
import { canCreateWork, visibleTask } from '../services/visibility'

export const TASK_WRITE_LIMITS = { title: 200, description: 5000 } as const
const PRIORITIES = ['Low', 'Medium', 'High', 'Urgent']
const isDate = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

class TaskWriteError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

type Deps = {
  /** Saves work the server changed for a person, with its work history and notifications (index.ts). */
  commitWork: (tenantId: string, next: any, user: SessionUser, reason: string, current: any) => Promise<any>
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max + 1) : '')
const sameTitle = (value: unknown) =>
  String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()

/** A task (not a subtask) of the same name for the same client and project, or for the client with no project. */
export function sameNamedTask(items: any[], draft: { title: string; clientId: string; projectId: string }) {
  const title = sameTitle(draft.title)
  return items.find(
    item =>
      !item?.parentTaskId &&
      (item?.type ?? 'Task') === 'Task' &&
      String(item?.clientId || '') === draft.clientId &&
      String(item?.projectId || '') === draft.projectId &&
      sameTitle(item?.title) === title,
  )
}

/** Builds a new task or subtask from a request, or says why it cannot be made. */
export function newTaskFrom(body: any, state: any, user: SessionUser, today: string) {
  const items: any[] = Array.isArray(state?.items) ? state.items : []
  const settings = state?.taskSettings || { statuses: [] }
  const parentTaskId = text(body?.parentTaskId, 100)
  const parent = parentTaskId ? items.find(item => String(item?.id) === parentTaskId) : undefined
  if (parentTaskId) {
    if (!parent || !visibleTask(state, user, parentTaskId, 'read'))
      throw new TaskWriteError('Parent task not found.', 404)
    const problem = subtaskParentProblem(parent, status => isWorkDone({ status } as any, settings))
    if (problem) throw new TaskWriteError(problem)
  }
  const clientId = parent ? String(parent.clientId || '') : text(body?.clientId, 100)
  const projectId = parent ? String(parent.projectId || '') : text(body?.projectId, 100)
  // A client is needed; a project is optional, as on the task screens.
  if (!clientId || !(state?.clients || []).some((x: any) => x?.id === clientId && !x.archived))
    throw new TaskWriteError(
      parent
        ? `“${parent.title}” has no active client, so a subtask cannot be added to it.`
        : 'Choose an active client.',
    )
  if (projectId) {
    const project = (state?.projects || []).find((x: any) => x?.id === projectId && !x.archived)
    if (!project) throw new TaskWriteError('Choose an active project.')
    if (project.clientId && String(project.clientId) !== clientId)
      throw new TaskWriteError('That project belongs to a different client.')
    if (isClosedProject(project))
      throw new TaskWriteError(`“${project.name}” is completed, so new work cannot go in it.`)
  }
  if (!canCreateWork(state, user, { clientId, projectId, parentTaskId }))
    throw new TaskWriteError('You don’t have access to that client or project.', 403)

  const title = text(body?.title, TASK_WRITE_LIMITS.title)
  if (!title) throw new TaskWriteError(parent ? 'Enter a subtask title.' : 'Enter a task title.')
  if (title.length > TASK_WRITE_LIMITS.title) throw new TaskWriteError('Titles must be 200 characters or fewer.')
  const description = text(body?.description, TASK_WRITE_LIMITS.description)
  if (description.length > TASK_WRITE_LIMITS.description)
    throw new TaskWriteError('Descriptions must be 5,000 characters or fewer.')

  const assigneeId = text(body?.assignedToUserId, 100) || String(parent?.assignedToUserId || '') || user.id
  const account = (state?.accounts || []).find(
    (x: any) => x?.id === assigneeId && x.status !== 'Disabled' && ['Administrator', 'Contributor'].includes(x.role),
  )
  if (!account) throw new TaskWriteError('Choose an active team member to assign it to.')

  const priority = body?.priority === undefined ? 'Medium' : PRIORITIES.find(p => p === body.priority)
  if (!priority) throw new TaskWriteError(`Priority must be one of ${PRIORITIES.join(', ')}.`)
  for (const field of ['dueDate', 'followUpDate'])
    if (body?.[field] !== undefined && body[field] !== '' && !isDate(body[field]))
      throw new TaskWriteError(`${field === 'dueDate' ? 'Due date' : 'Follow-up date'} must be a date (YYYY-MM-DD).`)

  const duplicate = parent
    ? findSubtaskDuplicate(items, parent.id, title)
    : sameNamedTask(items, { title, clientId, projectId })
  if (duplicate)
    throw new TaskWriteError(
      parent
        ? `“${parent.title}” already has a subtask named “${duplicate.title}”.`
        : `A task named “${duplicate.title}” already exists for this client and project.`,
      409,
      { code: 'DUPLICATE_TASK', taskId: duplicate.id },
    )

  return {
    id: randomUUID(),
    clientId,
    projectId,
    ...(parent
      ? {
          parentTaskId: parent.id,
          subtaskOrder: nextSubtaskOrder(items, parent.id),
          assignmentInherited: assigneeId === String(parent.assignedToUserId || ''),
        }
      : {}),
    title,
    type: 'Task',
    priority,
    status: openTaskStatus(state),
    waitingOn: defaultWaitingOn(state?.taskSettings),
    owner: account.name || account.username,
    assignedToUserId: assigneeId,
    dateRaised: today,
    dueDate: typeof body?.dueDate === 'string' ? body.dueDate : '',
    followUpDate: typeof body?.followUpDate === 'string' ? body.followUpDate : '',
    description,
    resolution: '',
    source: 'Internal',
  }
}

export function registerTaskWriteRoutes(app: Express, deps: Deps) {
  // One change at a time per workspace, so two requests never save over each other.
  const queues = new Map<string, Promise<unknown>>()
  const inOrder = <T>(tenantId: string, run: () => Promise<T>) => {
    const next = (queues.get(tenantId) || Promise.resolve()).then(run, run)
    const settled = next.then(
      () => undefined,
      () => undefined,
    )
    queues.set(tenantId, settled)
    void settled.then(() => {
      if (queues.get(tenantId) === settled) queues.delete(tenantId)
    })
    return next
  }
  const userOf = (req: express.Request) => (req as express.Request & { authUser: SessionUser }).authUser
  const mayWrite = (user: SessionUser) => user.role !== 'Viewer' && moduleAllowed(user, 'items')
  const fail = (res: express.Response, error: unknown, fallback: string) => {
    if (error instanceof TaskWriteError)
      return void res.status(error.status).json({ error: error.message, ...error.extra })
    console.error(fallback, error)
    res.status(500).json({ error: fallback })
  }

  app.post('/api/tasks', requireAuth, requireTenantWorkspace, async (req, res) => {
    const user = userOf(req)
    if (!mayWrite(user)) return void res.status(403).json({ error: 'Task edit access is required to create tasks.' })
    const tenantId = String(tenantIdForUser(user))
    try {
      const item = await inOrder(tenantId, async () => {
        const current = (await ensureTenantFollowUpsCurrent(tenantId)).data
        if (!current) throw new TaskWriteError('Workspace data is unavailable.', 503)
        const today = dateKeyInTimeZone(new Date(), followUpTimeZone)
        const created = newTaskFrom(req.body, current, user, today)
        const items = [created, ...(Array.isArray(current.items) ? current.items : [])]
        await deps.commitWork(tenantId, { ...current, items }, user, 'task-create', current)
        return created
      })
      res.status(201).json({ item })
    } catch (error) {
      fail(res, error, 'The task could not be created.')
    }
  })

  app.post('/api/tasks/updates', requireAuth, requireTenantWorkspace, async (req, res) => {
    const user = userOf(req)
    if (!mayWrite(user)) return void res.status(403).json({ error: 'Task edit access is required to change tasks.' })
    const requested = Array.isArray(req.body?.tasks) ? req.body.tasks : []
    if (!requested.length || requested.length > TASK_UPDATE_LIMIT)
      return void res.status(400).json({ error: `Send 1 to ${TASK_UPDATE_LIMIT} task changes.` })
    const tenantId = String(tenantIdForUser(user))
    try {
      const result = await inOrder(tenantId, async () => {
        const current = (await ensureTenantFollowUpsCurrent(tenantId)).data
        if (!current) throw new TaskWriteError('Workspace data is unavailable.', 503)
        const items: any[] = Array.isArray(current.items) ? current.items : []
        const settings = current.taskSettings || { statuses: [] }
        const today = dateKeyInTimeZone(new Date(), followUpTimeZone)
        // Only tasks this person can open, and then only the ones they may change (Administrator or assignee).
        const mayEdit = (item: any) =>
          Boolean(visibleTask(current, user, String(item?.id), 'write')) && mayEditTask(user)(item)
        const draft = draftTaskUpdates(requested, items, settings, mayEdit)
        const applied = applyTaskUpdates(items, settings, draft, mayEdit, today)
        const asked = new Set<string>(requested.map((entry: any) => String(entry?.taskId || '')))
        const drafted = new Set(draft.tasks.map(task => task.taskId))
        const skipped = [
          ...applied.skipped,
          ...[...asked]
            .filter(id => id && !drafted.has(id))
            .map(id => ({
              title: String(items.find(item => String(item?.id) === id)?.title || id),
              reason: 'nothing it can change: not found, closed, archived, not yours, or no new value',
            })),
        ]
        if (!applied.done.length) return { updated: [], skipped, message: taskUpdateMessage({ done: [], skipped }) }
        // A subtask moved to a started status gets its dates, as on the task screens.
        const next = withStartedSubtaskDates(items, applied.items, settings, today)
        await deps.commitWork(tenantId, { ...current, items: next }, user, 'task-update', current)
        const changed = new Set(draft.tasks.map(task => task.taskId))
        return {
          updated: next.filter(item => changed.has(String(item.id)) && applied.done.includes(String(item.title || ''))),
          skipped,
          message: taskUpdateMessage({ done: applied.done, skipped }),
        }
      })
      res.json(result)
    } catch (error) {
      fail(res, error, 'The tasks could not be changed.')
    }
  })
}
