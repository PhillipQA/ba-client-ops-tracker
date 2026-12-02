import { Sparkles, Undo2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { requestJson } from '../../shared/http'
import {
  JARVIS_EMAIL_ACTIONS,
  JARVIS_EMAIL_LIMITS,
  type JarvisEmailAction,
  type JarvisEmailRequest,
} from './jarvisEmail'

type Draft = { subject: string; message: string }

/** Asks Jarvis to write or change the email. Nothing is sent: the result goes into the composer for review. */
export async function askJarvisForEmail(request: JarvisEmailRequest, signal?: AbortSignal): Promise<Draft> {
  return requestJson<Draft>('/api/assistant/email-draft', { body: request, signal })
}

/**
 * Jarvis in the email window: a slim bar that folds out under the subject. The person types what the email is about
 * (or how to change it) and Jarvis fills in Subject and Message. The bar stays open so they can keep refining
 * (Shorter, More formal…), and Undo puts back what was there before.
 */
export function JarvisEmailBar({
  current,
  to,
  taskIds,
  replyToId,
  onApply,
  onClose,
}: {
  current: Draft
  to: string
  taskIds: string[]
  replyToId?: string
  onApply: (draft: Draft) => void
  onClose: () => void
}) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<JarvisEmailAction | ''>('')
  const [error, setError] = useState('')
  // What the email said before Jarvis last changed it, for Undo.
  const [before, setBefore] = useState<Draft | undefined>(undefined)
  const pending = useRef<AbortController | undefined>(undefined)
  const noteRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    noteRef.current?.focus()
    return () => pending.current?.abort()
  }, [])

  const hasMessage = current.message.trim() !== ''

  async function run(action: JarvisEmailAction) {
    if (busy) return
    setError('')
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setBusy(action)
    try {
      const draft = await askJarvisForEmail(
        { action, note: note.trim(), subject: current.subject, message: current.message, to, taskIds, replyToId },
        controller.signal,
      )
      if (controller.signal.aborted) return
      setBefore(current)
      onApply(draft)
    } catch (failure) {
      if (controller.signal.aborted) return
      setError(failure instanceof Error && failure.message ? failure.message : 'Jarvis could not write the email.')
    } finally {
      if (pending.current === controller) {
        pending.current = undefined
        setBusy('')
      }
    }
  }

  const write = JARVIS_EMAIL_ACTIONS[0]
  const changes = JARVIS_EMAIL_ACTIONS.slice(1)

  return (
    <section className="jarvis-email" aria-label="Jarvis" aria-busy={busy !== ''}>
      <header className="jarvis-email-head">
        <span className="jarvis-email-title">
          <Sparkles size={15} aria-hidden="true" /> Jarvis
        </span>
        <button
          type="button"
          className="jarvis-email-close"
          aria-label="Close Jarvis"
          title="Close Jarvis"
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      <textarea
        aria-label="What should the email say?"
        ref={noteRef}
        rows={2}
        value={note}
        maxLength={JARVIS_EMAIL_LIMITS.note}
        placeholder={
          hasMessage
            ? 'Optional: what to change (e.g. mention the Friday deadline)'
            : replyToId
              ? 'What should the reply say? (e.g. confirm we can do Thursday, ask for the store list)'
              : 'What is the email about? (e.g. remind Ana the POS reset is due Friday). Taglish is fine.'
        }
        onChange={event => setNote(event.target.value)}
        onKeyDown={event => {
          // Ctrl/Cmd + Enter drafts, like sending from a chat box; Escape folds the bar away.
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            void run('write')
          } else if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          }
        }}
      />
      <div className="jarvis-email-actions">
        <span className="jarvis-email-chips" role="group" aria-label="Change the message">
          {changes.map(action => (
            <button
              key={action.id}
              type="button"
              className="secondary compact"
              title={hasMessage ? action.hint : 'Write the message first'}
              disabled={busy !== '' || !hasMessage}
              onClick={() => void run(action.id)}
            >
              {busy === action.id ? 'Working…' : action.label}
            </button>
          ))}
        </span>
        <button
          type="button"
          className="primary compact"
          title={write.hint}
          disabled={busy !== '' || (!note.trim() && !hasMessage && !replyToId)}
          onClick={() => void run('write')}
        >
          <Sparkles size={14} aria-hidden="true" /> {busy === 'write' ? 'Writing…' : write.label}
        </button>
      </div>
      {error && (
        <p role="alert" className="email-error">
          {error}
        </p>
      )}
      {before && !busy && (
        <p className="jarvis-email-done" role="status">
          Jarvis updated the email. Check it before sending.
          <button
            type="button"
            className="email-copies-toggle"
            onClick={() => {
              onApply(before)
              setBefore(undefined)
            }}
          >
            <Undo2 size={13} aria-hidden="true" /> Undo
          </button>
        </p>
      )}
    </section>
  )
}
