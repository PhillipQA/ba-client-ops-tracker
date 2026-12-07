// Work Hub's shared shapes and its request helper, used by the Work Hub screen and its parts.
import { requestJson, type HttpMethod } from '../../shared/http'
import type { UnreadSource } from './unreadCount'

export type Message = {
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
export const isUnread = (item: Message) => item.source !== 'Manual' && item.read_at === null
export const unreadKey = (item: Message) => (item.source === 'Gmail' ? 'gmail' : 'discord') as UnreadSource
// Older Gmail rows stored only file names; newer rows also carry part id, type and size.
export type Attachment = string | { name: string; partId?: string; mimeType?: string; size?: number }
export type Settings = {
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
export type Label = { id: string; name: string }
export type ViewPreferences = { layout: 'cards' | 'rows'; pageSize: 5 | 10 | 15 }
export function readView(key: string): ViewPreferences {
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
export function fileSize(bytes?: number) {
  if (!bytes || bytes < 0) return ''
  return bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`
}
export type DriveTarget = {
  id: string
  title: string
  kind: 'Task' | 'Subtask'
  parentTaskId?: string
  clientName: string
  projectName: string
}
export type DriveOptions = { available: boolean; onSaved: () => Promise<void> }
export class CommunicationRequestError extends Error {
  constructor(
    message: string,
    public code?: string,
  ) {
    super(message)
  }
}
/** What the Work Hub API answers. */
export type DriveStatus = { available?: boolean }
export type SendStatus = { canSend?: boolean }
export type PermissionPage = { url: string }
export type LabelList = { labels: Label[] }
export type LinkTaskResult = {
  linkedTaskId?: string | null
  linkedTaskIds?: string[]
  /** Trackers the linked work is on (empty after an unlink). */
  trackers?: { id: string; name: string }[]
}
export type CreateTaskResult = {
  task: { id: string; title: string; parentTaskId?: string | null }
  /** Saved, with something to tell the person (e.g. the Drive copy failed). */
  warning?: string
}
export type MessagePage = { items?: Message[]; total?: number }

/** A Work Hub API request. Say what the answer looks like with T; without it the answer has to be checked first. */
export const request = <T = unknown>(url: string, method = 'GET', body?: unknown, signal?: AbortSignal) =>
  requestJson<T>(url, {
    method: method as HttpMethod,
    body,
    signal,
    fallback: 'Communication request failed.',
    error: (message, _status, data) => new CommunicationRequestError(message, data.code),
  })
