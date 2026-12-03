// DocHub documents in Work Hub: the kinds, the dates given to work made from a document, and the list filters.
// Shared by the browser (to show the dates and filter the list) and the server (to set them). Pure: no React, no Node.
import { nextWorkingDay } from '../tasks/subtaskStart'

/** The kinds of document tracked in DocHub. "Other" is any uploaded document that is not a DRF or a sign-off. */
export const DOCHUB_KINDS = ['DRF', 'Sign-Off', 'Other'] as const
export type DocHubKind = (typeof DOCHUB_KINDS)[number]
export const docHubKindLabel: Record<DocHubKind, string> = { DRF: 'DRF', 'Sign-Off': 'Sign-off', Other: 'Other' }
export const isDocHubKind = (value: unknown): value is DocHubKind => DOCHUB_KINDS.includes(value as DocHubKind)

/** Upload: PDF, Word or Excel, up to 15 MB (DocHub's own limit for this account's imports). */
export const DOCHUB_UPLOAD_MAX_BYTES = 15 * 1024 * 1024
export const DOCHUB_UPLOAD_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
export const extensionOfFile = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '')

/** A first guess at the kind from the file name: "DRF" or "sign-off" in it, else Other. The person can change it. */
export function guessDocHubKind(fileName: string): DocHubKind {
  if (/(^|[^a-z])drf([^a-z]|$)/i.test(fileName)) return 'DRF'
  if (/sign[\s_-]?off/i.test(fileName)) return 'Sign-Off'
  return 'Other'
}
/** The title from a file name: the name without its extension, with dashes and underscores kept as typed. */
export const titleFromFileName = (fileName: string) =>
  fileName
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .trim()
    .slice(0, 180)

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string) {
  if (!DATE_KEY.test(from) || !DATE_KEY.test(to)) return 0
  const time = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10))
  return Math.round((time(to) - time(from)) / 86_400_000)
}
export function addDaysKey(day: string, count: number) {
  const date = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + count))
  return date.toISOString().slice(0, 10)
}

/**
 * Dates for a task or subtask made from a DocHub document. Both start today. One made while uploading is followed up
 * the next working day (Friday gives Monday); one made while tracking a document from DocHub gets no follow-up of its
 * own: the document's usual 3-day follow-up fills it once the document is out for signature.
 */
export function newWorkDates(today: string, from: 'upload' | 'track') {
  return { startDate: today, followUpDate: from === 'upload' ? nextWorkingDay(today) : '' }
}

/** Follow-up choices for an uploaded document: the next working day (the default) or in 3 days. */
export function uploadFollowUpChoices(today: string) {
  const next = nextWorkingDay(today),
    three = addDaysKey(today, 3)
  return [
    { id: 'next', days: daysBetween(today, next), date: next },
    { id: 'three', days: 3, date: three },
  ] as const
}

export type HubDoc = {
  id: string
  kind: string
  title: string
  status: string
  taskId?: string
  clientId?: string
  projectId?: string
  createdBy?: string
  createdByName?: string
  createdAt: string
  followUpDate?: string
  signers: {
    name?: string
    email?: string
    label?: string
    removed?: boolean
    signedAt?: string | null
    status?: string
  }[]
}
export type HubFilter<T extends HubDoc = HubDoc> = {
  view: 'active' | 'archive'
  search: string
  /** Only documents this person sent. */
  mineOnly: boolean
  clientId: string
  userId: string
  isArchived: (status: string) => boolean
  /** Names to search by: client, project and task titles. */
  names?: (doc: T) => (string | undefined)[]
}
/** The documents shown for the chosen folder, search, sender and client, newest first. */
export function filterHubDocs<T extends HubDoc>(docs: readonly T[], filter: HubFilter<T>): T[] {
  const term = filter.search.trim().toLowerCase()
  return docs
    .filter(doc => filter.isArchived(doc.status) === (filter.view === 'archive'))
    .filter(doc => !filter.mineOnly || String(doc.createdBy || '') === String(filter.userId))
    .filter(doc => !filter.clientId || doc.clientId === filter.clientId)
    .filter(
      doc =>
        !term ||
        [
          doc.title,
          doc.kind,
          doc.status,
          doc.createdByName,
          ...(filter.names?.(doc) || []),
          ...doc.signers.flatMap(signer => [signer.name, signer.email, signer.label]),
        ].some(value => value?.toLowerCase().includes(term)),
    )
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
}
/** Signed and total signers, leaving out signers removed in DocHub. */
export function signerCount(doc: Pick<HubDoc, 'signers'>) {
  const signers = (doc.signers || []).filter(signer => !signer.removed)
  return {
    signed: signers.filter(signer => signer.signedAt || signer.status === 'FINALIZED').length,
    total: signers.length,
  }
}
