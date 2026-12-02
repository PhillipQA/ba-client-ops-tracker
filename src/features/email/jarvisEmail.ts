// Jarvis in the email window: what it can be asked to do, and the checks on what goes in and comes back.
// Pure, shared by the browser and the server, so both agree on the actions and the limits.

export const JARVIS_EMAIL_ACTIONS = [
  { id: 'write', label: 'Draft it', hint: 'Write the email from your note' },
  { id: 'polish', label: 'Polish', hint: 'Polite and professional, same message' },
  { id: 'shorter', label: 'Shorter', hint: 'Cut it down, keep every fact' },
  { id: 'formal', label: 'More formal', hint: 'For clients and management' },
  { id: 'friendly', label: 'Friendlier', hint: 'Warmer, still professional' },
  { id: 'grammar', label: 'Fix grammar', hint: 'Spelling and grammar only' },
  { id: 'english', label: 'In English', hint: 'Taglish or Filipino to clear English' },
] as const

export type JarvisEmailAction = (typeof JARVIS_EMAIL_ACTIONS)[number]['id']

export const JARVIS_EMAIL_LIMITS = { note: 2000, subject: 300, message: 12000, to: 1000, tasks: 10 } as const

export type JarvisEmailRequest = {
  action: JarvisEmailAction
  /** What the person typed in the Jarvis bar: what the email is about, or how to change it. */
  note: string
  subject: string
  /** The message as it stands, without the signature. */
  message: string
  to: string
  taskIds: string[]
  /** The email being answered (one of the person's own), so the reply fits the conversation. */
  replyToId?: string
}

const ACTION_IDS = new Set<string>(JARVIS_EMAIL_ACTIONS.map(action => action.id))
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')

/** A request from the browser, cleaned; or an error to show. */
export function cleanJarvisEmailRequest(value: unknown): { request: JarvisEmailRequest } | { error: string } {
  const body = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const action =
    typeof body.action === 'string' && ACTION_IDS.has(body.action) ? (body.action as JarvisEmailAction) : 'write'
  const request: JarvisEmailRequest = {
    action,
    note: text(body.note, JARVIS_EMAIL_LIMITS.note).trim(),
    subject: text(body.subject, JARVIS_EMAIL_LIMITS.subject).trim(),
    message: text(body.message, JARVIS_EMAIL_LIMITS.message),
    to: text(body.to, JARVIS_EMAIL_LIMITS.to).trim(),
    taskIds: (Array.isArray(body.taskIds) ? body.taskIds : [])
      .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128)
      .slice(0, JARVIS_EMAIL_LIMITS.tasks),
  }
  const replyToId = text(body.replyToId, 128).trim()
  if (replyToId) request.replyToId = replyToId
  if (action === 'write' && !request.note && !request.message.trim() && !request.replyToId)
    return { error: 'Tell Jarvis what the email is about.' }
  if (action !== 'write' && !request.message.trim())
    return { error: 'Write the message first, then ask Jarvis to change it.' }
  return { request }
}

/**
 * Jarvis's answer, made safe for the composer: plain text only, within the limits. The subject is kept as it was
 * when Jarvis returns none. Nothing when the answer has no message.
 */
export function cleanJarvisEmailDraft(value: unknown, current: { subject: string }) {
  const body = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const plain = (input: unknown) =>
    String(typeof input === 'string' ? input : '')
      .replace(/\r\n?/g, '\n')
      // Plain-text email: no Markdown emphasis or headings.
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
  const message = plain(body.body ?? body.message)
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, JARVIS_EMAIL_LIMITS.message)
  if (!message) return undefined
  const subject =
    plain(body.subject).replace(/\s+/g, ' ').trim().slice(0, JARVIS_EMAIL_LIMITS.subject) || current.subject
  return { subject, message }
}
