// DocHub: one document as a card, tile or row, and its details.
import { useId, useRef, useState } from 'react'
import { Ban, Bell, CloudUpload, ExternalLink, Mail, RefreshCw, Trash2, UserRound, X } from 'lucide-react'
import {
  canNotifyDocHubSigner,
  canRemoveDocHub,
  canVoidDocHub,
  dochubRequest,
  docHubGuidance,
  docHubLabels,
  isDocHubSignerSigned,
  type DocHubDocument,
  type DocHubSigner,
} from './dochub'
import { useDocumentDrive } from './documentDrive'
import { useEmailEnabled } from '../email/EmailComposer'
import { emailWorkFile } from '../email/replyAll'
import { useModalDialog } from '../../shared/ui/useModalDialog'
import { confirmRemove, updated, dateTime } from './docHubFormat'

export function DocHubCard({
  doc,
  refresh,
  busy = false,
  onRemoved,
}: {
  doc: DocHubDocument
  refresh: () => Promise<void>
  busy?: boolean
  /** Where the card sits in a list it can leave: shows Remove from tracker. */
  onRemoved?: (message: string) => void
}) {
  const [actionBusy, setActionBusy] = useState<'' | 'void' | 'remove'>(''),
    [actionError, setActionError] = useState(''),
    [actionMessage, setActionMessage] = useState('')
  const voidRequest = async () => {
    if (
      actionBusy ||
      !window.confirm(
        `Void the signature request for “${doc.title}”? Signatories who have not signed yet will no longer be able to sign it. This can’t be undone.`,
      )
    )
      return
    setActionBusy('void')
    setActionError('')
    setActionMessage('')
    try {
      const result = await dochubRequest(`/api/dochub/documents/${doc.id}/void`, 'POST')
      setActionMessage(result.message || 'Signature request voided.')
      await refresh()
      updated()
    } catch (e) {
      setActionError((e as Error).message)
    } finally {
      setActionBusy('')
    }
  }
  const remove = async () => {
    if (!onRemoved || actionBusy || !confirmRemove(doc)) return
    setActionBusy('remove')
    setActionError('')
    setActionMessage('')
    try {
      const result = await dochubRequest(`/api/dochub/documents/${doc.id}`, 'DELETE')
      updated()
      onRemoved(result.message || 'Removed from the tracker.')
    } catch (e) {
      setActionError((e as Error).message)
      setActionBusy('')
    }
  }
  const [recoverId, setRecoverId] = useState(''),
    [recoverError, setRecoverError] = useState(''),
    [recoverBusy, setRecoverBusy] = useState(false)
  const [notifyBusy, setNotifyBusy] = useState(''),
    [notifyError, setNotifyError] = useState(''),
    [notifyMessage, setNotifyMessage] = useState('')
  const signers = doc.signers.filter(s => !s.removed),
    signed = signers.filter(isDocHubSignerSigned).length
  const guidance = docHubGuidance(doc)
  // Signed documents are filed to Google Drive automatically; this button files older ones or retries a failed save.
  const driveReady = useDocumentDrive(doc.status === 'COMPLETED' && !doc.driveFile)
  // The signed PDF can be emailed once it is saved on the linked task, because that is where the tracker finds it.
  const canEmail = useEmailEnabled() && doc.status === 'COMPLETED' && Boolean(doc.driveFile?.id && doc.taskId)
  const [driveBusy, setDriveBusy] = useState(false),
    [driveError, setDriveError] = useState(''),
    [emailing, setEmailing] = useState(false)
  const saveToDrive = async () => {
    if (driveBusy) return
    setDriveBusy(true)
    setDriveError('')
    try {
      await dochubRequest(`/api/dochub/documents/${doc.id}/drive`, 'POST')
      await refresh()
      updated()
    } catch (e) {
      setDriveError((e as Error).message)
    } finally {
      setDriveBusy(false)
    }
  }
  const notify = async (signer: DocHubSigner) => {
    if (!signer.id || !canNotifyDocHubSigner(doc.status, signer) || notifyBusy) return
    setNotifyBusy(signer.id)
    setNotifyError('')
    setNotifyMessage('')
    try {
      const result = await dochubRequest(
        `/api/dochub/documents/${doc.id}/signers/${encodeURIComponent(signer.id)}/notify`,
        'POST',
      )
      setNotifyMessage(result.message || `Notification sent to ${signer.name}.`)
      await refresh()
      updated()
    } catch (e) {
      setNotifyError((e as Error).message)
    } finally {
      setNotifyBusy('')
    }
  }
  return (
    <article className={`dochub-card${doc.status === 'COMPLETED' ? ' complete' : ''}`}>
      <div className="dochub-card-head">
        <div>
          <strong>{doc.title}</strong>
          <span>{docHubLabels[doc.status] || doc.status}</span>
        </div>
        <span className="count-pill">
          {signed}/{signers.length} signed
        </span>
      </div>
      {doc.createdByName && (
        <div className="dochub-created-by">
          <UserRound size={14} />
          <span>
            Created by <strong>{doc.createdByName}</strong> · {dateTime(doc.createdAt)}
          </span>
        </div>
      )}
      {doc.error && (
        <p className="dochub-error" role="alert">
          {doc.error}
        </p>
      )}
      {guidance && <p className="dochub-guidance">{guidance}</p>}
      <div className="dochub-actions">
        {doc.documentUrl && doc.status !== 'MISSING' && (
          <a className="secondary" href={doc.documentUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={15} /> Open in DocHub
          </a>
        )}
        <button type="button" className="secondary" disabled={busy} onClick={() => void refresh()}>
          <RefreshCw size={15} />
          {busy ? 'Refreshing…' : 'Refresh status'}
        </button>
        {doc.status === 'COMPLETED' && (
          <a
            className="secondary"
            href={`/api/dochub/documents/${doc.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
          >
            View signed PDF
          </a>
        )}
        {doc.driveFile?.url && (
          <a className="secondary" href={doc.driveFile.url} target="_blank" rel="noopener noreferrer">
            <CloudUpload size={15} /> Open in Google Drive
          </a>
        )}
        {canEmail && (
          <button
            type="button"
            className="secondary"
            title="Reply all on this work’s linked email with the signed PDF (a new email if none is linked)"
            disabled={emailing}
            onClick={async () => {
              setEmailing(true)
              try {
                await emailWorkFile({
                  taskIds: [doc.taskId as string],
                  driveFiles: [
                    { taskId: doc.taskId as string, fileId: doc.driveFile!.id, name: doc.driveFile!.name, size: 0 },
                  ],
                  subject: `Signed ${doc.title}`,
                })
              } finally {
                setEmailing(false)
              }
            }}
          >
            <Mail size={15} /> {emailing ? 'Opening…' : 'Email signed PDF'}
          </button>
        )}
        {doc.status === 'COMPLETED' && !doc.driveFile && driveReady && (
          <button type="button" className="secondary" disabled={busy || driveBusy} onClick={() => void saveToDrive()}>
            <CloudUpload size={15} />
            {driveBusy ? 'Saving…' : doc.driveError ? 'Retry saving to Google Drive' : 'Save to Google Drive'}
          </button>
        )}
        {canVoidDocHub(doc) && (
          <button
            type="button"
            className="secondary danger-button"
            title="Cancel this signature request in DocHub so no one can sign it any more"
            disabled={busy || Boolean(actionBusy)}
            onClick={() => void voidRequest()}
          >
            <Ban size={15} />
            {actionBusy === 'void' ? 'Voiding…' : 'Void request'}
          </button>
        )}
        {onRemoved && canRemoveDocHub(doc.status) && (
          <button
            type="button"
            className="secondary danger-button"
            title="Take this document off the tracker"
            disabled={busy || Boolean(actionBusy)}
            onClick={() => void remove()}
          >
            <Trash2 size={15} />
            {actionBusy === 'remove' ? 'Removing…' : 'Remove from tracker'}
          </button>
        )}
      </div>
      {actionError && (
        <p className="dochub-error" role="alert">
          {actionError}
        </p>
      )}
      {actionMessage && (
        <p className="dochub-notify-success" role="status">
          {actionMessage}
        </p>
      )}
      {doc.driveFile?.path && <p className="dochub-guidance">Signed PDF saved to Google Drive: {doc.driveFile.path}</p>}
      {doc.driveNote && !doc.driveFile && <p className="dochub-guidance">{doc.driveNote}</p>}
      {doc.driveError && !doc.driveFile && (
        <p className="dochub-error" role="alert">
          {doc.driveError}
        </p>
      )}
      {driveError && (
        <p className="dochub-error" role="alert">
          {driveError}
        </p>
      )}
      <small>
        Last checked: {dateTime(doc.checkedAt)}
        {doc.followUpDate ? ` · Follow-up: ${doc.followUpDate}` : ''}
      </small>
      <details>
        <summary>Signatories and activity</summary>
        <ul className="dochub-signers">
          {signers.map((s, i) => {
            const signerSigned = isDocHubSignerSigned(s),
              canNotify = canNotifyDocHubSigner(doc.status, s),
              sending = notifyBusy === s.id
            return (
              <li key={s.id || i}>
                <strong>{s.name}</strong>
                <span>{s.email}</span>
                <span>
                  {signerSigned ? 'Signed' : s.viewedAt ? 'Viewed' : s.status || 'Prepared'}
                  {s.signedAt ? ` · ${dateTime(s.signedAt)}` : ''}
                </span>
                <button
                  type="button"
                  className="secondary compact dochub-notify"
                  disabled={busy || Boolean(notifyBusy) || !canNotify}
                  title={
                    signerSigned
                      ? 'This signatory has already signed.'
                      : !canNotify
                        ? 'Notifications are available after the DocHub request has been sent.'
                        : 'Resend the DocHub signing invitation to this signatory.'
                  }
                  onClick={() => void notify(s)}
                >
                  <Bell size={13} />
                  {sending ? 'Sending…' : 'Send notification'}
                </button>
                {s.notificationSentAt && (
                  <small className="dochub-notify-meta">
                    Last notification: {dateTime(s.notificationSentAt)}
                    {s.notificationSentByName ? ` · ${s.notificationSentByName}` : ''}
                  </small>
                )}
              </li>
            )
          })}
        </ul>
        {notifyError && (
          <p className="dochub-error" role="alert">
            {notifyError}
          </p>
        )}
        {notifyMessage && (
          <p className="dochub-notify-success" role="status">
            {notifyMessage}
          </p>
        )}
        <ol className="dochub-timeline">
          {doc.events.map(e => (
            <li key={e.id}>
              <time>{dateTime(e.createdAt)}</time>
              {e.message}
            </li>
          ))}
        </ol>
      </details>
      {doc.status === 'REVIEW_REQUIRED' && !doc.documentId && (
        <div>
          <p>After confirming the matching file in DocHub, enter its document ID to resume this preparation.</p>
          <input
            aria-label="Existing DocHub document ID"
            value={recoverId}
            onChange={e => setRecoverId(e.target.value)}
          />
          <button
            type="button"
            className="secondary"
            disabled={!recoverId || recoverBusy}
            onClick={async () => {
              setRecoverBusy(true)
              try {
                await dochubRequest(`/api/dochub/documents/${doc.id}/recover`, 'POST', { documentId: recoverId })
                await refresh()
              } catch (e) {
                setRecoverError((e as Error).message)
              } finally {
                setRecoverBusy(false)
              }
            }}
          >
            Link existing document
          </button>
          {recoverError && <p role="alert">{recoverError}</p>}
        </div>
      )}
    </article>
  )
}
export function DocHubTile({
  doc,
  busy,
  onRefresh,
  onOpen,
  onRemove,
  archived,
}: {
  doc: DocHubDocument
  busy: boolean
  onRefresh: () => Promise<void>
  onOpen: () => void
  onRemove: () => Promise<void>
  archived: boolean
}) {
  const signers = doc.signers.filter(s => !s.removed),
    signed = signers.filter(s => s.signedAt || s.status === 'FINALIZED').length
  return (
    <article className={`dochub-tile${archived ? ' archived' : ''}`}>
      <div className="dochub-tile-head">
        <div>
          <span className="dochub-kind">{doc.kind}</span>
          <strong title={doc.title}>{doc.title}</strong>
        </div>
        <span className={`dochub-status${archived ? ' archived' : ''}`}>{docHubLabels[doc.status] || doc.status}</span>
      </div>
      <div className="dochub-tile-facts">
        <span>
          <UserRound size={13} />
          <b>{doc.createdByName || 'Unknown user'}</b>
        </span>
        <span>Created {dateTime(doc.createdAt)}</span>
        <span>
          Signatures{' '}
          <b>
            {signed}/{signers.length}
          </b>
        </span>
        {doc.followUpDate && (
          <span>
            Follow-up <b>{doc.followUpDate}</b>
          </span>
        )}
      </div>
      <div className="dochub-tile-actions">
        <button type="button" className="secondary compact" onClick={onOpen}>
          Details
        </button>
        {doc.documentUrl && doc.status !== 'MISSING' && (
          <a className="secondary compact" href={doc.documentUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} /> Open
          </a>
        )}
        {doc.status === 'MISSING' && (
          <button
            type="button"
            className="secondary compact danger-button"
            title="This document was deleted in DocHub. Take it off the tracker."
            disabled={busy}
            onClick={() => void onRemove()}
          >
            <Trash2 size={14} /> Remove
          </button>
        )}
        {!archived && (
          <button type="button" className="secondary compact" disabled={busy} onClick={() => void onRefresh()}>
            <RefreshCw size={14} className={busy ? 'dochub-spin' : ''} />
            {busy ? 'Refreshing' : 'Refresh'}
          </button>
        )}
        {doc.status === 'COMPLETED' && (
          <a
            className="secondary compact"
            href={`/api/dochub/documents/${doc.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Signed PDF
          </a>
        )}
      </div>
    </article>
  )
}
export function DocHubRow({
  doc,
  busy,
  onRefresh,
  onOpen,
  onRemove,
  archived,
}: {
  doc: DocHubDocument
  busy: boolean
  onRefresh: () => Promise<void>
  onOpen: () => void
  onRemove: () => Promise<void>
  archived: boolean
}) {
  const signers = doc.signers.filter(s => !s.removed),
    signed = signers.filter(s => s.signedAt || s.status === 'FINALIZED').length
  return (
    <article className={`dochub-row${archived ? ' archived' : ''}`}>
      <div className="dochub-row-document">
        <span className="dochub-kind">{doc.kind}</span>
        <button type="button" className="dochub-row-title" title={doc.title} onClick={onOpen}>
          {doc.title}
        </button>
        <small>
          {doc.createdByName || 'Unknown user'} · {dateTime(doc.createdAt)}
        </small>
      </div>
      <div className="dochub-row-status">
        <span className={`dochub-status${archived ? ' archived' : ''}`}>{docHubLabels[doc.status] || doc.status}</span>
      </div>
      <div className="dochub-row-signatures">
        <strong>
          {signed}/{signers.length}
        </strong>
        <small>Signed</small>
      </div>
      <div className="dochub-row-followup">
        <strong>{doc.followUpDate || '—'}</strong>
        <small>Follow-up</small>
      </div>
      <div className="dochub-tile-actions dochub-row-actions">
        <button type="button" className="secondary compact" onClick={onOpen}>
          Details
        </button>
        {doc.documentUrl && doc.status !== 'MISSING' && (
          <a className="secondary compact" href={doc.documentUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={14} /> Open
          </a>
        )}
        {doc.status === 'MISSING' && (
          <button
            type="button"
            className="secondary compact danger-button"
            title="This document was deleted in DocHub. Take it off the tracker."
            disabled={busy}
            onClick={() => void onRemove()}
          >
            <Trash2 size={14} /> Remove
          </button>
        )}
        {!archived && (
          <button type="button" className="secondary compact" disabled={busy} onClick={() => void onRefresh()}>
            <RefreshCw size={14} className={busy ? 'dochub-spin' : ''} />
            {busy ? 'Refreshing' : 'Refresh'}
          </button>
        )}
        {doc.status === 'COMPLETED' && (
          <a
            className="secondary compact"
            href={`/api/dochub/documents/${doc.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Signed PDF
          </a>
        )}
      </div>
    </article>
  )
}
export function DocHubDetails({
  doc,
  busy,
  refresh,
  onClose,
  onRemoved,
}: {
  doc: DocHubDocument
  busy: boolean
  refresh: () => Promise<void>
  onClose: () => void
  onRemoved: (message: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useModalDialog(dialog)
  return (
    <dialog
      ref={dialog}
      className="modal dochub-detail-modal"
      aria-labelledby={titleId}
      aria-modal="true"
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onMouseDown={event => {
        if (event.button !== 0 || event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        )
          onClose()
      }}
    >
      <div className="modal-head">
        <div>
          <h2 id={titleId}>Document details</h2>
          <p>
            {doc.kind} · {docHubLabels[doc.status] || doc.status}
          </p>
        </div>
        <button autoFocus className="icon-button" type="button" aria-label="Close document details" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      <div
        className="dochub-detail-body"
        tabIndex={0}
        role="region"
        aria-label="Document information and signing activity"
      >
        <DocHubCard doc={doc} busy={busy} refresh={refresh} onRemoved={onRemoved} />
      </div>
    </dialog>
  )
}
