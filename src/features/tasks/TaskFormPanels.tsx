// Task forms: the comment trail, the task's Drive files and the subtask evidence panel.
import { useEmailEnabled } from '../email/EmailComposer'
import { emailWorkFile } from '../email/replyAll'
import { type TaskCommentMutationResult, addTaskComment } from './taskComments'
import {
  TASK_EVIDENCE_MAX_BYTES,
  type TaskEvidenceMutationResult,
  deleteTaskEvidence,
  taskEvidenceUrl,
  uploadTaskEvidence,
} from './taskEvidence'
import type { TaskEvidence, WorkItem } from '../../shared/types'
import { HardDrive, MessageSquareText, Paperclip, Trash2, Upload } from 'lucide-react'
import { type ClipboardEvent, useEffect, useRef, useState } from 'react'

export function WorkCommentTrail({
  item,
  onMutation,
}: {
  item: WorkItem
  onMutation: (result: TaskCommentMutationResult) => void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [pageSize, setPageSize] = useState<2 | 3 | 5>(3)
  const [page, setPage] = useState(1)
  const comments = [...(item.comments || [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const totalPages = Math.max(1, Math.ceil(comments.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const pageStart = (currentPage - 1) * pageSize
  const visibleComments = comments.slice(pageStart, pageStart + pageSize)
  useEffect(() => setPage(1), [item.id])
  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])
  const submitComment = async () => {
    const trimmed = text.trim()
    if (!trimmed || busy) return
    setBusy(true)
    setMessage('')
    try {
      const result = await addTaskComment(item.id, trimmed)
      onMutation(result)
      setText('')
      setPage(1)
      setMessage('Comment added.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Comment could not be saved.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="subtask-comment-trail span-2">
      <div className="subtask-comment-heading">
        <div>
          <strong>
            <MessageSquareText size={15} /> Activity comments
          </strong>
          <span>User notes and permanent System follow-up entries.</span>
        </div>
        <span className="count-pill">{comments.length}</span>
      </div>
      <div className="task-comment-composer">
        <textarea
          value={text}
          maxLength={2000}
          rows={2}
          placeholder="Add a comment for the assignee or team…"
          onChange={event => setText(event.target.value)}
        />
        <button
          className="secondary"
          type="button"
          disabled={!text.trim() || busy}
          onClick={() => void submitComment()}
        >
          {busy ? 'Adding…' : 'Add comment'}
        </button>
      </div>
      {message && (
        <div className={`task-comment-message${message === 'Comment added.' ? ' success' : ''}`}>{message}</div>
      )}
      {comments.length ? (
        <>
          <div className="subtask-comment-list">
            {visibleComments.map(comment => (
              <article key={comment.id} className="subtask-comment-entry">
                <div>
                  <span className={comment.kind === 'System' ? 'system-comment-badge' : 'user-comment-badge'}>
                    {comment.kind === 'System' ? 'System' : comment.createdByName || 'User'}
                  </span>
                  <time>{evidenceDate(comment.createdAt)}</time>
                </div>
                <p>{comment.text}</p>
              </article>
            ))}
          </div>
          <div className="task-comment-pagination">
            <span>
              {pageStart + 1}–{Math.min(pageStart + pageSize, comments.length)} of {comments.length}
            </span>
            <label>
              Show
              <select
                value={pageSize}
                onChange={event => {
                  setPageSize(Number(event.target.value) as 2 | 3 | 5)
                  setPage(1)
                }}
              >
                <option value={2}>2</option>
                <option value={3}>3</option>
                <option value={5}>5</option>
              </select>
            </label>
            <div className="task-comment-page-buttons">
              <button
                type="button"
                className="secondary compact"
                disabled={currentPage <= 1}
                onClick={() => setPage(value => Math.max(1, value - 1))}
              >
                Previous
              </button>
              <span>
                Page {currentPage} of {totalPages}
              </span>
              <button
                type="button"
                className="secondary compact"
                disabled={currentPage >= totalPages}
                onClick={() => setPage(value => Math.min(totalPages, value + 1))}
              >
                Next
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="subtask-comment-empty">No comments yet.</div>
      )}
    </section>
  )
}
export function evidenceSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Unknown size'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
export function evidenceDate(value: string) {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleString() : 'Uploaded'
}
/** Gmail attachments saved to the team Google Drive from Work Hub. Links only; the files live in Drive. */
export function TaskDriveFiles({ item }: { item: WorkItem }) {
  const canEmail = useEmailEnabled()
  const [emailing, setEmailing] = useState('')
  const files = (item.driveFiles || []).filter(
    file => file && file.id && file.name && /^https:\/\/drive\.google\.com\//.test(String(file.url || '')),
  )
  if (!files.length) return null
  return (
    <section className="subtask-evidence-panel span-2 task-drive-files">
      <div className="subtask-evidence-heading">
        <div>
          <strong>
            <HardDrive size={15} /> Saved to Google Drive
          </strong>
          <span>
            Email attachments and documents filed in the team Drive under this {item.parentTaskId ? 'subtask' : 'task'}
            ’s folder.
          </span>
        </div>
        <span className="count-pill">{files.length}</span>
      </div>
      <div className="subtask-evidence-list">
        {files.map(file => (
          <div className="subtask-evidence-item" key={file.id}>
            <div className="subtask-evidence-file">
              <Paperclip size={15} />
              <div>
                <strong title={file.name}>{file.name}</strong>
                <span>
                  {file.size ? `${evidenceSize(file.size)} · ` : ''}
                  {evidenceDate(file.savedAt)}
                  {file.savedByName ? ` · ${file.savedByName}` : ''}
                </span>
              </div>
            </div>
            <div className="subtask-evidence-actions">
              <a className="secondary compact" href={file.url} target="_blank" rel="noopener noreferrer">
                Open in Drive
              </a>
              {canEmail && (
                <button
                  type="button"
                  className="secondary compact"
                  title="Reply all on this work’s linked email with this file (a new email if none is linked)"
                  disabled={emailing === file.id}
                  onClick={async () => {
                    setEmailing(file.id)
                    try {
                      await emailWorkFile({
                        taskIds: [item.id],
                        driveFiles: [{ taskId: item.id, fileId: file.id, name: file.name, size: file.size || 0 }],
                        subject: file.name.replace(/\.[^.]+$/, ''),
                      })
                    } finally {
                      setEmailing('')
                    }
                  }}
                >
                  {emailing === file.id ? 'Opening…' : 'Email'}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
export function SubtaskEvidencePanel({
  item,
  onMutation,
}: {
  item: WorkItem
  onMutation: (result: TaskEvidenceMutationResult) => void
}) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const evidence = item.evidence || []

  const uploadFiles = async (files: File[]) => {
    if (!files.length || busy) return
    const oversized = files.find(file => file.size > TASK_EVIDENCE_MAX_BYTES)
    if (oversized) {
      setMessage(`${oversized.name} is larger than the 10 MB evidence limit.`)
      return
    }
    setBusy(true)
    setMessage('')
    try {
      let uploaded = 0
      for (const file of files) {
        const result = await uploadTaskEvidence(item.id, file)
        onMutation(result)
        uploaded += 1
      }
      setMessage(`${uploaded} evidence file${uploaded === 1 ? '' : 's'} uploaded.`)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not upload evidence.')
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const removeEvidence = async (entry: TaskEvidence) => {
    const where = item.parentTaskId ? 'subtask' : 'task'
    const drive = entry.driveFileId ? ' Its copy in Google Drive goes to the Drive trash.' : ''
    if (busy || !window.confirm(`Remove evidence "${entry.fileName}" from this ${where}?${drive}`)) return
    setBusy(true)
    setMessage('')
    try {
      const result = await deleteTaskEvidence(item.id, entry.id)
      onMutation(result)
      setMessage('Evidence removed.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not remove evidence.')
    } finally {
      setBusy(false)
    }
  }

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(event.clipboardData.files || [])
    const images = files.filter(file => file.type.startsWith('image/'))
    if (!images.length) return
    event.preventDefault()
    const stamped = images.map((file, index) => {
      if (file.name && file.name !== 'image.png') return file
      const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/webp' ? 'webp' : 'png'
      return new File(
        [file],
        `screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}${index ? `-${index + 1}` : ''}.${extension}`,
        { type: file.type },
      )
    })
    void uploadFiles(stamped)
  }

  return (
    <section className="subtask-evidence-panel span-2">
      <div className="subtask-evidence-heading">
        <div>
          <strong>
            <Paperclip size={15} /> Activity evidence
          </strong>
          <span>
            Attach a file, drag and drop, or paste a screenshot with Ctrl+V. Files are saved in the team Google Drive,
            in this {item.parentTaskId ? 'subtask' : 'task'}’s folder (in the app’s database when Drive is not
            connected).
          </span>
        </div>
        <span className="count-pill">{evidence.length}</span>
      </div>
      <div
        className={`subtask-evidence-dropzone ${busy ? 'is-busy' : ''}`}
        tabIndex={0}
        onPaste={handlePaste}
        onDragOver={event => {
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
        }}
        onDrop={event => {
          event.preventDefault()
          void uploadFiles(Array.from(event.dataTransfer.files || []))
        }}
      >
        <Upload size={20} />
        <div>
          <b>{busy ? 'Uploading evidence…' : 'Drop evidence here or paste a screenshot'}</b>
          <span>Images, PDF, Office files, TXT/CSV or ZIP · maximum 10 MB each</span>
        </div>
        <button type="button" className="secondary compact" disabled={busy} onClick={() => inputRef.current?.click()}>
          Choose files
        </button>
        <input
          ref={inputRef}
          className="evidence-file-input"
          type="file"
          multiple
          disabled={busy}
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,application/pdf,text/plain,text/csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip"
          onChange={event => void uploadFiles(Array.from(event.target.files || []))}
        />
      </div>
      {message && <div className="subtask-evidence-message">{message}</div>}
      {evidence.length > 0 && (
        <div className="subtask-evidence-list">
          {evidence.map(entry => (
            <div className="subtask-evidence-item" key={entry.id}>
              <div className="subtask-evidence-file">
                <Paperclip size={15} />
                <div>
                  <strong>{entry.fileName}</strong>
                  <span>
                    {entry.kind} · {evidenceSize(entry.fileSize)} · {evidenceDate(entry.uploadedAt)}
                    {entry.uploadedByName ? ` · ${entry.uploadedByName}` : ''}
                    {entry.driveFileId ? ' · Google Drive' : ''}
                  </span>
                </div>
              </div>
              <div className="subtask-evidence-actions">
                <a
                  className="secondary compact"
                  href={taskEvidenceUrl(item.id, entry)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open
                </a>
                {entry.driveUrl && (
                  <a
                    className="secondary compact"
                    href={entry.driveUrl}
                    target="_blank"
                    rel="noreferrer"
                    title="Open in Google Drive (needs access to the team Drive)"
                  >
                    Drive
                  </a>
                )}
                <button
                  type="button"
                  className="icon-button danger-button"
                  title="Remove evidence"
                  disabled={busy}
                  onClick={() => void removeEvidence(entry)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
