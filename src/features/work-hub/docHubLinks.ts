// Choices for linking a DocHub document to work in Work Hub › DocHub: the project's open tasks and subtasks, and the
// open tasks a new subtask can go under. Pure: no React.
import type { Client, Project, WorkItem } from '../../shared/types'
import type { SearchChoice } from '../../shared/ui/SearchSelect'
import { taskChoices } from '../documents/documentDriveTargets'
import { projectOfTask } from '../tasks/projectChoices'

type Scope = { items: WorkItem[]; clients: Client[]; projects: Project[] }

/** Work under the project (a subtask by its parent's project), left out when archived or closed. */
function projectWork(scope: Scope, projectId: string, isClosed: (status: string) => boolean) {
  if (!projectId) return []
  return scope.items.filter(
    item => !item.archived && !isClosed(item.status) && projectOfTask(scope.items, item.id) === projectId,
  )
}

/** The project's open tasks, each followed by its open subtasks, to link a document to. */
export function linkTaskChoices(scope: Scope, projectId: string, isClosed: (status: string) => boolean) {
  const items = projectWork(scope, projectId, isClosed)
  return [
    { value: '', label: items.length ? 'Select a task or subtask' : 'No open tasks in this project yet' },
    ...taskChoices({ ...scope, items }, ''),
  ] as SearchChoice[]
}

/** Open main tasks of the project that a new subtask can go under. */
export function parentTaskChoices(scope: Scope, projectId: string, isClosed: (status: string) => boolean) {
  const items = projectWork(scope, projectId, isClosed).filter(item => !item.parentTaskId)
  return [
    { value: '', label: items.length ? 'Select the task it goes under' : 'No open tasks in this project yet' },
    ...items
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }))
      .map(item => ({ value: item.id, label: item.title })),
  ] as SearchChoice[]
}

/** How a document is linked: an existing task or subtask, or a new task or subtask made for it. */
export type DocHubLink =
  | { mode: 'existing'; projectId: string; taskId: string }
  | { mode: 'task'; projectId: string; title: string }
  | { mode: 'subtask'; projectId: string; parentTaskId: string; title: string }

export const emptyLink = (): DocHubLink => ({ mode: 'existing', projectId: '', taskId: '' })

/** What is still missing before the document can be linked, or '' when the link is complete. */
export function linkProblem(link: DocHubLink) {
  if (!link.projectId) return 'Choose the project.'
  if (link.mode === 'existing') return link.taskId ? '' : 'Choose a task or subtask, or add a new one.'
  if (link.mode === 'subtask' && !link.parentTaskId) return 'Choose the task the new subtask goes under.'
  return link.title.trim() ? '' : `Enter the new ${link.mode} title.`
}

/** The request fields for a link: an existing task's ID, or the new task or subtask to make. */
export function linkRequest(link: DocHubLink, newId: string, clientId: string) {
  if (link.mode === 'existing') return { taskId: link.taskId }
  return {
    newTask:
      link.mode === 'subtask'
        ? { id: newId, kind: 'subtask', parentTaskId: link.parentTaskId, title: link.title.trim() }
        : { id: newId, kind: 'task', projectId: link.projectId, clientId, title: link.title.trim() },
  }
}
