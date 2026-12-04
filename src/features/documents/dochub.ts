export type DocHubSigner = {
  name: string
  email?: string
  label?: string
  id?: string
  status?: string
  viewedAt?: string
  signedAt?: string
  removed?: boolean
  roleId?: string
  notificationSentAt?: string
  notificationSentByName?: string
}
export type DocHubDocument = {
  id: string
  kind: string
  title: string
  taskId?: string
  clientId?: string
  projectId?: string
  status: string
  documentUrl?: string
  documentId?: string
  signRequestId?: string
  error?: string
  setupNote?: string
  createdAt: string
  createdBy?: string
  createdByName?: string
  updatedAt?: string
  checkedAt?: string
  followUpDate?: string
  signers: DocHubSigner[]
  events: { id: string; message: string; createdAt: string }[]
  driveFile?: { id: string; url: string; name: string; savedAt?: string; path?: string }
  driveNote?: string
  driveError?: string
}
export type DocHubLink = {
  id: string
  title: string
  status: string
  signed: number
  total: number
  documentUrl: string
}
export type GeneratedDocument = { fileData: string; fileName: string; mimeType: string }
export const docHubLabels: Record<string, string> = {
  UPLOAD_FAILED: 'Upload needs retry',
  UPLOADING: 'Uploading',
  IMPORTING: 'Converting to PDF',
  UPLOADED: 'Preparing recipients',
  PREPARING: 'Unsent draft · setup required',
  SETUP_REQUIRED: 'Unsent · setup required',
  READY_TO_REVIEW: 'Unsent · ready for review',
  SENT: 'Awaiting signatures',
  VIEWED: 'Viewed · awaiting signatures',
  PARTIALLY_SIGNED: 'Partially signed',
  DONE: 'Done',
  COMPLETE: 'Complete',
  COMPLETED: 'Signature complete',
  REJECTED: 'Rejected',
  VOID: 'Void',
  VOIDED: 'Voided',
  EXPIRED: 'Expired',
  BOUNCE: 'Email delivery failed',
  ERROR: 'Signing error',
  UNKNOWN: 'Status unavailable',
  REVIEW_REQUIRED: 'Import needs review',
  IMPORT_FAILED: 'Import failed',
  MISSING: 'Deleted in DocHub',
}

/** A sent request that is not fully signed: it can be voided from the tracker so no one can sign it any more. */
const VOIDABLE_STATUSES = ['SENT', 'VIEWED', 'PARTIALLY_SIGNED', 'BOUNCE', 'ERROR']
export function canVoidDocHub(doc: Pick<DocHubDocument, 'status' | 'signRequestId'>): boolean {
  return VOIDABLE_STATUSES.includes(String(doc.status || '').toUpperCase()) && Boolean(doc.signRequestId)
}
/**
 * Removing a document only takes it off the tracker. Kept: fully signed records, and requests still out for signature
 * (void those first, so nobody signs a document the tracker no longer follows). A request DocHub reports as an error
 * may not be voidable, so it can be removed too.
 */
const KEPT_STATUSES = ['SENT', 'VIEWED', 'PARTIALLY_SIGNED', 'BOUNCE', 'UNKNOWN', 'COMPLETED', 'COMPLETE', 'DONE']
export function canRemoveDocHub(status: string): boolean {
  return !KEPT_STATUSES.includes(String(status || '').toUpperCase())
}

export function isDocHubSignerSigned(signer: Pick<DocHubSigner, 'signedAt' | 'status'>): boolean {
  return Boolean(signer.signedAt || String(signer.status || '').toUpperCase() === 'FINALIZED')
}
export function canNotifyDocHubSigner(status: string, signer: DocHubSigner): boolean {
  return (
    ['SENT', 'VIEWED', 'PARTIALLY_SIGNED'].includes(String(status || '').toUpperCase()) &&
    Boolean(signer.id && signer.email && !signer.removed && !isDocHubSignerSigned(signer))
  )
}
export const isArchivedDocHubStatus = (status: string) =>
  ['DONE', 'COMPLETE', 'COMPLETED', 'VOID', 'VOIDED'].includes(String(status || '').toUpperCase())
const SEND_IN_DOCHUB =
  'Open DocHub to place a signature field for each signer, then press Send Request there. No invitations are sent until then.'
/** A draft the tracker made before December 2026: DocHub's Send Request fails on it ("Validation failed"). */
const STUCK_DRAFT =
  'This document has an unsent signing draft made by the tracker. If Send Request in DocHub fails with "Validation failed", delete that draft request in DocHub, then press Send Request again.'
export function docHubGuidance(doc: Pick<DocHubDocument, 'status' | 'setupNote'>): string {
  const status = doc.status.toUpperCase()
  if (status === 'PREPARING') return STUCK_DRAFT
  if (status === 'SETUP_REQUIRED') return doc.setupNote || SEND_IN_DOCHUB
  const messages: Record<string, string> = {
    MISSING: 'This document no longer exists in DocHub, so it can’t be signed. Remove it from the tracker.',
    VOIDED: 'The signature request was voided. Signatories can no longer sign it.',
    READY_TO_REVIEW: 'Signature fields are ready. Open DocHub and press Send Request.',
    SENT: 'The request has been sent. Waiting for the signatories to sign.',
    VIEWED: 'The document has been viewed. Remaining signatures are pending.',
    PARTIALLY_SIGNED:
      'Some signatories have signed. Remaining signatures are pending. Expand Signatories and activity to see their progress.',
    COMPLETED:
      'Signing is complete. You can open the signed PDF below. Linked tasks remain open until you choose to complete them.',
  }
  // Existing records may retain a setup note from before a request was sent.
  return messages[status] || ''
}
export async function dochubRequest(url: string, method = 'GET', body?: unknown, signal?: AbortSignal) {
  const response = await fetch(url, {
    signal,
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'DocHub request failed. Please retry.')
  return data
}
export function validateSigners(signers: DocHubSigner[]) {
  const active = signers.filter(s => s.name.trim() || s.email?.trim())
  if (!active.length || active.some(s => !s.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email?.trim() || '')))
    throw new Error(
      'Add a name and valid email for every signatory before preparing in DocHub. Leave unused signatories blank.',
    )
  if (new Set(active.map(s => s.email!.trim().toLowerCase())).size !== active.length)
    throw new Error('Use one signatory per email address.')
}
