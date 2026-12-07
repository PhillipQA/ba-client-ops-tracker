// Task forms: shared fields (schedule, Seeds task and product) and the folding section.
import { type Store } from '../../app/store'
import { isClosedProject } from './lifecycle'
import { seedsProductFor } from '../../shared/seeds'
import { type SearchChoice } from '../../shared/ui/SearchSelect'
import { ChevronRight } from 'lucide-react'
import { type ReactNode, useState } from 'react'

export function WorkScheduleFields({
  itemKind,
  startDate = '',
  dueDate = '',
  followUpDate = '',
}: {
  itemKind: 'Task' | 'Subtask'
  startDate?: string
  dueDate?: string
  followUpDate?: string
}) {
  return (
    <fieldset className="work-schedule-fields span-2">
      <legend>{itemKind} schedule</legend>
      <p>Set when this {itemKind.toLowerCase()} starts, when it is due, and when it needs follow-up.</p>
      <div className="work-schedule-grid">
        <label>
          Start date
          <input name="startDate" type="date" defaultValue={startDate} />
        </label>
        <label>
          Due date
          <input name="dueDate" type="date" defaultValue={dueDate} />
        </label>
        <label>
          Follow-up date
          <input name="followUpDate" type="date" defaultValue={followUpDate} />
        </label>
      </div>
    </fieldset>
  )
}
/**
 * Tasks and subtasks under a Seeds project: which Seeds task (Go Live, Meetings…) the work counts toward, so a task
 * named your own way still logs time to the right Seeds task. A subtask with none follows its parent task's.
 */
export function SeedsTaskField({
  store,
  projectId,
  value,
  inherited,
}: {
  store: Store
  projectId?: string
  value?: string
  inherited?: string
}) {
  const tasks = store.projects.find(project => project.id === projectId)?.seedsTasks || []
  if (!tasks.length && !value) return null
  const shown = tasks.filter(task => !task.archived || task.id === value)
  const parentTask = inherited ? tasks.find(task => task.id === inherited)?.name : ''
  return (
    <label key={projectId}>
      Seeds task
      <select name="seedsTaskId" defaultValue={value || ''}>
        <option value="">{parentTask ? `Same as parent task (${parentTask})` : '-'}</option>
        {shown.map(task => (
          <option key={task.id} value={task.id}>
            {task.name}
          </option>
        ))}
        {value && !tasks.some(task => task.id === value) && <option value={value}>No longer in Seeds</option>}
      </select>
    </label>
  )
}
/**
 * The Seeds product a task's time carries (Barter CX, RPOS…), from Seeds' product list. Only on top-level tasks under
 * a Seeds project, where time is logged. Some Seeds projects and Seeds tasks require one: time is not sent without it.
 */
export function SeedsProductField({
  store,
  projectId,
  value,
  seedsTaskId,
}: {
  store: Store
  projectId?: string
  value?: string
  seedsTaskId?: string
}) {
  const project = store.projects.find(candidate => candidate.id === projectId)
  const products = store.seeds?.products || []
  if (!project?.seedsId || (!products.length && !value)) return null
  const { required } = seedsProductFor(store, { projectId }, seedsTaskId)
  const fromProject = project.seedsProductId
    ? products.find(product => product.id === project.seedsProductId)?.name || 'the project’s product'
    : ''
  const shown = products.filter(product => !product.archived || product.id === value)
  const empty = fromProject ? `Same as project (${fromProject})` : required ? 'Choose a product' : '-'
  return (
    <label key={projectId}>
      Seeds product{required ? ' (required by Seeds)' : ''}
      <select name="productId" defaultValue={value || ''}>
        <option value="">{empty}</option>
        {shown.map(product => (
          <option key={product.id} value={product.id}>
            {product.name}
          </option>
        ))}
        {value && !products.some(product => product.id === value) && <option value={value}>No longer in Seeds</option>}
      </select>
    </label>
  )
}
/**
 * The Project field's choices, typed into rather than scrolled: open projects A to Z, the one already chosen (`keep`)
 * even if it is completed. Searchable by name, contract number and client; grouped From Seeds / Before Seeds once Seeds
 * is on.
 */
export function projectChoices(store: Store, none: string, keep?: string): SearchChoice[] {
  const open = store.projects.filter(project => !isClosedProject(project) || project.id === keep)
  open.sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base', numeric: true }))
  const client = (id?: string) => (id ? store.clients.find(entry => entry.id === id)?.name : '')
  const choice = (project: (typeof open)[number], group?: string): SearchChoice => ({
    value: project.id,
    label: project.name || 'Unnamed project',
    hint: [project.contractNumber, client(project.clientId)].filter(Boolean).join(' · ') || undefined,
    group,
  })
  const blank = { value: '', label: none }
  if (!open.some(project => project.seedsId)) return [blank, ...open.map(project => choice(project))]
  return [
    blank,
    ...open.filter(project => project.seedsId).map(project => choice(project, 'From Seeds')),
    ...open.filter(project => !project.seedsId).map(project => choice(project, 'Before Seeds')),
  ]
}
/**
 * A section of the task editor that folds away. Schedule, Effort and DocHub (when it has documents) start open;
 * the rest start folded. Each section remembers, on this device, whether it was last left open or folded. Fields
 * inside a folded section still save with the form.
 */
export function Fold({
  id,
  title,
  meta,
  defaultOpen = false,
  children,
}: {
  id: string
  title: string
  meta?: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  const key = `taskEdit.fold.${id}`
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(key)
      return saved === null ? defaultOpen : saved === '1'
    } catch {
      return defaultOpen
    }
  })
  return (
    <details
      className="task-fold span-2"
      open={open}
      onToggle={event => {
        const next = (event.currentTarget as HTMLDetailsElement).open
        setOpen(next)
        try {
          localStorage.setItem(key, next ? '1' : '0')
        } catch {
          // Storage can be unavailable; the section still folds for this visit.
        }
      }}
    >
      <summary>
        <ChevronRight size={16} className="task-fold-chevron" aria-hidden="true" />
        <strong>{title}</strong>
        {meta && <small>{meta}</small>}
      </summary>
      <div className="task-fold-body form-grid">{children}</div>
    </details>
  )
}
