import { useState } from 'react'
import { CloudUpload, Paperclip } from 'lucide-react'
import { requestJson } from '../../shared/http'
import { fileSize, request, type DriveOptions, type DriveTarget, type Message } from './workHubTypes'

/** Gmail attachments are fetched from Gmail when clicked; the app never stores the file. */
export default function AttachmentList({ message, drive }: { message: Message; drive?: DriveOptions }) {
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
      const result = await request<{ targets: DriveTarget[] }>(
        `/api/communications/${encodeURIComponent(message.id)}/drive-targets`,
      )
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
      const result = await requestJson<{ code?: string; error?: string; file?: { url?: string } }>(
        `/api/communications/${encodeURIComponent(message.id)}/attachments/${index}/drive`,
        {
          body: { taskId: chosen.id },
          acceptCodes: ['ALREADY_SAVED'],
          fallback: 'Could not save this attachment to Google Drive.',
        },
      )
      const where = chosen.kind === 'Subtask' ? `subtask “${chosen.title}”` : `task “${chosen.title}”`
      const url = result.file?.url
      if (url) setSaved(previous => ({ ...previous, [index]: { url, where } }))
      setPicking(null)
      if (result.code === 'ALREADY_SAVED') {
        setDriveNote(result.error || 'This attachment is already in Google Drive.')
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
