import React, { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { splitQuoted } from '../email/quotedText'
import { LayoutGrid, List, ChevronLeft, ChevronRight, Paperclip, CloudUpload, Search, X } from 'lucide-react'
import GitProviderHub from '../integrations/GitProviderHub'
import {
  workHubSync,
  integrationLabel,
  WORK_HUB_INTEGRATIONS,
  type WorkHubIntegration,
  type WorkHubSource,
} from './workHubSync'
import { useWorkHubSync } from './useWorkHubSync'
import { WORK_HUB_TABS } from '../integrations/github-model'
import type { Client, Project, TaskSettings, UserAccount, WorkItem } from '../../shared/types'
import { findCommunicationTaskDuplicate, findSubtaskDuplicate, subtaskParentProblem } from './communicationTasks'
import { isTaskClosed } from '../../app/store'
import { isClosedProject } from '../tasks/lifecycle'
import { isBeforeSeedsWork } from '../../shared/seeds'
import { composeEmail, useEmailEnabled } from '../email/EmailComposer'
import { replyAllPrefill } from '../email/replyAll'
import ClientSelect, { SearchSelect, type SearchChoice } from '../../shared/ui/SearchSelect'
import { clientOfProject, projectChoices } from '../tasks/projectChoices'
import { EmailTemplatesManager } from '../email/EmailTemplates'
import { requestJson, type HttpMethod } from '../../shared/http'
import { badgeText, unreadStore, useUnreadCounts, type UnreadSource } from './unreadCount'
import { forgetWorkHubMessage, wantedWorkHubMessage } from './workHubNav'

// Loaded when the DocHub tab is first opened: it brings the DocHub document views with it.
const WorkHubDocHub = lazy(() => import('./WorkHubDocHub'))
/** Pages whose people can see DocHub documents (the server allows the same ones). */
const DOCHUB_MODULES = ['documents', 'items', 'action', 'clients', 'projects']

type Message = {
  id: string
  source: 'Gmail' | 'Discord' | 'Manual'
  subject: string
  body: string
  sender: string
  source_label?: string
  source_labels?: string[]
  thread_id?: string
  attachments?: Attachment[]
  status: string
  received_at: string
  linked_task_id?: string
  linked_task_ids?: string[]
  /** When it was read. null: unread. Missing before schema v32 (then nothing is shown as unread). */
  read_at?: string | null
}
/** Received email and Discord messages can be unread; manual logs never are. */
const isUnread = (item: Message) => item.source !== 'Manual' && item.read_at === null
const unreadKey = (item: Message) => (item.source === 'Gmail' ? 'gmail' : 'discord') as UnreadSource
// Older Gmail rows stored only file names; newer rows also carry part id, type and size.
type Attachment = string | { name: string; partId?: string; mimeType?: string; size?: number }
type Settings = {
  discordUserId: string
  captureMentions: boolean
  gmailEmail: string
  gmailLabels: string[]
  gmailLabelCatalog: Label[]
  gmailConnected: boolean
  gmailReconnectRequired: boolean
  gmailAvailable: boolean
  gmailPlatformEnabled: boolean
  callbackUrl: string
}
type Label = { id: string; name: string }
type ViewPreferences = { layout: 'cards' | 'rows'; pageSize: 5 | 10 | 15 }
function readView(key: string): ViewPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(key) || '{}')
    return {
      layout: value.layout === 'rows' ? 'rows' : 'cards',
      pageSize: value.pageSizeVersion === 2 && [5, 10, 15].includes(value.pageSize) ? value.pageSize : 5,
    }
  } catch {
    return { layout: 'cards', pageSize: 5 }
  }
}
function fileSize(bytes?: number) {
  if (!bytes || bytes < 0) return ''
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`
}
type DriveTarget = {
  id: string
  title: string
  kind: 'Task' | 'Subtask'
  parentTaskId?: string
  clientName: string
  projectName: string
}
type DriveOptions = { available: boolean; onSaved: () => Promise<void> }
/** Gmail attachments are fetched from Gmail when clicked; the app never stores the file. */
function AttachmentList({ message, drive }: { message: Message; drive?: DriveOptions }) {
  const [pending, setPending] = useState<number | null>(null),
    [error, setError] = useState('')
  const [picking, setPicking] = useState<number | null>(null),
    [targets, setTargets] = useState<DriveTarget[] | null>(null),
    [target, setTarget] = useState('')
  const [saved, setSaved] = useState<Record<number, { url: string; where: string }>>({}),
    [driveNote, setDriveNote] = useState('')
  const files = (message.attachments || [])
    .map(entry => (typeof entry === 'string' ? { name: entry } : entry))
    .filter(entry => entry?.name)
  if (!files.length) return null
  const gmail = message.source === 'Gmail',
    canSave = gmail && Boolean(drive?.available)
  const download = async (index: number, name: string) => {
    setPending(index)
    setError('')
    try {
      const response = await fetch(`/api/communications/${encodeURIComponent(message.id)}/attachments/${index}`, {
        credentials: 'same-origin',
      })
      if (!response.ok) {
        const result = await response.json().catch(() => ({}))
        throw new Error(result.error || 'Could not download this attachment.')
      }
      const url = URL.createObjectURL(await response.blob()),
        link = document.createElement('a')
      link.href = url
      link.download = name
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not download this attachment.')
    } finally {
      setPending(null)
    }
  }
  const openPicker = async (index: number) => {
    // Always reload: a task may have been created since the picker was last opened.
    setError('')
    setDriveNote('')
    setPicking(index)
    setTargets(null)
    try {
      const result = (await request(`/api/communications/${encodeURIComponent(message.id)}/drive-targets`)) as {
        targets: DriveTarget[]
      }
      setTargets(result.targets)
      setTarget(result.targets[0]?.id || '')
    } catch (e) {
      setPicking(null)
      setError(e instanceof Error ? e.message : 'Could not load tasks for this email.')
    }
  }
  const targetLabel = (t: DriveTarget) =>
    t.kind === 'Subtask'
      ? `↳ ${t.title}`
      : `${t.title}${t.clientName || t.projectName ? ` — ${[t.clientName, t.projectName].filter(Boolean).join(' / ')}` : ''}`
  const saveToDrive = async (index: number) => {
    const chosen = targets?.find(t => t.id === target)
    if (!chosen) return
    setPending(index)
    setError('')
    setDriveNote('')
    try {
      const response = await fetch(`/api/communications/${encodeURIComponent(message.id)}/attachments/${index}/drive`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: chosen.id }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok && result.code !== 'ALREADY_SAVED')
        throw new Error(result.error || 'Could not save this attachment to Google Drive.')
      const where = chosen.kind === 'Subtask' ? `subtask “${chosen.title}”` : `task “${chosen.title}”`
      if (result.file?.url) setSaved(previous => ({ ...previous, [index]: { url: result.file.url, where } }))
      setPicking(null)
      if (result.code === 'ALREADY_SAVED') {
        setDriveNote(result.error)
        return
      }
      try {
        await drive?.onSaved()
      } catch {
        setDriveNote('Saved to Google Drive. Refresh the workspace to see the link on the task.')
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this attachment to Google Drive.')
    } finally {
      setPending(null)
    }
  }
  return (
    <div className="communication-attachments">
      <strong>Attachments</strong>
      <ul>
        {files.map((file, index) => (
          <li key={`${index}:${file.name}`}>
            <div className="communication-attachment-row">
              {gmail ? (
                <button
                  type="button"
                  className="communication-attachment-link"
                  disabled={pending !== null}
                  onClick={() => void download(index, file.name)}
                  aria-label={`Download ${file.name}`}
                >
                  <Paperclip size={14} aria-hidden="true" />
                  <span>{file.name}</span>
                </button>
              ) : (
                <span className="communication-attachment-name">
                  <Paperclip size={14} aria-hidden="true" />
                  {file.name}
                </span>
              )}
              {'size' in file && fileSize(file.size) ? <small>{fileSize(file.size)}</small> : null}
              {canSave && picking !== index && (
                <button
                  type="button"
                  className="secondary compact communication-drive-button"
                  disabled={pending !== null}
                  onClick={() => void openPicker(index)}
                >
                  <CloudUpload size={14} aria-hidden="true" /> Save to Drive
                </button>
              )}
              {pending === index ? (
                <small role="status">{picking === index ? 'Saving to Drive…' : 'Downloading…'}</small>
              ) : null}
              {saved[index] && (
                <a
                  className="communication-drive-saved"
                  href={saved[index].url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Saved to {saved[index].where} · Open in Drive
                </a>
              )}
            </div>
            {picking === index && (
              <div className="communication-drive-picker">
                {targets === null ? (
                  <small role="status">Loading tasks…</small>
                ) : targets.length === 0 ? (
                  <>
                    <p>
                      No task has been created from this email thread yet. Use “Create a project task” below (tasks made
                      on the Tasks page are not linked to emails), then save the file to it or one of its subtasks.
                    </p>
                    <button type="button" className="secondary compact" onClick={() => setPicking(null)}>
                      Close
                    </button>
                  </>
                ) : (
                  <>
                    <label>
                      Save “{file.name}” to
                      <select value={target} disabled={pending !== null} onChange={e => setTarget(e.target.value)}>
                        {targets.map(t => (
                          <option key={t.id} value={t.id}>
                            {targetLabel(t)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <small>
                      Goes to the team Drive folder Client / Project / Task
                      {targets.find(t => t.id === target)?.kind === 'Subtask' ? ' / Subtask' : ''}. Everyone with access
                      to that Drive can open it.
                    </small>
                    <div className="communication-drive-actions">
                      <button
                        type="button"
                        className="primary compact"
                        disabled={pending !== null || !target}
                        onClick={() => void saveToDrive(index)}
                      >
                        {pending === index ? 'Saving…' : 'Save'}
                      </button>
                      <button
                        type="button"
                        className="secondary compact"
                        disabled={pending !== null}
                        onClick={() => setPicking(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {driveNote && <p role="status">{driveNote}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
class CommunicationRequestError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message)
  }
}
const request = (url: string, method = 'GET', body?: unknown, signal?: AbortSignal) =>
  requestJson(url, {
    method: method as HttpMethod,
    body,
    signal,
    fallback: 'Communication request failed.',
    error: (message, _status, data) => new CommunicationRequestError(message, data.code),
  })

export default function WorkHub({
  clients,
  projects,
  accounts,
  tasks,
  taskSettings,
  currentUser,
  onTaskCreated,
  onOpenTask,
  canUploadDocHub = false,
  canCreateTasks = false,
}: {
  clients: Client[]
  projects: Project[]
  accounts: UserAccount[]
  tasks: WorkItem[]
  taskSettings?: TaskSettings
  currentUser: UserAccount
  onTaskCreated: () => Promise<void>
  /** Opens a task in its window (from the DocHub tab's Open task). */
  onOpenTask?: (id: string) => void
  /** Document Creation write access: upload to DocHub and track documents found there. */
  canUploadDocHub?: boolean
  /** Task write access: make a new task or subtask for a DocHub document. */
  canCreateTasks?: boolean
}) {
  const [items, setItems] = useState<Message[]>([]),
    [settings, setSettings] = useState<Settings | null>(null),
    [labels, setLabels] = useState<Label[]>([])
  const unread = useUnreadCounts()
  // Opened from the morning brief: start on that message's source (the message itself opens below).
  const [tab, setTab] = useState<string>(() => wantedWorkHubMessage()?.source || 'Gmail'),
    [archived, setArchived] = useState(false),
    [labelFilter, setLabelFilter] = useState(''),
    [subjectSearch, setSubjectSearch] = useState(''),
    [subjectQuery, setSubjectQuery] = useState(''),
    [selected, setSelected] = useState<Message | null>(null),
    [compose, setCompose] = useState(false),
    [config, setConfig] = useState(false)
  const [title, setTitle] = useState(''),
    [description, setDescription] = useState(''),
    [clientId, setClientId] = useState(''),
    [projectId, setProjectId] = useState(''),
    [assignee, setAssignee] = useState(currentUser.id)
  /** Create a new task, or a subtask under an existing open task (which supplies the client and project). */
  const [taskKind, setTaskKind] = useState<'task' | 'subtask' | 'link'>('task'),
    [parentId, setParentId] = useState(''),
    [linkId, setLinkId] = useState(''),
    [linkNote, setLinkNote] = useState('')
  // Once Seeds is on, Before Seeds tasks are left out of the task pickers unless asked for.
  const [withBefore, setWithBefore] = useState(false)
  const seedsOn = projects.some(project => project.beforeSeeds) || clients.some(client => client.beforeSeeds)
  const before = (task: WorkItem) => seedsOn && isBeforeSeedsWork(task, projects, clients)
  /** Seeds tasks first; Before Seeds ones (only when asked for) after, under their own heading. */
  const seedsFirst = (choices: (SearchChoice & { before: boolean })[]): SearchChoice[] => {
    const kept = choices.filter(choice => withBefore || !choice.before)
    if (!seedsOn || !withBefore) return kept.map(({ before: _b, ...choice }) => choice)
    return [
      ...kept.filter(choice => !choice.before).map(({ before: _b, ...choice }) => ({ ...choice, group: 'From Seeds' })),
      ...kept
        .filter(choice => choice.before)
        .map(({ before: _b, ...choice }) => ({ ...choice, group: 'Before Seeds' })),
    ]
  }
  // A switch, not a nested checkbox label: it sits inside the picker's own label.
  const beforeToggle = seedsOn && (
    <button
      type="button"
      role="switch"
      aria-checked={withBefore}
      className="communication-before-toggle"
      onClick={() => setWithBefore(!withBefore)}
    >
      <span aria-hidden="true">{withBefore ? '☑' : '☐'}</span> Include Before Seeds tasks
    </button>
  )
  const [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false)
  const hubSync = useWorkHubSync()
  const canEmail = useEmailEnabled()
  const [replying, setReplying] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [sendStatus, setSendStatus] = useState<{ canSend: boolean } | null>(null)
  const [driveAvailable, setDriveAvailable] = useState(false)
  useEffect(() => {
    if (!settings?.gmailAvailable) {
      setDriveAvailable(false)
      return
    }
    const controller = new AbortController()
    void request('/api/communications/drive', 'GET', undefined, controller.signal)
      .then(r => setDriveAvailable(Boolean(r.available)))
      .catch(() => {
        if (!controller.signal.aborted) setDriveAvailable(false)
      })
    return () => controller.abort()
  }, [settings?.gmailAvailable])
  useEffect(() => {
    if (!config || !settings?.gmailConnected) {
      setSendStatus(null)
      return
    }
    const controller = new AbortController()
    void request('/api/communications/send/status', 'GET', undefined, controller.signal)
      .then(result => setSendStatus({ canSend: Boolean(result.canSend) }))
      .catch(() => {
        if (!controller.signal.aborted) setSendStatus(null)
      })
    return () => controller.abort()
  }, [config, settings?.gmailConnected])
  const driveOptions: DriveOptions = { available: driveAvailable, onSaved: onTaskCreated }
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const detailRef = useRef<HTMLDivElement>(null)
  const taskTitleRef = useRef<HTMLInputElement>(null),
    creatingTask = useRef(false),
    focusTaskTitle = useRef(false)
  useEffect(() => {
    if (!busy && focusTaskTitle.current) {
      focusTaskTitle.current = false
      taskTitleRef.current?.focus()
    }
  }, [busy])
  const [openCount, setOpenCount] = useState(0),
    [labelsLoading, setLabelsLoading] = useState(false)
  const viewKey = `communications-view:${currentUser.organizationId || ''}:${currentUser.id}`
  const [view, setView] = useState<ViewPreferences>(() => readView(viewKey))
  const [page, setPage] = useState(1),
    [total, setTotal] = useState(0),
    [loading, setLoading] = useState(true),
    [listError, setListError] = useState(''),
    [refresh, setRefresh] = useState(0)
  const [selectedThread, setSelectedThread] = useState<Message[]>([]),
    [threadPage, setThreadPage] = useState(1),
    [threadTotal, setThreadTotal] = useState(0),
    [threadLoading, setThreadLoading] = useState(false),
    [threadError, setThreadError] = useState(''),
    [threadRetry, setThreadRetry] = useState(0)
  const changeView = (next: ViewPreferences) => {
    setView(next)
    if (next.pageSize !== view.pageSize) setPage(1)
    try {
      localStorage.setItem(viewKey, JSON.stringify({ ...next, pageSizeVersion: 2 }))
    } catch {
      /* Preferences still work when browser storage is unavailable. */
    }
  }
  const load = async (signal?: AbortSignal) => {
    const prefs: Settings = await request('/api/communications/settings', 'GET', undefined, signal)
    if (!alive.current || signal?.aborted) return prefs
    const catalog = prefs.gmailLabelCatalog || []
    setSettings(prefs)
    setLabels(catalog)
    return prefs
  }
  const source = tab.toLowerCase() as WorkHubSource
  // The DocHub tab has no messages to sync; it keeps its own list.
  const sourceRevision = source === 'manual' ? hubSync.manualRevision : (hubSync.integrations[source]?.revision ?? 0)
  const showDocHub = (currentUser.modules || []).some(module => DOCHUB_MODULES.includes(module))
  const tabs = [...WORK_HUB_TABS, ...(showDocHub ? [{ id: 'DocHub', label: 'DocHub' } as const] : [])]
  const reloadMessages = () => {
    workHubSync.invalidate(source)
    setRefresh(value => value + 1)
  }
  const syncSource = (id: WorkHubIntegration) => act(() => workHubSync.syncOne(id))
  useEffect(() => {
    setThreadPage(1)
  }, [sourceRevision])
  useEffect(() => {
    if (!openCount) return
    const frame = requestAnimationFrame(() => {
      const detail = detailRef.current
      if (!detail) return
      const topbar = detail.closest('.app-shell')?.querySelector('.topbar')
      detail.style.scrollMarginTop = `${(topbar?.getBoundingClientRect().height || 0) + 16}px`
      detail.focus({ preventScroll: true })
      detail.scrollIntoView({
        block: 'start',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [openCount])
  useEffect(() => {
    setView(readView(viewKey))
    setPage(1)
    setSelected(null)
    setItems([])
  }, [viewKey])
  // Wait for a short pause in typing before asking the server, then start again from page 1.
  useEffect(() => {
    const next = subjectSearch.trim()
    if (next === subjectQuery) return
    const timer = setTimeout(() => {
      setSubjectQuery(next)
      setPage(1)
      setSelected(null)
    }, 300)
    return () => clearTimeout(timer)
  }, [subjectSearch, subjectQuery])
  useEffect(() => {
    if (tab === 'GitHub' || tab === 'DocHub') {
      setItems([])
      setLoading(false)
      return
    }
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setListError('')
    const query = new URLSearchParams({
      page: String(page),
      pageSize: String(view.pageSize),
      tab,
      archived: String(archived),
      ...(tab === 'Gmail' && labelFilter ? { label: labelFilter } : {}),
      ...(tab === 'Gmail' && subjectQuery ? { q: subjectQuery } : {}),
    })
    void workHubSync
      .read(source, `/api/communications?${query}`, controller.signal)
      .then(result => {
        if (!active) return
        const lastPage = Math.max(1, Math.ceil(result.total / view.pageSize))
        if (page > lastPage) {
          setPage(lastPage)
          return
        }
        setItems(result.items)
        setTotal(result.total)
        setLoading(false)
      })
      .catch(e => {
        // Only this view's own cancel is silent; any other failure must end the spinner.
        if (active && !controller.signal.aborted) {
          setListError(e.name === 'AbortError' ? 'Loading was interrupted.' : e.message)
          setLoading(false)
          setItems([])
          setTotal(0)
        }
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [viewKey, tab, archived, labelFilter, subjectQuery, page, view.pageSize, refresh, sourceRevision])
  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    let active = true
    setThreadLoading(true)
    setThreadError('')
    void workHubSync
      .read(
        selected.source.toLowerCase() as WorkHubSource,
        `/api/communications/${selected.id}/thread?page=${threadPage}&order=newest`,
        controller.signal,
      )
      .then(result => {
        if (active) {
          setSelectedThread(previous => (threadPage === 1 ? result.items : [...previous, ...result.items]))
          setThreadTotal(result.total)
          setThreadLoading(false)
        }
      })
      .catch(e => {
        if (active && !controller.signal.aborted) {
          setThreadError(e.name === 'AbortError' ? 'Loading was interrupted.' : e.message)
          setThreadLoading(false)
        }
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [selected?.id, threadPage, threadRetry, sourceRevision])
  useEffect(() => {
    const result = new URLSearchParams(window.location.hash.slice(1)).get('gmail')
    if (result) {
      setMessage(
        result === 'connected'
          ? 'Your Gmail account is connected. Select the labels to monitor, save settings, then click Sync Gmail.'
          : result === 'send-enabled'
            ? 'Sending is allowed. You can now email documents from the tracker: use Email on a saved file or a signed document, or New email here.'
            : result === 'send-denied'
              ? 'Gmail is connected, but permission to send email was not given. Try Allow sending again and keep every box ticked on Google’s page.'
              : result === 'denied'
                ? 'Gmail authorization was cancelled.'
                : 'Gmail connection did not complete. Check the account OAuth settings, redirect URI, and your Google test-user access.',
      )
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
    const controller = new AbortController()
    void load(controller.signal).catch(e => {
      if (e.name !== 'AbortError') setMessage(e.message)
    })
    return () => controller.abort()
  }, [currentUser.id, currentUser.organizationId])
  const act = async (fn: () => Promise<void>) => {
    setBusy(true)
    setMessage('')
    try {
      await fn()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Request failed.')
    } finally {
      setBusy(false)
    }
  }
  const saveSettings = () =>
    act(async () => {
      await request('/api/communications/settings', 'PUT', settings)
      await load()
      setMessage('Your communication preferences were saved. Use Sync Gmail to import selected labels.')
    })
  const beginGmail = () =>
    act(async () => {
      const result = await request('/api/communications/gmail/connect')
      window.location.assign(result.url)
    })
  const fetchLabels = () =>
    act(async () => {
      setLabelsLoading(true)
      try {
        const result = await request('/api/communications/gmail/labels')
        setLabels(result.labels)
      } finally {
        setLabelsLoading(false)
      }
    })
  const sync = () => syncSource('gmail')
  const update = (status: string) =>
    act(async () => {
      if (!selected) return
      await request(`/api/communications/${selected.id}`, 'PATCH', { status })
      await load()
      reloadMessages()
      setSelected(null)
      // Archived messages are not counted as unread.
      void unreadStore.refresh()
    })
  const showDuplicateTask = (name: string) => {
    const warning = `Duplicate task: “${name}” already exists for this client and project. Enter a different task title.`
    setMessage(warning)
    window.alert(warning)
    focusTaskTitle.current = creatingTask.current
    taskTitleRef.current?.focus()
  }
  const closed = (status: string) =>
    taskSettings ? isTaskClosed(status, taskSettings) : ['Resolved', 'Closed'].includes(status)
  const parentTask = taskKind === 'subtask' ? tasks.find(task => task.id === parentId) : undefined
  /** The tasks and subtasks this email is linked to (made from it, or linked by hand). */
  const linkedIds = (message?: Message | null) =>
    message
      ? [...new Set([...(message.linked_task_ids || []), ...(message.linked_task_id ? [message.linked_task_id] : [])])]
      : []
  const taskName = (id: string) => {
    const task = tasks.find(item => item.id === id)
    if (!task) return 'A task you cannot see'
    const parent = task.parentTaskId ? tasks.find(item => item.id === task.parentTaskId) : undefined
    return parent ? `${task.title} (under ${parent.title})` : task.title
  }
  /** Links the open email to an existing task or subtask, or removes a link. Warns when the work is on a tracker. */
  const linkTask = (taskId: string, unlink = false) => {
    if (!selected || busy || !taskId) return
    const communication = selected
    return act(async () => {
      const result = await request(`/api/communications/${communication.id}/link-task`, 'POST', { taskId, unlink })
      if (!alive.current) return
      const update = (entry: Message) =>
        entry.id === communication.id
          ? { ...entry, linked_task_id: result.linkedTaskId || undefined, linked_task_ids: result.linkedTaskIds }
          : entry
      setSelected(previous => (previous ? update(previous) : previous))
      setItems(current => current.map(update))
      workHubSync.invalidate(communication.source === 'Gmail' ? 'gmail' : 'discord')
      setLinkId('')
      const trackers: { name: string }[] = Array.isArray(result.trackers) ? result.trackers : []
      setLinkNote(
        unlink
          ? `Unlinked from “${taskName(taskId)}”.`
          : `Linked to “${taskName(taskId)}”.${
              trackers.length
                ? ` Heads-up: this work is on the tracker${trackers.length === 1 ? '' : 's'} ${trackers
                    .map(tracker => `“${tracker.name}”`)
                    .join(', ')}.`
                : ''
            }`,
      )
    })
  }
  const createTask = () => {
    if (!selected || busy || creatingTask.current) return
    if (taskKind === 'subtask') {
      const problem = subtaskParentProblem(parentTask, closed)
      if (problem) {
        setMessage(problem)
        return
      }
      const same = findSubtaskDuplicate(tasks, parentId, title)
      if (same) {
        setMessage(`“${parentTask!.title}” already has a subtask named “${same.title}”. Enter a different title.`)
        taskTitleRef.current?.focus()
        return
      }
    } else {
      const duplicate = findCommunicationTaskDuplicate(tasks, { title, clientId, projectId })
      if (duplicate) {
        showDuplicateTask(duplicate.title)
        return
      }
    }
    const communication = selected
    creatingTask.current = true
    return act(async () => {
      try {
        const result = await request(`/api/communications/${communication.id}/create-task`, 'POST', {
          title,
          description,
          assignedToUserId: assignee,
          ...(taskKind === 'subtask' ? { parentTaskId: parentId } : { clientId, projectId }),
        })
        if (!alive.current) return
        setSelected(previous =>
          previous?.id === communication.id ? { ...previous, linked_task_id: result.task.id } : previous,
        )
        setTitle('')
        setDescription('')
        focusTaskTitle.current = true
        const warnings: string[] = result.warning ? [result.warning] : []
        try {
          await onTaskCreated()
        } catch {
          warnings.push('The workspace list could not refresh. Refresh the workspace to see the saved task.')
        }
        if (!alive.current) return
        reloadMessages()
        setMessage(
          `${result.task.parentTaskId ? `Subtask “${result.task.title}” added under “${parentTask?.title || 'the task'}”` : `Task “${result.task.title}” created`}. You can create another from this message. The original communication remains private to you.${warnings.length ? ' ' + warnings.join(' ') : ''}`,
        )
      } catch (error) {
        if (error instanceof CommunicationRequestError && error.code === 'DUPLICATE_TASK') showDuplicateTask(title)
        else throw error
      } finally {
        creatingTask.current = false
      }
    })
  }
  const replyByEmail = async () => {
    if (!selected || replying) return
    setReplying(true)
    // The thread is newest first: reply to the latest message from someone else, not to your own sent email.
    const thread = selectedThread.length ? selectedThread : [selected]
    const received = thread.find(entry => !entry.source_labels?.includes('SENT')) || selected
    const linked: string[] = Array.from(
      new Set<string>(
        thread.flatMap((entry: Message) => [
          ...(entry.linked_task_ids || []),
          ...(entry.linked_task_id ? [entry.linked_task_id] : []),
        ]),
      ),
    ).filter(id => tasks.some(task => task.id === id))
    // Like Reply all: the sender gets the reply and everyone else on the email is copied.
    composeEmail(await replyAllPrefill(received, linked))
    setReplying(false)
  }
  const pages = Math.max(1, Math.ceil(total / view.pageSize))
  /** Marks a message read (with the rest of its conversation) or unread. The count changes at once. */
  const markRead = async (item: Message, read: boolean) => {
    const stamp = read ? new Date().toISOString() : null
    const affected = items.filter(other =>
      read
        ? other.id === item.id ||
          (Boolean(item.thread_id) &&
            other.source === item.source &&
            other.thread_id === item.thread_id &&
            isUnread(other))
        : other.id === item.id,
    )
    const ids = new Set(affected.map(other => other.id))
    setItems(current => current.map(other => (ids.has(other.id) ? { ...other, read_at: stamp } : other)))
    setSelected(current => (current && ids.has(current.id) ? { ...current, read_at: stamp } : current))
    unreadStore.adjust(unreadKey(item), read ? -Math.max(1, affected.filter(isUnread).length) : 1)
    try {
      await request(`/api/communications/${item.id}/read`, 'PATCH', { read })
    } catch {
      // The count below is the server's, so a failed mark shows as still unread.
    }
    workHubSync.invalidate(item.source === 'Gmail' ? 'gmail' : 'discord')
    void unreadStore.refresh()
  }
  const markAllRead = (source: 'Gmail' | 'Discord') =>
    act(async () => {
      await request('/api/communications/read-all', 'POST', { source })
      const stamp = new Date().toISOString()
      setItems(current =>
        current.map(other => (other.source === source && isUnread(other) ? { ...other, read_at: stamp } : other)),
      )
      unreadStore.clear(source === 'Gmail' ? 'gmail' : 'discord')
      workHubSync.invalidate(source === 'Gmail' ? 'gmail' : 'discord')
      void unreadStore.refresh()
    })
  const openMessage = (item: Message) => {
    if (busy) return
    setSelected(item)
    setLinkNote('')
    setLinkId('')
    setOpenCount(value => value + 1)
    setSelectedThread([])
    setThreadPage(1)
    setThreadTotal(0)
    setThreadError('')
    setThreadRetry(value => value + 1)
    setCompose(false)
    setMessage('')
    setTitle(item.subject || 'Follow up')
    setDescription('')
    setClientId('')
    setProjectId('')
    setAssignee(currentUser.id)
    // After it is selected, so the open message shows as read too.
    if (isUnread(item)) void markRead(item, true)
  }
  // Opened from the morning brief: open that message. Its conversation is read from the server, since the message may
  // not be on the first page of the list. A conversation over one page long holds the newest message on its last page.
  const openLatest = useRef(openMessage)
  openLatest.current = openMessage
  useEffect(() => {
    const wanted = wantedWorkHubMessage()
    if (!wanted) return
    const controller = new AbortController()
    const page = (number: number) =>
      request(
        `/api/communications/${encodeURIComponent(wanted.id)}/thread?page=${number}`,
        'GET',
        undefined,
        controller.signal,
      ) as Promise<{ items?: Message[]; total?: number }>
    const find = (result: { items?: Message[] }) => (result.items || []).find(item => item.id === wanted.id)
    void (async () => {
      try {
        const first = await page(1)
        const pages = Math.ceil((first.total || 0) / 50)
        const found = find(first) || (pages > 1 ? find(await page(pages)) : undefined)
        forgetWorkHubMessage()
        if (found) openLatest.current(found)
        else setMessage('That message is no longer in Work Hub.')
      } catch (error) {
        if (controller.signal.aborted) return
        forgetWorkHubMessage()
        setMessage(error instanceof Error ? error.message : 'That message could not be opened.')
      }
    })()
    return () => controller.abort()
  }, [])
  return (
    <section className="communications-hub page-stack">
      {templatesOpen && (
        <EmailTemplatesManager
          userId={currentUser.id}
          canWrite={currentUser.role !== 'Viewer'}
          onClose={() => setTemplatesOpen(false)}
        />
      )}
      <div className="panel communications-heading">
        <div>
          <h2>Work Hub</h2>
          <p>
            Your email, Discord messages, GitHub/GitLab tickets and manual logs in one place. Your imported content
            stays private; you choose what to share through tasks.
          </p>
          <small>
            Connected integrations sync once at sign-in. Refresh now syncs all integrations; each Sync button refreshes
            only its own integration.
          </small>
        </div>
        <div className="integration-actions">
          <button
            className="secondary"
            disabled={
              hubSync.allRunning || WORK_HUB_INTEGRATIONS.some(id => hubSync.integrations[id].phase === 'syncing')
            }
            onClick={() => void workHubSync.syncAll()}
          >
            {hubSync.allRunning ? 'Refreshing…' : 'Refresh now'}
          </button>
          <button className="secondary" data-tour="workhub-integrations" onClick={() => setConfig(!config)}>
            My integration settings
          </button>
          {canEmail && (
            <button className="secondary" disabled={busy} onClick={() => composeEmail({})}>
              New email
            </button>
          )}
          {canEmail && (
            <button className="secondary" onClick={() => setTemplatesOpen(true)}>
              Email templates
            </button>
          )}
          <button
            className="primary"
            disabled={busy || currentUser.role === 'Viewer'}
            onClick={() => {
              setTab('Manual')
              setArchived(false)
              setSelected(null)
              setCompose(true)
              setTitle('')
              setDescription('')
            }}
          >
            + New manual log
          </button>
        </div>
      </div>
      {message && (
        <p className="settings-message" role="status">
          {message}
        </p>
      )}
      <div className="work-hub-sync-status" aria-live="polite">
        {WORK_HUB_INTEGRATIONS.filter(id =>
          ['syncing', 'success', 'error'].includes(hubSync.integrations[id].phase),
        ).map(id => (
          <p
            className="settings-message"
            key={id}
            role={hubSync.integrations[id].phase === 'error' ? 'alert' : 'status'}
          >
            {hubSync.integrations[id].message}
          </p>
        ))}
      </div>
      {config && settings && (
        <div className="panel communication-settings">
          <div className="panel-heading">
            <h2>My integration settings</h2>
          </div>
          <div className="communication-settings-grid">
            <div>
              <h3>Gmail</h3>
              <p>
                {settings.gmailConnected
                  ? `Connected: ${settings.gmailEmail}`
                  : 'Connect your own Google account to import messages from selected Gmail labels.'}
              </p>
              {settings.gmailAvailable ? (
                settings.gmailConnected ? (
                  <>
                    <small>
                      Selected labels sync messages from the latest 10 days once at sign-in or when you click Refresh
                      now or Sync Gmail. Previously imported messages remain in your Hub.
                    </small>
                    <button className="secondary" disabled={busy || labelsLoading} onClick={fetchLabels}>
                      Refresh Gmail labels
                    </button>
                    {sendStatus &&
                      (sendStatus.canSend ? (
                        <small>Sending email from the tracker is allowed.</small>
                      ) : (
                        <button
                          className="secondary"
                          disabled={busy}
                          title="Opens Google to approve sending email as you. Needed once."
                          onClick={() =>
                            void act(async () => {
                              const result = await request('/api/communications/gmail/connect?send=1')
                              window.location.assign(result.url)
                            })
                          }
                        >
                          Allow sending email
                        </button>
                      ))}
                    <button
                      className="secondary"
                      disabled={busy || hubSync.integrations.gmail.phase === 'syncing'}
                      onClick={sync}
                    >
                      {hubSync.integrations.gmail.phase === 'syncing' ? 'Syncing Gmail…' : 'Sync Gmail'}
                    </button>
                    <button
                      className="secondary danger-button"
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm('Disconnect your Gmail account? Imported private messages remain in your Hub.')
                        )
                          void act(async () => {
                            await request('/api/communications/gmail', 'DELETE')
                            await load()
                          })
                      }}
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <button className="primary" disabled={busy} onClick={beginGmail}>
                    {settings.gmailReconnectRequired ? 'Reconnect Gmail' : 'Connect Gmail'}
                  </button>
                )
              ) : (
                <small>
                  {settings.gmailPlatformEnabled
                    ? 'Ask your account administrator to configure Gmail in Settings → Integrations.'
                    : 'Internal Admin must enable Gmail for this account first.'}
                </small>
              )}
              {labels.length > 0 && (
                <div className="communication-labels">
                  {labels.map(label => (
                    <label key={label.id}>
                      <input
                        type="checkbox"
                        checked={settings.gmailLabels.includes(label.id)}
                        onChange={e =>
                          setSettings({
                            ...settings,
                            gmailLabels: e.target.checked
                              ? [...settings.gmailLabels, label.id]
                              : settings.gmailLabels.filter(id => id !== label.id),
                          })
                        }
                      />
                      {label.name}
                    </label>
                  ))}
                </div>
              )}
              {settings.gmailLabels.length > 0 && !labels.length && (
                <p>
                  Monitoring {settings.gmailLabels.length} saved label{settings.gmailLabels.length === 1 ? '' : 's'}.
                  Refresh labels to change them.
                </p>
              )}
            </div>
            <div>
              <h3>Discord</h3>
              <p>
                Link your personal Discord user ID. The existing workspace bot captures mentions of you and your DMs to
                the bot. Your Hub loads those saved messages once at sign-in or when you sync Discord.
              </p>
              <label>
                My Discord user ID
                <input
                  value={settings.discordUserId}
                  onChange={e => setSettings({ ...settings, discordUserId: e.target.value })}
                  placeholder="Numeric Discord user ID"
                />
              </label>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={settings.captureMentions}
                  onChange={e => setSettings({ ...settings, captureMentions: e.target.checked })}
                />
                Capture mentions of me
              </label>
              <small>
                Personal person-to-person DMs cannot be captured by the bot. The bot needs access to the server channel
                and message content.
              </small>
            </div>
          </div>
          <p>
            GitHub and GitLab use your own personal tokens.{' '}
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                setTab('GitHub')
                setConfig(false)
                setSelected(null)
                setCompose(false)
              }}
            >
              Open Git ticket settings
            </button>
          </p>
          <button className="primary" disabled={busy} onClick={saveSettings}>
            Save my settings
          </button>
        </div>
      )}
      <div className="panel communication-results">
        <div className="communication-tabs" role="group" aria-label="Work Hub source">
          {tabs.map(({ id, label }) => (
            <button
              key={id}
              data-tour={`workhub-tab-${id}`}
              className={tab === id ? 'active' : ''}
              aria-pressed={tab === id}
              disabled={busy}
              onClick={() => {
                setTab(id)
                setPage(1)
                setArchived(false)
                setSubjectSearch('')
                setSubjectQuery('')
                setSelected(null)
                setCompose(false)
              }}
            >
              {label}
              {(id === 'Gmail' || id === 'Discord') &&
                unread.available &&
                unread[id === 'Gmail' ? 'gmail' : 'discord'] > 0 && (
                  <span className="tab-unread" aria-label={`${unread[id === 'Gmail' ? 'gmail' : 'discord']} unread`}>
                    {badgeText(unread[id === 'Gmail' ? 'gmail' : 'discord'])}
                  </span>
                )}
            </button>
          ))}
        </div>
        {tab === 'GitHub' ? (
          <GitProviderHub
            key={viewKey}
            clients={clients}
            projects={projects}
            accounts={accounts}
            tasks={tasks}
            taskSettings={taskSettings}
            currentUser={currentUser}
            onTaskCreated={onTaskCreated}
          />
        ) : tab === 'DocHub' ? (
          <Suspense fallback={<p className="dochub-hub-message">Loading DocHub…</p>}>
            <WorkHubDocHub
              clients={clients}
              projects={projects}
              tasks={tasks}
              currentUser={currentUser}
              accounts={accounts}
              canUpload={canUploadDocHub}
              canCreateTasks={canCreateTasks}
              onOpenTask={onOpenTask}
              onTaskCreated={onTaskCreated}
            />
          </Suspense>
        ) : (
          <>
            <div className="communication-toolbar">
              {source === 'manual' ? (
                <button className="secondary" disabled={loading || busy} onClick={reloadMessages}>
                  Refresh logs
                </button>
              ) : (
                <button
                  className="secondary"
                  disabled={
                    busy ||
                    hubSync.integrations[source].phase === 'syncing' ||
                    (source === 'gmail'
                      ? !settings?.gmailConnected || !settings?.gmailAvailable || !settings?.gmailLabels.length
                      : !settings?.discordUserId)
                  }
                  onClick={() => void syncSource(source)}
                >
                  {hubSync.integrations[source].phase === 'syncing'
                    ? `Syncing ${integrationLabel[source]}…`
                    : `Sync ${integrationLabel[source]}`}
                </button>
              )}
              {(tab === 'Gmail' || tab === 'Discord') &&
                !archived &&
                unread.available &&
                unread[tab === 'Gmail' ? 'gmail' : 'discord'] > 0 && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => void markAllRead(tab as 'Gmail' | 'Discord')}
                  >
                    Mark all as read
                  </button>
                )}
              {tab === 'Gmail' && settings?.gmailLabels.length ? (
                <label className="communication-label-filter">
                  Gmail label{' '}
                  <select
                    value={labelFilter}
                    onChange={e => {
                      setLabelFilter(e.target.value)
                      setPage(1)
                    }}
                  >
                    <option value="">All monitored labels</option>
                    {settings.gmailLabels.map((id, index) => (
                      <option key={id} value={id}>
                        {labels.find(x => x.id === id)?.name ||
                          (labelsLoading ? `Loading label ${index + 1}…` : `Unavailable label ${index + 1}`)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className="communication-view-title">
                  {tab === 'Manual' ? 'Manual logs' : tab === 'Gmail' ? 'Email messages' : 'Discord messages'}
                </span>
              )}
              {tab === 'Gmail' && (
                <div className="communication-subject-search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="Search emails by subject"
                    placeholder="Search by subject…"
                    maxLength={200}
                    value={subjectSearch}
                    onChange={e => setSubjectSearch(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Escape') setSubjectSearch('')
                    }}
                  />
                  {subjectSearch && (
                    <button
                      type="button"
                      className="communication-subject-clear"
                      aria-label="Clear subject search"
                      onClick={() => setSubjectSearch('')}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
              <div className="communication-view-controls">
                <label className="communication-page-size">
                  Show{' '}
                  <select
                    value={archived ? 'archived' : 'active'}
                    disabled={busy}
                    onChange={e => {
                      setArchived(e.target.value === 'archived')
                      setPage(1)
                      setSelected(null)
                    }}
                  >
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </label>
                <div className="communication-layout" role="group" aria-label="Communication layout">
                  <button
                    aria-pressed={view.layout === 'cards'}
                    onClick={() => changeView({ ...view, layout: 'cards' })}
                  >
                    <LayoutGrid size={16} aria-hidden="true" />
                    Cards
                  </button>
                  <button aria-pressed={view.layout === 'rows'} onClick={() => changeView({ ...view, layout: 'rows' })}>
                    <List size={16} aria-hidden="true" />
                    Rows
                  </button>
                </div>
                <label className="communication-page-size">
                  Per page{' '}
                  <select
                    value={view.pageSize}
                    onChange={e =>
                      changeView({ ...view, pageSize: Number(e.target.value) as ViewPreferences['pageSize'] })
                    }
                  >
                    {[5, 10, 15].map(size => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            <div aria-busy={loading}>
              {loading ? (
                <p className="communication-empty" role="status">
                  Loading messages…
                </p>
              ) : listError ? (
                <div className="communication-empty" role="alert">
                  {listError}{' '}
                  <button className="secondary" onClick={() => reloadMessages()}>
                    Retry
                  </button>
                </div>
              ) : items.length ? (
                <div className={`communication-list communication-list--${view.layout}`}>
                  {items.map(item => (
                    <button
                      key={item.id}
                      className={`communication-card${isUnread(item) ? ' unread' : ''}`}
                      aria-pressed={selected?.id === item.id}
                      aria-label={isUnread(item) ? `Unread: ${item.subject || 'Untitled communication'}` : undefined}
                      onClick={() => openMessage(item)}
                    >
                      <span className="communication-card-meta">
                        <strong className="communication-source">
                          {item.source === 'Gmail'
                            ? item.source_labels?.includes('SENT')
                              ? 'Sent email'
                              : 'Email'
                            : item.source === 'Manual'
                              ? 'Manual Log'
                              : item.source}
                        </strong>
                        <span className="communication-status">{item.status}</span>
                        <time dateTime={item.received_at}>{new Date(item.received_at).toLocaleString()}</time>
                      </span>
                      <span className="communication-card-content">
                        <span className="communication-subject">{item.subject || 'Untitled communication'}</span>
                        <span className="communication-sender">{item.sender}</span>
                        <span className="communication-preview">
                          {item.body.slice(0, 180) || 'Open to review this message.'}
                        </span>
                      </span>
                      <span className="communication-card-footer">
                        {item.linked_task_id && <span className="communication-task-badge">Linked to a task</span>}
                        <span className="communication-open">
                          Open message <ChevronRight size={15} aria-hidden="true" />
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="communication-empty">
                  {tab === 'Gmail' && subjectQuery
                    ? `No emails with “${subjectQuery}” in the subject.`
                    : 'No communications in this view.'}
                </p>
              )}
            </div>
            <div className="communication-pagination">
              <span role="status">
                {loading
                  ? 'Loading…'
                  : listError
                    ? 'Unable to load messages'
                    : total
                      ? `Showing ${(page - 1) * view.pageSize + 1}–${Math.min(page * view.pageSize, total)} of ${total}`
                      : 'Showing 0 messages'}
              </span>
              <div className="communication-page-buttons">
                <button
                  className="secondary"
                  aria-label="Previous page"
                  disabled={loading || Boolean(listError) || page <= 1}
                  onClick={() => setPage(value => value - 1)}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                  Previous
                </button>
                <span>
                  Page {page} of {pages}
                </span>
                <button
                  className="secondary"
                  aria-label="Next page"
                  disabled={loading || Boolean(listError) || page >= pages}
                  onClick={() => setPage(value => value + 1)}
                >
                  Next
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
      {tab !== 'GitHub' && tab !== 'DocHub' && (selected || compose) && (
        <div
          className="panel communication-detail"
          ref={detailRef}
          tabIndex={-1}
          role="region"
          aria-label="Message details"
        >
          <div className="panel-heading">
            <div>
              <h2>{selected ? selected.subject || 'Communication' : 'New private manual log'}</h2>
              <p>
                {selected
                  ? `${selected.source} · ${selected.sender} · ${selected.status}`
                  : 'Visible only to your account'}
              </p>
            </div>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                setSelected(null)
                setCompose(false)
              }}
            >
              Close
            </button>
          </div>
          {selected ? (
            <>
              <div className="communication-body">
                {threadLoading && !selectedThread.length ? (
                  <p role="status">Loading thread…</p>
                ) : threadError && !selectedThread.length ? (
                  <p role="alert">
                    {threadError}{' '}
                    <button className="secondary" onClick={() => setThreadRetry(value => value + 1)}>
                      Retry thread
                    </button>
                  </p>
                ) : selectedThread.length > 1 ? (
                  <>
                    <p className="communication-thread-order">
                      {selectedThread.length < threadTotal
                        ? `${threadTotal} messages`
                        : `${selectedThread.length} messages`}{' '}
                      · newest first
                    </p>
                    {selectedThread.map((entry, index) => (
                      <article
                        key={entry.id}
                        className={`communication-thread-message${index === 0 ? ' communication-thread-latest' : ''}`}
                      >
                        <strong>
                          {index === 0 ? 'Latest · ' : ''}
                          {entry.sender} · {new Date(entry.received_at).toLocaleString()}
                          {entry.source_labels?.includes('SENT') ? ' · Sent from the tracker' : ''}
                        </strong>
                        <EmailBody body={entry.body} />
                        <AttachmentList message={entry} drive={driveOptions} />
                      </article>
                    ))}
                  </>
                ) : (
                  <>
                    <EmailBody body={selected.body} />
                    <AttachmentList message={selected} drive={driveOptions} />
                  </>
                )}
                {threadError && selectedThread.length > 0 && (
                  <p role="alert">
                    {threadError}{' '}
                    <button className="secondary" onClick={() => setThreadRetry(value => value + 1)}>
                      Retry thread
                    </button>
                  </p>
                )}
                {!threadError && selectedThread.length > 0 && selectedThread.length < threadTotal && (
                  <button
                    className="secondary"
                    disabled={threadLoading}
                    onClick={() => setThreadPage(value => value + 1)}
                  >
                    {threadLoading ? 'Loading…' : `Load older messages (${selectedThread.length} of ${threadTotal})`}
                  </button>
                )}
              </div>
              <div className="integration-actions">
                {selected.source !== 'Manual' && selected.read_at && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() => {
                      void markRead(selected, false)
                      setSelected(null)
                    }}
                  >
                    Mark as unread
                  </button>
                )}
                {canEmail && selected.source === 'Gmail' && (
                  <button className="secondary" disabled={busy || replying} onClick={replyByEmail}>
                    {replying ? 'Opening reply…' : 'Reply by email'}
                  </button>
                )}
                {selected.status !== 'Resolved' && (
                  <button className="secondary" disabled={busy} onClick={() => update('Resolved')}>
                    Resolve
                  </button>
                )}
                {selected.status !== 'Archived' && (
                  <button className="secondary" disabled={busy} onClick={() => update('Archived')}>
                    Archive
                  </button>
                )}
                {selected.status === 'Archived' && (
                  <button className="secondary" disabled={busy} onClick={() => update('Open')}>
                    Restore
                  </button>
                )}
              </div>
            </>
          ) : null}
          {!selected && compose ? (
            <>
              <label>
                Subject
                <input value={title} onChange={e => setTitle(e.target.value)} />
              </label>
              <label>
                Message
                <textarea value={description} onChange={e => setDescription(e.target.value)} />
              </label>
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await request('/api/communications', 'POST', { subject: title, body: description })
                    await load()
                    reloadMessages()
                    setCompose(false)
                  })
                }
              >
                Save private log
              </button>
            </>
          ) : null}
          {selected && currentUser.role !== 'Viewer' && (
            <div className="communication-task-form">
              <h3>
                {taskKind === 'link'
                  ? 'Link to an existing task or subtask'
                  : taskKind === 'subtask'
                    ? 'Add a subtask to a task'
                    : 'Create a project task'}
              </h3>
              <p>
                {taskKind === 'link'
                  ? 'Only your copy of the email is linked: nothing from the email is added to the task. Linked work shows the email on its DRF and replies to it.'
                  : 'Enter only the information User B should see. The email or Discord thread and sender are never copied into the task.'}
              </p>
              {linkedIds(selected).length > 0 && (
                <div className="communication-links">
                  <strong>Linked to</strong>
                  <ul>
                    {linkedIds(selected).map(id => (
                      <li key={id}>
                        <span>{taskName(id)}</span>
                        <button
                          type="button"
                          className="secondary compact"
                          disabled={busy}
                          onClick={() => void linkTask(id, true)}
                        >
                          Unlink
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {linkNote && (
                <p className="settings-message" role="status">
                  {linkNote}
                </p>
              )}
              <div className="client-layout-switch" role="group" aria-label="Create a task or a subtask">
                <button
                  type="button"
                  aria-pressed={taskKind === 'task'}
                  disabled={busy}
                  onClick={() => setTaskKind('task')}
                >
                  <span>New task</span>
                </button>
                <button
                  type="button"
                  aria-pressed={taskKind === 'subtask'}
                  disabled={busy}
                  onClick={() => setTaskKind('subtask')}
                >
                  <span>Subtask of a task</span>
                </button>
                <button
                  type="button"
                  aria-pressed={taskKind === 'link'}
                  disabled={busy}
                  onClick={() => setTaskKind('link')}
                >
                  <span>Link to existing</span>
                </button>
              </div>
              {taskKind === 'link' && (
                <div className="communication-fields">
                  <label>
                    Task or subtask
                    <SearchSelect
                      value={linkId}
                      onChange={setLinkId}
                      disabled={busy}
                      placeholder="Type a task or subtask, or its client"
                      empty="No task or subtask matches"
                      choices={[
                        { value: '', label: 'Choose a task or subtask' },
                        ...seedsFirst(
                          tasks
                            .filter(task => !task.archived && !linkedIds(selected).includes(task.id))
                            .map(task => {
                              const parent = task.parentTaskId
                                ? tasks.find(item => item.id === task.parentTaskId)
                                : undefined
                              return {
                                value: task.id,
                                label: task.title,
                                hint: [
                                  parent ? `under ${parent.title}` : '',
                                  clients.find(client => client.id === task.clientId)?.name,
                                  projects.find(project => project.id === task.projectId)?.name,
                                  closed(task.status) ? task.status : '',
                                ]
                                  .filter(Boolean)
                                  .join(' / '),
                                before: before(task),
                              }
                            }),
                        ),
                      ]}
                    />
                    {beforeToggle}
                  </label>
                  <button
                    type="button"
                    className="primary communication-link-button"
                    disabled={busy || !linkId}
                    onClick={() => void linkTask(linkId)}
                  >
                    Link this email
                  </button>
                </div>
              )}
              {taskKind !== 'link' && (
                <>
                  <div className="communication-fields">
                    {taskKind === 'subtask' && (
                      <label>
                        Under task
                        <SearchSelect
                          value={parentId}
                          onChange={setParentId}
                          disabled={busy}
                          placeholder="Type a task name"
                          empty="No open task matches"
                          choices={[
                            { value: '', label: 'Choose a task' },
                            ...seedsFirst(
                              tasks
                                .filter(
                                  task =>
                                    !task.parentTaskId &&
                                    !subtaskParentProblem(task, closed) &&
                                    clients.some(client => client.id === task.clientId && !client.archived) &&
                                    projects.some(
                                      project => project.id === task.projectId && !isClosedProject(project),
                                    ),
                                )
                                .map(task => ({
                                  value: task.id,
                                  label: task.title,
                                  hint: [
                                    clients.find(client => client.id === task.clientId)?.name,
                                    projects.find(project => project.id === task.projectId)?.name,
                                  ]
                                    .filter(Boolean)
                                    .join(' / '),
                                  before: before(task),
                                })),
                            ),
                          ]}
                        />
                        {beforeToggle}
                      </label>
                    )}
                    <label>
                      {taskKind === 'subtask' ? 'Subtask title' : 'Task title'}
                      <input
                        ref={taskTitleRef}
                        disabled={busy}
                        value={title}
                        maxLength={200}
                        onChange={e => setTitle(e.target.value)}
                      />
                    </label>
                    {taskKind === 'task' && (
                      <label>
                        Project
                        <SearchSelect
                          value={projectId}
                          disabled={busy}
                          placeholder="Type a project, client or contract number"
                          empty="No open project matches"
                          onChange={value => {
                            setProjectId(value)
                            // The project brings its client (for a Seeds project, the Seeds parent).
                            const owner = clientOfProject(projects, value)
                            if (owner) setClientId(owner)
                          }}
                          choices={projectChoices(projects, clients)}
                        />
                      </label>
                    )}
                    {taskKind === 'task' && (
                      <label>
                        Client
                        <ClientSelect
                          clients={clients.filter(x => (!x.archived && !x.seedsArchived) || x.id === clientId)}
                          value={clientId}
                          onChange={setClientId}
                          extra={[{ value: '', label: 'Select client' }]}
                          // A project that names its client decides it; only a project without one asks.
                          disabled={busy || Boolean(clientOfProject(projects, projectId))}
                        />
                      </label>
                    )}
                    <label>
                      Assign to
                      <select disabled={busy} value={assignee} onChange={e => setAssignee(e.target.value)}>
                        {accounts
                          .filter(x => x.status !== 'Disabled' && x.role !== 'Viewer')
                          .map(x => (
                            <option key={x.id} value={x.id}>
                              {x.name || x.username}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Shared task description
                    <textarea
                      disabled={busy}
                      value={description}
                      maxLength={5000}
                      onChange={e => setDescription(e.target.value)}
                      placeholder="Write a summary for the assignee. The private message is not included."
                    />
                  </label>
                  <button
                    className="primary"
                    disabled={
                      busy ||
                      !title.trim() ||
                      !assignee ||
                      (taskKind === 'subtask' ? !parentId : !clientId || !projectId)
                    }
                    onClick={createTask}
                  >
                    {taskKind === 'subtask'
                      ? 'Add subtask without sharing thread'
                      : 'Create task without sharing thread'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

/** An email's own text, with the earlier messages it quotes folded under "Show quoted text". */
function EmailBody({ body }: { body?: string | null }) {
  if (!body) return <p>No plain text body available.</p>
  const { main, quoted } = splitQuoted(body)
  return (
    <>
      <p>{main}</p>
      {quoted && (
        <details className="communication-quoted">
          <summary>Show quoted text</summary>
          <p>{quoted}</p>
        </details>
      )}
    </>
  )
}
