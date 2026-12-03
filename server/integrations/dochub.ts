import rateLimit from 'express-rate-limit'
import express, { type Express, type Request, type Response, type RequestHandler } from 'express'
import { createHash, randomUUID } from 'node:crypto'
import PizZip from 'pizzip'
import { encryptSecret, decryptSecret, encryptionKey, IntegrationError } from './tenant-integrations'
import {
  apiClient,
  DocHubError,
  docHubId,
  docHubUrl,
  storageUrl,
  verifyDocHubWebhook,
  draftPacket,
  signingStatus,
} from './dochub-api'
import { archivedWorkReason, workContext, LifecycleError, isWorkDone } from '../../src/features/tasks/lifecycle'
import { canRemoveDocHub, canVoidDocHub } from '../../src/features/documents/dochub'
import { DOCHUB_KINDS, isDocHubKind, newWorkDates } from '../../src/features/documents/docHubWork'
import {
  findCommunicationTaskDuplicate,
  findSubtaskDuplicate,
  nextSubtaskOrder,
  subtaskParentProblem,
} from '../../src/features/work-hub/communicationTasks'
import { defaultWaitingOn } from '../../src/features/tasks/waitingOn'
import { dateKeyInTimeZone } from '../services/follow-up-rollover'
import type { DriveFiler } from './google-drive'
import { scopeFor } from '../../src/shared/access'
import { canCreateWork, visibleTask, visibleTaskIds } from '../services/visibility'
type Deps = {
  db: any
  requireAuth: RequestHandler
  requireTenant: RequestHandler
  organizationById: (id: string) => Promise<any>
  load: (id: string) => Promise<any>
  commit: (id: string, state: any, actor: any, reason: string, before: any, sync?: boolean) => Promise<any>
  request?: typeof fetch
  /** Set once Google Drive is wired; a fully signed PDF is then filed under its task. */
  driveFiler?: DriveFiler
  /** Saves a task made for a document with its work history, like the person's own save. Defaults to `commit`. */
  commitWork?: (id: string, state: any, actor: any, reason: string, before: any) => Promise<any>
  /** The first open task status. */
  openStatus?: (state: any) => string
  /** Today in the follow-up time zone (YYYY-MM-DD). */
  today?: () => string
}
// MISSING: DocHub no longer has the document (deleted there); scans stop checking it until someone refreshes it.
const terminal = new Set(['DONE', 'COMPLETE', 'COMPLETED', 'REJECTED', 'VOID', 'VOIDED', 'EXPIRED', 'MISSING'])
/** DocHub answered 404 for the document or its sign request: it was deleted in DocHub. */
class MissingInDocHub extends Error {}
const missingOn404 = (error: unknown): never => {
  if (error instanceof DocHubError && error.providerStatus === 404) throw new MissingInDocHub()
  throw error
}
/** DocHub answered 404 while looking a document up by its ID. */
const notFoundInDocHub = (error: unknown): never => {
  if (error instanceof DocHubError && error.providerStatus === 404)
    throw new DocHubError('That document was not found in DocHub. It may have been deleted there.', 404)
  throw error
}
const actorName = (actor: any) =>
  String(actor?.name || actor?.username || 'User')
    .trim()
    .slice(0, 120) || 'User'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const types: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}
const SIGNED_PDF_MAX_BYTES = 25 * 1024 * 1024
const DRIVE_MAX_ATTEMPTS = 6

export function signedPdfFileName(doc: any): string {
  const source = String(doc?.fileName || doc?.title || 'signed-document').trim()
  const baseName = (source.split(/[\\/]/).pop() || 'signed-document')
    .replace(/[<>:"|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/\.(?:docx|xlsx|pdf|zip)$/i, '')
    .replace(/[. ]+$/g, '')
    .slice(0, 170)
  return `${baseName || 'signed-document'}.pdf`
}

function signedPdfContentDisposition(fileName: string): string {
  const fallback = fileName
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/[\\"]/g, '_')
  const encoded = encodeURIComponent(fileName).replace(/'/g, '%27')
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`
}
export function validatePreparation(input: any) {
  if (!uuid.test(String(input?.id || ''))) throw new DocHubError('A valid preparation ID is required.')
  if (!isDocHubKind(input?.kind)) throw new DocHubError(`Choose a document type: ${DOCHUB_KINDS.join(', ')}.`)
  const fileName = String(input.fileName || '')
      .replace(/[\\/\r\n]/g, '_')
      .slice(0, 180),
    ext = fileName.split('.').pop()?.toLowerCase() || ''
  const encoded = String(input.fileData || '')
  if (!types[ext] || encoded.length > 21 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
    throw new DocHubError('Use a PDF, Word (.docx) or Excel (.xlsx) file up to 15 MB.')
  const bytes = Buffer.from(encoded, 'base64')
  if (!bytes.length || bytes.length > 15 * 1024 * 1024)
    throw new DocHubError('Document must be between 1 byte and 15 MB.')
  if (ext === 'pdf') {
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new DocHubError('Invalid PDF file.')
  } else {
    try {
      const zip = new PizZip(bytes)
      if (!zip.file('[Content_Types].xml') || !zip.file(ext === 'docx' ? 'word/document.xml' : 'xl/workbook.xml'))
        throw new Error()
    } catch {
      throw new DocHubError('Invalid Office document.')
    }
  }
  const signers = (Array.isArray(input.signers) ? input.signers : [])
    .filter((s: any) => String(s?.name || '').trim() || String(s?.email || '').trim())
    .map((s: any) => ({
      name: String(s.name || '')
        .trim()
        .slice(0, 100),
      email: String(s.email || '')
        .trim()
        .toLowerCase(),
      label: String(s.label || 'Signatory')
        .trim()
        .slice(0, 100),
    }))
  if (
    !signers.length ||
    signers.length > 12 ||
    signers.some((s: any) => !s.name || s.email.length > 254 || !email.test(s.email))
  )
    throw new DocHubError(
      'Enter a name and valid email for each signatory (up to 12). Leave unused slots completely blank.',
    )
  if (new Set(signers.map((s: any) => s.email)).size !== signers.length)
    throw new DocHubError('Use one signatory per email address.')
  const followUpDays = Number(input.followUpDays || 0)
  if (!Number.isInteger(followUpDays) || followUpDays < 0 || followUpDays > 90)
    throw new DocHubError('Follow-up must be from 0 to 90 days.')
  const title = String(input.title || fileName)
    .trim()
    .slice(0, 180)
  const fingerprint = createHash('sha256')
    .update(bytes)
    .update(
      JSON.stringify({
        signers,
        title,
        kind: input.kind,
        taskId: input.taskId || '',
        clientId: input.clientId || '',
        sequential: !!input.sequential,
        followUpDays,
      }),
    )
    .digest('hex')
  return {
    id: input.id,
    kind: input.kind,
    title,
    fileName,
    mimeType: types[ext],
    fileData: encoded,
    signers,
    sequential: !!input.sequential,
    followUpDays,
    taskId: String(input.taskId || ''),
    clientId: String(input.clientId || ''),
    fingerprint,
  }
}
function addEvent(doc: any, key: string, message: string, complete = false) {
  doc.events ||= []
  if (doc.events.some((e: any) => e.key === key)) return
  doc.events.push({ id: `dochub:${doc.id}:${key}`, key, message, createdAt: new Date().toISOString(), complete })
}
export function publicDocument(doc: any) {
  const { fileData: _file, uploadKey: _key, fingerprint: _fingerprint, ...safe } = doc
  return safe
}
export function applyDocumentToWorkspace(state: any, doc: any) {
  const task = (state.items || []).find((i: any) => i.id === doc.taskId)
  const events = doc.events || [],
    notifications = [...(state.notifications || [])]
  const completion = doc.completionNotified ? undefined : events.find((e: any) => e.complete)
  if (completion) {
    const recipients = (state.accounts || []).filter(
      (u: any) =>
        u.status === 'Active' &&
        u.role !== 'Viewer' &&
        (u.id === doc.createdBy || u.id === task?.assignedToUserId || u.role === 'Administrator'),
    )
    for (const u of recipients) {
      const dedupeKey = `dochub-complete:${doc.id}:${u.id}`
      if (!notifications.some((n: any) => n.dedupeKey === dedupeKey))
        notifications.unshift({
          id: randomUUID(),
          dedupeKey,
          recipientUserId: u.id,
          createdAt: completion.createdAt,
          type: 'signature_completed',
          scope: u.id === doc.createdBy || u.id === task?.assignedToUserId ? 'personal' : 'team',
          severity: 'success',
          title: 'Signature complete',
          message: `${doc.title} has been fully signed.`,
          taskId: task?.id,
          parentTaskId: task?.parentTaskId,
          clientId: doc.clientId || undefined,
          projectId: doc.projectId || undefined,
          documentId: doc.id,
          actorName: 'DocHub',
          actorUserId: 'system:dochub',
        })
    }
  }
  let items = state.items
  if (task) {
    const comments = [...(task.comments || [])]
    for (const e of events.filter((event: any) => !(doc.mirroredEventKeys || []).includes(event.key)))
      if (!comments.some((c: any) => c.id === e.id))
        comments.push({
          id: e.id,
          text: `${doc.title}: ${e.message}`,
          createdAt: e.createdAt,
          createdBy: 'system:dochub',
          createdByName: 'DocHub',
          kind: 'System',
          eventType: 'DOCHUB',
          documentId: doc.id,
        })
    const links = [
      ...(task.docHubDocuments || []).filter((d: any) => d.id !== doc.id),
      {
        id: doc.id,
        title: doc.title,
        status: doc.status,
        signed: doc.signers.filter((s: any) => !s.removed && (s.signedAt || s.status === 'FINALIZED')).length,
        total: doc.signers.filter((s: any) => !s.removed).length,
        documentUrl: doc.documentUrl || '',
      },
    ]
    // Existing follow-up dates and task status remain under the user's control.
    const followUpDate =
      !task.followUpDate && !archivedWorkReason(state, task) && doc.followUpDate && !terminal.has(doc.status)
        ? doc.followUpDate
        : task.followUpDate
    const updated = { ...task, comments: comments.slice(-500), docHubDocuments: links, followUpDate }
    items = state.items.map((i: any) => (i.id === task.id ? updated : i))
  }
  const next = { ...state, items, notifications }
  return { next, changed: JSON.stringify(next) !== JSON.stringify(state) }
}

/**
 * Take a removed document off its task: drop the task's link to it and note who removed it in the task's activity.
 * Earlier signing comments stay, as history.
 */
export function removeDocumentFromWorkspace(state: any, doc: any, removedByName: string, now = new Date()) {
  const task = (state.items || []).find((i: any) => i.id === doc.taskId)
  if (!task) return { next: state, changed: false }
  const comment = {
    id: `dochub:${doc.id}:removed`,
    text: `${doc.title}: ${removedByName} removed this document from the tracker.`,
    createdAt: now.toISOString(),
    createdBy: 'system:dochub',
    createdByName: 'DocHub',
    kind: 'System',
    eventType: 'DOCHUB',
    documentId: doc.id,
  }
  const comments = (task.comments || []).some((c: any) => c.id === comment.id)
    ? task.comments
    : [...(task.comments || []), comment].slice(-500)
  const updated = {
    ...task,
    comments,
    docHubDocuments: (task.docHubDocuments || []).filter((d: any) => d.id !== doc.id),
  }
  const next = { ...state, items: state.items.map((i: any) => (i.id === task.id ? updated : i)) }
  return { next, changed: JSON.stringify(next) !== JSON.stringify(state) }
}

const documentFields = [
  'id',
  'kind',
  'title',
  'fileName',
  'taskId',
  'clientId',
  'projectId',
  'status',
  'documentUrl',
  'documentId',
  'signRequestId',
  'error',
  'setupNote',
  'createdAt',
  'createdBy',
  'createdByName',
  'updatedAt',
  'checkedAt',
  'followUpDate',
  'signers',
  'events',
  'driveFile',
  'driveNote',
  'driveError',
  'tracked',
  'docHubOwner',
]
const documentProjection = documentFields.map(field => `${field}:data->${field}`).join(',')
export function documentHistoryRevision(rows: any[]) {
  return createHash('sha256')
    .update(
      JSON.stringify(
        rows.map(row => [row.id, row.updated_at]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ),
    )
    .digest('hex')
}
function mirrorProjection(doc: any) {
  return createHash('sha256')
    .update(
      JSON.stringify({
        id: doc.id,
        taskId: doc.taskId,
        clientId: doc.clientId,
        projectId: doc.projectId,
        title: doc.title,
        status: doc.status,
        documentUrl: doc.documentUrl,
        followUpDate: doc.followUpDate,
        signers: (doc.signers || []).map((signer: any) => [
          signer.id,
          signer.removed,
          Boolean(signer.signedAt || signer.status === 'FINALIZED'),
        ]),
        events: doc.events || [],
      }),
    )
    .digest('hex')
}

/** A DocHub document ID as the API gives it. */
const DOCUMENT_ID = /^[a-zA-Z0-9_-]{3,120}$/
const firstOpenStatus = (state: any) =>
  String((state?.taskSettings?.statuses || []).find((status: any) => status && !status.closed)?.label || 'Open')
const text = (value: unknown, max: number) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
/** Who owns or made a document in DocHub, when the API says. */
const ownerName = (row: any) =>
  text(
    row?.owner?.name ||
      row?.ownerName ||
      row?.owner_name ||
      row?.user?.name ||
      row?.createdBy?.name ||
      row?.creator?.name ||
      [row?.owner?.firstName, row?.owner?.lastName].filter(Boolean).join(' ') ||
      row?.owner?.email ||
      '',
    120,
  )
/**
 * One document from DocHub's document list, read tolerantly (the list may come as plain rows or as JSON:API rows with
 * `attributes`). Templates, deleted documents and rows without a usable ID give null.
 */
export function docHubListEntry(raw: any) {
  const row = raw?.attributes ? { id: raw.id, ...raw.attributes } : raw || {}
  const documentId = String(row.id ?? row.documentId ?? '').trim()
  if (
    !DOCUMENT_ID.test(documentId) ||
    row.isTemplate ||
    row.is_template ||
    row.deletedAt ||
    row.deleted_at ||
    row.trashed
  )
    return null
  return {
    documentId,
    title: text(row.title || row.name || row.fileName || row.filename, 180) || 'Untitled document',
    ownerName: ownerName(row),
    createdAt: String(row.createdAt || row.created_at || row.dateCreated || ''),
    updatedAt: String(row.updatedAt || row.updated_at || row.modifiedAt || ''),
    signRequestId: String(row.signRequestId || row.sign_request_id || ''),
    documentUrl: docHubUrl(row.fullUrl || row.url) || docHubUrl(`https://dochub.com/d/${docHubId(documentId)}`),
  }
}
/** Every usable document in a DocHub list answer, once each, newest first. */
export function docHubListEntries(body: any) {
  const rows = Array.isArray(body)
    ? body
    : Array.isArray(body?.data)
      ? body.data
      : Array.isArray(body?.documents)
        ? body.documents
        : []
  const seen = new Set<string>()
  return rows
    .map(docHubListEntry)
    .filter((entry: any) => entry && !seen.has(entry.documentId) && seen.add(entry.documentId))
    .sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

export function createDocHubService(deps: Deps) {
  const { db } = deps
  const locks = new Map<string, Promise<any>>()
  async function locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prior = locks.get(key) || Promise.resolve()
    const job = prior.catch(() => undefined).then(fn)
    locks.set(key, job)
    try {
      return await job
    } finally {
      if (locks.get(key) === job) locks.delete(key)
    }
  }
  function check(error: any) {
    if (error)
      throw new DocHubError(
        'DocHub storage is unavailable. Check the database connection; a new database needs database/schema.sql.',
        503,
      )
  }
  function database() {
    if (!db) throw new DocHubError('The database is not configured.', 503)
    return db
  }
  async function account(tenant: string) {
    const r = await database().from('tenant_dochub_accounts').select('*').eq('tenant_id', tenant).maybeSingle()
    check(r.error)
    return r.data
  }
  async function active(tenant: string) {
    const a = await account(tenant)
    if (!a?.enabled)
      throw new DocHubError('Ask your account Administrator to configure and enable DocHub in Settings.', 409)
    return apiClient(decryptSecret(a.encrypted_api_key, tenant, 'dochub'), deps.request)
  }
  async function load(tenant: string, id: string) {
    const r = await database()
      .from('tenant_dochub_documents')
      .select('data')
      .eq('tenant_id', tenant)
      .eq('id', id)
      .maybeSingle()
    check(r.error)
    if (!r.data) throw new DocHubError('Document not found.', 404)
    return r.data.data
  }
  async function save(tenant: string, doc: any) {
    doc.updatedAt = new Date().toISOString()
    const r = await database()
      .from('tenant_dochub_documents')
      .upsert(
        { tenant_id: tenant, id: doc.id, document_id: doc.documentId || null, data: doc, updated_at: doc.updatedAt },
        { onConflict: 'tenant_id,id' },
      )
    check(r.error)
  }
  function documentQuery(tenant: string, projection: string, taskId?: string) {
    let query = database().from('tenant_dochub_documents').select(projection).eq('tenant_id', tenant)
    if (taskId) query = query.eq('data->>taskId', taskId)
    return query.order('updated_at', { ascending: false }).limit(500)
  }
  async function list(tenant: string, taskId?: string) {
    const r = await documentQuery(tenant, documentProjection + ',updated_at', taskId)
    check(r.error)
    return {
      documents: (r.data || []).map(({ updated_at, ...document }: any) => document),
      revision: documentHistoryRevision(r.data || []),
    }
  }
  async function revision(tenant: string, taskId?: string) {
    const r = await documentQuery(tenant, 'id,updated_at', taskId)
    check(r.error)
    return documentHistoryRevision(r.data || [])
  }
  async function mirror(tenant: string, doc: any) {
    const projection = mirrorProjection(doc)
    if (doc.mirroredProjection === projection && !doc.error?.includes('synchronization')) return
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = (await deps.load(tenant)).data
      if (!current) return
      const { next, changed } = applyDocumentToWorkspace(current, doc)
      if (!changed && (doc.mirroredEventKeys || []).length === (doc.events || []).length) {
        doc.mirroredProjection = projection
        await save(tenant, doc)
        return
      }
      try {
        if (changed) await deps.commit(tenant, next, null, 'dochub-update', current)
        doc.mirroredProjection = projection
        doc.mirroredEventKeys = (doc.events || []).map((e: any) => e.key)
        if ((doc.events || []).some((e: any) => e.complete)) doc.completionNotified = true
        await save(tenant, doc)
        return
      } catch (e) {
        if (!(e instanceof LifecycleError) || attempt === 3) throw e
      }
    }
  }
  /** The signed PDF from DocHub. Used for the download link and for filing to Drive. */
  async function signedPdf(tenant: string, doc: any) {
    if (doc.status !== 'COMPLETED' || !doc.documentId)
      throw new DocHubError('The signed PDF is available after completion.', 409)
    const api = await active(tenant),
      remote = await api.call(
        doc.compiledPdfId
          ? `/compiled-pdfs/${docHubId(doc.compiledPdfId)}/download-url?documentId=${docHubId(doc.documentId)}`
          : `/documents/${docHubId(doc.documentId)}/pdf-url`,
      )
    const url = storageUrl(remote.url),
      request = deps.request || fetch
    let response: Awaited<ReturnType<typeof fetch>>
    try {
      response = await request(url, {
        method: 'GET',
        headers: { Accept: 'application/pdf' },
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      })
    } catch {
      throw new DocHubError(
        'The signed PDF could not be downloaded from DocHub. Refresh the document and try again.',
        502,
      )
    }
    if (!response.ok) throw new DocHubError('DocHub storage could not provide the signed PDF.', 502, response.status)
    const announcedSize = Number(response.headers.get('content-length') || 0)
    if (announcedSize > SIGNED_PDF_MAX_BYTES)
      throw new DocHubError('The signed PDF is too large to download through the tracker.', 413)
    const buffer = Buffer.from(await response.arrayBuffer())
    if (!buffer.length || buffer.length > SIGNED_PDF_MAX_BYTES || buffer.subarray(0, 5).toString() !== '%PDF-')
      throw new DocHubError('DocHub returned an invalid signed PDF.', 502)
    return { buffer, fileName: signedPdfFileName(doc) }
  }
  /**
   * File the fully signed PDF into the shared Google Drive, under the linked subtask (or task), or the
   * Client / Project folder when no task is linked. Never throws: the outcome is recorded on the document
   * so the signing record is not affected by a Drive problem, and it can be retried.
   */
  async function fileToDrive(tenant: string, doc: any) {
    const filer = deps.driveFiler
    if (!filer || doc.driveFile) return
    doc.driveError = ''
    doc.driveNote = ''
    try {
      if (!(await filer.ready(tenant))) {
        doc.driveNote =
          'Google Drive is not connected, so the signed PDF was not filed. Ask your account Administrator to connect it in Settings, then choose Save to Google Drive.'
        return
      }
      const current = (await deps.load(tenant)).data
      const task = doc.taskId ? (current?.items || []).find((i: any) => i.id === doc.taskId) : undefined
      if (!task && !doc.clientId) {
        doc.driveNote =
          'Not filed to Google Drive: this document has no linked task or client. Link one when preparing a document so the signed PDF has a folder.'
        doc.driveSkipped = true
        return
      }
      const { buffer, fileName } = await signedPdf(tenant, doc)
      let result: { file: any; path: string[] }
      try {
        result = await filer.file({
          tenantId: tenant,
          name: fileName,
          mimeType: 'application/pdf',
          bytes: buffer,
          taskId: task ? doc.taskId : undefined,
          clientId: doc.clientId || undefined,
          projectId: doc.projectId || undefined,
          user: null,
          commit: deps.commit,
          source: 'dochub',
        })
      } catch (e) {
        // The file is in Drive but the task vanished before it could be listed there: the file is still filed.
        if ((e as any)?.code === 'TASK_REMOVED' && (e as any).file) result = { file: (e as any).file, path: [] }
        else throw e
      }
      doc.driveFile = {
        id: result.file.id,
        url: result.file.url,
        name: result.file.name,
        savedAt: result.file.savedAt || new Date().toISOString(),
        path: result.path.join(' / '),
      }
      doc.driveAttempts = 0
      addEvent(
        doc,
        'drive:saved',
        `Signed PDF saved to Google Drive${result.path.length ? `: ${result.path.join(' / ')}` : ''}.`,
      )
    } catch (e) {
      doc.driveAttempts = (Number(doc.driveAttempts) || 0) + 1
      doc.driveError =
        e instanceof DocHubError || e instanceof IntegrationError
          ? e.message
          : 'The signed PDF could not be saved to Google Drive. It will be retried; you can also choose Save to Google Drive.'
    }
  }
  async function refresh(tenant: string, id: string, force = false) {
    return locked(`${tenant}:${id}`, async () => {
      const doc = await load(tenant, id)
      if (!force && Date.now() - Date.parse(doc.checkedAt || '') < 15_000) return doc
      const previousStatus = doc.status
      const org = await deps.organizationById(tenant)
      if (!org || org.status !== 'Active') throw new DocHubError('This account is unavailable.', 403)
      const api = await active(tenant)
      doc.error = ''
      doc.checkedAt = new Date().toISOString()
      try {
        if (!doc.documentId && !doc.importId) {
          if (doc.importAttemptAt) {
            doc.status = 'REVIEW_REQUIRED'
            doc.error =
              'The import response was lost. Check DocHub, then link the existing document below. Automatic re-upload is paused to avoid duplicates.'
          } else {
            if (!doc.uploadKey) {
              doc.uploadKey = await api.upload(Buffer.from(doc.fileData, 'base64'), doc.fileName, doc.mimeType)
              await save(tenant, doc)
            }
            doc.importAttemptAt = new Date().toISOString()
            await save(tenant, doc)
            const imported = await api.call('/documents/imports', 'POST', {
              s3DirectKey: doc.uploadKey,
              title: doc.title,
              privacy: 'PRIVATE',
            })
            if (!imported.id) throw new DocHubError('DocHub did not return an import ID.', 502)
            doc.importId = String(imported.id)
            doc.status = 'IMPORTING'
            delete doc.fileData
            delete doc.uploadKey
            await save(tenant, doc)
          }
        }
        if (!doc.documentId && doc.importId) {
          const imported = await api.call(`/documents/imports/${docHubId(doc.importId)}`)
          if (imported.status === 'completed' && imported.documentId) {
            doc.documentId = String(imported.documentId)
            doc.status = 'UPLOADED'
            addEvent(doc, 'uploaded', 'Uploaded to DocHub. Preparing recipients; no invitations sent.')
            await save(tenant, doc)
          } else if (['failed', 'password_required'].includes(imported.status)) {
            doc.status = 'IMPORT_FAILED'
            doc.error =
              imported.status === 'password_required'
                ? 'DocHub requires an unlocked PDF. Generate an unlocked document and start a new preparation.'
                : `DocHub could not import this file (${String(imported.error?.code || 'IMPORT_FAILED').replace(/[^A-Z_]/g, '')}). Start a new preparation after correcting the file.`
          } else {
            doc.status = 'IMPORTING'
            if (Date.now() - Date.parse(doc.createdAt) > 15 * 60_000)
              doc.error =
                'Conversion is taking longer than expected. The existing import is preserved; refresh later or check DocHub.'
          }
        }
        if (doc.documentId) {
          const remoteDocument = await api.call(`/documents/${docHubId(doc.documentId)}`).catch(missingOn404)
          // Found again (for example restored in DocHub): carry on as usual.
          if (doc.status === 'MISSING') doc.status = 'UPLOADED'
          if (remoteDocument.isTemplate)
            throw new DocHubError('A regular document is required; templates are not supported.', 409)
          doc.documentUrl =
            docHubUrl(remoteDocument.fullUrl) || docHubUrl(`https://dochub.com/d/${docHubId(doc.documentId)}`)
          doc.signRequestId = remoteDocument.signRequestId || doc.signRequestId
          // A tracked document was made outside this app: its recipients are DocHub's to manage, not ours.
          if (!doc.signRequestId && !doc.tracked) {
            const existing = await api.call(`/document-roles?filter[documentId]=${docHubId(doc.documentId)}`)
            const roles = (Array.isArray(existing.data) ? existing.data : []).map((r: any) =>
              r.attributes ? { id: r.id, ...r.attributes } : r,
            )
            const roleFor = (signer: any) =>
              roles.find(
                (r: any) =>
                  // Some DocHub responses contain roles beyond the requested filter.
                  // An email can sign many DRFs; a role ID belongs to one document.
                  String(r.documentId || r.document?.id || r.document_id || '') === String(doc.documentId) &&
                  String(r.email || '').toLowerCase() === signer.email,
              )
            if (
              doc.rolesPrepared &&
              roles.some((r: any) => r.documentId || r.document?.id || r.document_id) &&
              doc.signers.some((s: any) => String(roleFor(s)?.id || '') !== String(s.roleId || ''))
            ) {
              doc.rolesPrepared = false
              doc.draftAttempted = false
              delete doc.setupNote
              addEvent(doc, 'recipients-repaired', 'Recipient roles were rechecked for this document.')
              await save(tenant, doc)
            }
            if (!doc.rolesPrepared) {
              for (let index = 0; index < doc.signers.length; index++) {
                const signer = doc.signers[index]
                const role =
                  roleFor(signer) ||
                  (await api.call('/document-roles', 'POST', {
                    documentId: doc.documentId,
                    name: signer.name,
                    email: signer.email,
                    canFreeEdit: false,
                    receivesFinalCopy: true,
                    ...(doc.sequential ? { queuePosition: index + 1 } : {}),
                  }))
                if (!role.id) throw new DocHubError('DocHub did not return the recipient role.', 502)
                signer.roleId = String(role.id)
                await save(tenant, doc)
              }
              doc.rolesPrepared = true
              await save(tenant, doc)
            }
          }
          if (!doc.signRequestId && !doc.draftAttempted) {
            // Persist intent before the remote mutation; reconciliation discovers a request if the response is lost.
            doc.draftAttempted = true
            await save(tenant, doc)
            try {
              const draft = await api.call(
                '/sign-requests',
                'POST',
                draftPacket(doc.documentId, doc.signers, doc.sequential, doc.title),
              )
              if (!draft.id) throw new DocHubError('DocHub did not return a draft ID.', 502)
              doc.signRequestId = String(draft.id)
              if (draft.status !== 'PREPARING')
                throw new DocHubError('DocHub returned a non-draft state. Open DocHub to review the request.', 502)
            } catch (e) {
              if (!(e instanceof DocHubError) || e.providerStatus !== 422) throw e
              // Some accounts require assigned fields even for PREPARING. Keep ordinary document roles unsent.
              doc.setupNote =
                'Recipients are saved in DocHub. Place and assign signature fields, then send there. DocHub requires fields before it will create the signing draft.'
            }
          }
          if (doc.signRequestId) {
            const remote = await api
              .call(`/sign-requests/${docHubId(doc.signRequestId)}?include=document,signers.user`)
              .catch(missingOn404)
            doc.status = signingStatus(remote)
            doc.compiledPdfId = remote.compiledPdfId || ''
            doc.remoteStatus = String(remote.status || '')
            if (Array.isArray(remote.signersData))
              doc.signers = remote.signersData.map((s: any) => {
                const previous = doc.signers.find((old: any) => old.id === s.id || (old.email && old.email === s.email))
                return {
                  id: s.id,
                  name: s.name || s.email || 'Signatory',
                  email: s.email || '',
                  roleId: previous?.roleId,
                  status: s.status,
                  viewedAt: s.viewedAt || null,
                  signedAt: s.signedAt || null,
                  removed: !!s.removed,
                  queuePosition: s.queuePosition || null,
                  notificationSentAt: previous?.notificationSentAt,
                  notificationSentByName: previous?.notificationSentByName,
                }
              })
            for (const signer of doc.signers) {
              if (signer.viewedAt)
                addEvent(doc, `viewed:${signer.id}`, `${signer.name} viewed the document (${signer.viewedAt}).`)
              if (signer.signedAt || signer.status === 'FINALIZED')
                addEvent(
                  doc,
                  `signed:${signer.id}`,
                  `${signer.name} signed the document${signer.signedAt ? ` (${signer.signedAt})` : ''}.`,
                )
            }
          } else doc.status = 'SETUP_REQUIRED'
          if (['PREPARING', 'SETUP_REQUIRED'].includes(doc.status)) {
            const fields = await api.call(`/formfields?filter[documentId]=${docHubId(doc.documentId)}`)
            doc.fields = Array.isArray(fields.data)
              ? fields.data.map((f: any) => ({
                  id: f.id,
                  roleId: f.documentRoleId || '',
                  type: f.ffType,
                  required: !!f.isRequired,
                  pageId: f.pageId,
                }))
              : []
            doc.fieldsReady =
              doc.signers.length > 0 &&
              doc.signers.every((s: any) =>
                doc.fields.some((f: any) => f.roleId === s.roleId && f.type === 'dhSignature' && f.required),
              )
            if (doc.fieldsReady) doc.status = 'READY_TO_REVIEW'
          }
          if (doc.signRequestId || !['PREPARING', 'SETUP_REQUIRED'].includes(doc.status)) delete doc.setupNote
          if (['SENT', 'VIEWED', 'PARTIALLY_SIGNED'].includes(doc.status) && !doc.sentObservedAt) {
            doc.sentObservedAt = new Date().toISOString()
            if (doc.followUpDays) {
              const day = new Date()
              day.setUTCDate(day.getUTCDate() + doc.followUpDays)
              doc.followUpDate = new Intl.DateTimeFormat('en-CA', {
                timeZone: 'Asia/Manila',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
              }).format(day)
            }
          }
          const messages: Record<string, string> = {
            SETUP_REQUIRED: doc.tracked
              ? 'Not sent for signature yet in DocHub.'
              : 'Signer emails prepared. Signature setup required; no invitations sent.',
            PREPARING: 'Unsent signing draft created. Open DocHub to place and assign signature fields.',
            READY_TO_REVIEW: 'Required signature fields found for all recipients. Review and send in DocHub.',
            SENT: 'Sent for signature in DocHub.',
            VIEWED: 'Awaiting signatures; the document has been viewed.',
            PARTIALLY_SIGNED: 'Some signatories have signed. Remaining signatures are pending.',
            COMPLETED:
              'Signature complete. All required signatories have finished. The task remains open until you choose to complete it.',
            REJECTED: 'A signatory rejected the request.',
            VOIDED: 'The signature request was voided.',
            EXPIRED: 'The signature request expired.',
            BOUNCE: 'A signature invitation could not be delivered.',
            ERROR: 'DocHub reported a signing error.',
          }
          if (messages[doc.status])
            addEvent(doc, `status:${doc.status}`, messages[doc.status], doc.status === 'COMPLETED')
          // A document already fully signed when someone started tracking it: no "Signature complete" notification.
          if (doc.firstCheckPending) {
            if (doc.status === 'COMPLETED') doc.completionNotified = true
            delete doc.firstCheckPending
          }
        }
      } catch (e) {
        if (e instanceof MissingInDocHub) {
          doc.status = 'MISSING'
          doc.error = ''
          addEvent(
            doc,
            'missing',
            'This document was not found in DocHub; it may have been deleted there. It can be removed from the tracker.',
          )
        } else {
          doc.error =
            e instanceof DocHubError
              ? e.message
              : 'Document preparation could not finish. Refresh to continue the existing preparation.'
          if (!doc.documentId && !doc.importId) doc.status = doc.importAttemptAt ? 'REVIEW_REQUIRED' : 'UPLOAD_FAILED'
        }
      }
      // Only documents that become fully signed while this feature is on are filed automatically; older ones can be filed with the button.
      if (doc.status === 'COMPLETED' && previousStatus !== 'COMPLETED' && !doc.driveFile) doc.driveAutoSave = true
      if (
        doc.status === 'COMPLETED' &&
        doc.driveAutoSave &&
        !doc.driveFile &&
        !doc.driveSkipped &&
        (Number(doc.driveAttempts) || 0) < DRIVE_MAX_ATTEMPTS &&
        !doc.error
      )
        await fileToDrive(tenant, doc)
      await save(tenant, doc)
      try {
        await mirror(tenant, doc)
      } catch {
        doc.error = [doc.error, 'Task updates are pending synchronization; refresh to retry.'].filter(Boolean).join(' ')
        await save(tenant, doc)
      }
      return doc
    })
  }
  /** The client and project a document goes under: its task's, else the client (and project) chosen. */
  function linkedContext(current: any, user: any, link: { taskId?: string; clientId?: string; projectId?: string }) {
    const task = link.taskId ? visibleTask(current, user, String(link.taskId), 'write') : undefined
    if (link.taskId && !task) throw new DocHubError('Select an existing task or subtask in this account.', 404)
    if (!task && link.clientId && !canCreateWork(current, user, { clientId: link.clientId, projectId: link.projectId }))
      throw new DocHubError('You don’t have access to that client.', 403)
    if (task) {
      if (!user.modules?.some((m: string) => ['items', 'action', 'clients', 'projects'].includes(m)))
        throw new DocHubError('Task access is required to link this document.', 403)
      const reason = archivedWorkReason(current, task)
      if (reason) throw new DocHubError(reason, 409)
    }
    const ctx = task
      ? workContext(current, task)
      : { clientId: String(link.clientId || ''), projectId: String(link.projectId || '') }
    if (link.clientId && task && ctx.clientId !== link.clientId)
      throw new DocHubError('The linked task belongs to a different client.')
    if (
      !task &&
      ctx.projectId &&
      !(current?.projects || []).some(
        (p: any) => p.id === ctx.projectId && !p.archived && (!p.clientId || p.clientId === ctx.clientId),
      )
    )
      throw new DocHubError('Select an active project of this client.')
    if (ctx.clientId && !(current?.clients || []).some((c: any) => c.id === ctx.clientId && !c.archived))
      throw new DocHubError('Select an active client in this account.')
    return { task, clientId: ctx.clientId || '', projectId: ctx.projectId || '' }
  }
  /**
   * A task, or a subtask under an open task, made for a document in Work Hub › DocHub. It starts today and is assigned
   * to the person; one made while uploading is followed up the next working day (see newWorkDates). It is saved before
   * the document so the document can link to it. Asking again with the same ID (a retry after a lost answer) gives the
   * task made the first time instead of a second one.
   */
  async function createWorkFor(tenant: string, user: any, spec: any, from: 'upload' | 'track', documentTitle: string) {
    const id = String(spec?.id || '')
    if (!uuid.test(id)) throw new DocHubError('A valid new task ID is required.')
    if (user.role === 'Viewer' || (!user.modules?.includes('items') && user.role !== 'Administrator'))
      throw new DocHubError('Task write access is required to add a task here.', 403)
    const subtask = spec?.kind === 'subtask'
    const title = text(spec?.title || documentTitle, 200)
    if (!title) throw new DocHubError(subtask ? 'Enter a subtask title.' : 'Enter a task title.')
    for (let attempt = 0; ; attempt++) {
      const current = (await deps.load(tenant)).data
      if (!current) throw new DocHubError('Workspace data is unavailable. Retry shortly.', 503)
      const items: any[] = Array.isArray(current.items) ? current.items : []
      const made = items.find(item => item.id === id)
      if (made) {
        if (!visibleTask(current, user, id, 'write')) throw new DocHubError('That task ID is already in use.', 409)
        return made
      }
      const parentTaskId = subtask ? String(spec?.parentTaskId || '') : ''
      const parent = parentTaskId ? items.find(item => item.id === parentTaskId) : undefined
      if (subtask) {
        const problem = subtaskParentProblem(parent, status =>
          isWorkDone({ status } as any, current.taskSettings || { statuses: [] }),
        )
        if (problem) throw new DocHubError(problem)
        if (!visibleTask(current, user, parentTaskId, 'write')) throw new DocHubError('That task was not found.', 404)
      }
      const ctx = parent
        ? workContext(current, parent)
        : { clientId: String(spec?.clientId || ''), projectId: String(spec?.projectId || '') }
      const project = (current.projects || []).find((p: any) => p.id === ctx.projectId && !p.archived)
      const clientId = String(project?.clientId || ctx.clientId || '')
      if (
        !project ||
        !clientId ||
        (ctx.clientId && ctx.clientId !== clientId) ||
        !(current.clients || []).some((c: any) => c.id === clientId && !c.archived)
      )
        throw new DocHubError(
          parent
            ? `“${parent.title}” has no active client and project, so a subtask cannot be added to it here.`
            : 'Select an active project.',
        )
      if (!canCreateWork(current, user, { clientId, projectId: project.id, parentTaskId }))
        throw new DocHubError('You don’t have access to that client or project.', 403)
      const duplicate = parent
        ? findSubtaskDuplicate(items, parent.id, title)
        : findCommunicationTaskDuplicate(items, { title, clientId, projectId: project.id })
      if (duplicate)
        throw new DocHubError(
          parent
            ? `“${parent.title}” already has a subtask named “${duplicate.title}”. Pick it from the list or enter a different title.`
            : `A task named “${duplicate.title}” already exists in this project. Pick it from the list or enter a different title.`,
          409,
        )
      const today = deps.today?.() || dateKeyInTimeZone()
      const account = (current.accounts || []).find((a: any) => a.id === user.id)
      const item = {
        id,
        clientId,
        projectId: project.id,
        ...(parent ? { parentTaskId: parent.id, subtaskOrder: nextSubtaskOrder(items, parent.id) } : {}),
        title,
        type: 'Task',
        priority: 'Medium',
        status: deps.openStatus?.(current) || firstOpenStatus(current),
        waitingOn: defaultWaitingOn(current.taskSettings),
        owner: account?.name || actorName(user),
        assignedToUserId: user.id,
        dateRaised: today,
        dueDate: '',
        ...newWorkDates(today, from),
        description: `Made for the DocHub document “${text(documentTitle, 180) || title}”.`,
        resolution: '',
        source: 'Internal',
      }
      try {
        await (deps.commitWork || deps.commit)(
          tenant,
          { ...current, items: [item, ...items] },
          user,
          'dochub-task',
          current,
        )
        return item
      } catch (e) {
        // Someone else saved first: read the workspace again and retry.
        if ((e as any)?.raced && attempt < 3) continue
        if (e instanceof LifecycleError) throw new DocHubError(e.message, 409)
        throw e
      }
    }
  }
  async function prepare(tenant: string, user: any, input: any) {
    const clean = validatePreparation(input)
    await active(tenant)
    await locked(`${tenant}:${clean.id}`, async () => {
      let existing: any
      try {
        existing = await load(tenant, clean.id)
      } catch (e) {
        if (!(e instanceof DocHubError) || e.status !== 404) throw e
      }
      if (existing) {
        if (existing.fingerprint !== clean.fingerprint)
          throw new DocHubError('This preparation ID already belongs to another document revision.', 409)
        return
      }
      // Work Hub upload: a new task or subtask for the document, made first so the document can link to it.
      if (!clean.taskId && input?.newTask)
        clean.taskId = String((await createWorkFor(tenant, user, input.newTask, 'upload', clean.title)).id)
      const current = (await deps.load(tenant)).data
      const ctx = linkedContext(current, user, {
        taskId: clean.taskId,
        clientId: clean.clientId,
        projectId: String(input?.projectId || ''),
      })
      const creatorName =
        String(user.name || user.username || 'User')
          .trim()
          .slice(0, 120) || 'User'
      const doc = {
        ...clean,
        clientId: ctx.clientId,
        projectId: ctx.projectId,
        createdBy: user.id,
        createdByName: creatorName,
        createdAt: new Date().toISOString(),
        status: 'UPLOADING',
        events: [],
      }
      addEvent(
        doc,
        'generated',
        input?.source === 'upload'
          ? `Uploaded by ${creatorName} and queued for DocHub draft preparation.`
          : `Generated by ${creatorName} and queued for DocHub draft preparation.`,
      )
      await save(tenant, doc)
    })
    return refresh(tenant, clean.id, true)
  }
  /** DocHub's document list for this account, read at most every 2 minutes (20 seconds when asked to check now). */
  const remoteLists = new Map<string, { at: number; entries: any[] }>()
  /**
   * Documents in the account's DocHub that this tracker does not track yet: sent from DocHub itself, or made by someone
   * outside the app. Shown to everyone who can see DocHub documents, so anyone can start tracking one.
   */
  async function untracked(tenant: string, fresh = false) {
    const api = await active(tenant)
    let cached = remoteLists.get(tenant)
    const age = cached ? Date.now() - cached.at : Infinity
    if (age > 120_000 || (fresh && age > 20_000)) {
      cached = { at: Date.now(), entries: docHubListEntries(await api.call('/documents?perPage=100')) }
      remoteLists.set(tenant, cached)
    }
    const entries = cached!.entries
    if (!entries.length) return []
    const [tracked, recent] = await Promise.all([
      database()
        .from('tenant_dochub_documents')
        .select('document_id')
        .eq('tenant_id', tenant)
        .in(
          'document_id',
          entries.map(entry => entry.documentId),
        ),
      documentQuery(tenant, 'title:data->title,documentId:data->documentId'),
    ])
    check(tracked.error)
    check(recent.error)
    const ids = new Set((tracked.data || []).map((row: any) => String(row.document_id)))
    // A document this app is still uploading has no DocHub ID here yet: leave it out by its title meanwhile.
    const uploading = new Set(
      (recent.data || []).filter((row: any) => !row.documentId).map((row: any) => String(row.title || '')),
    )
    return entries.filter(entry => !ids.has(entry.documentId) && !uploading.has(entry.title))
  }
  /** A closer look at one DocHub document before tracking it: its status and who signs (names only). */
  async function preview(tenant: string, documentId: string) {
    if (!DOCUMENT_ID.test(documentId)) throw new DocHubError('Choose a DocHub document.')
    const api = await active(tenant)
    const remote = await api.call(`/documents/${docHubId(documentId)}`).catch(notFoundInDocHub)
    if (remote.isTemplate) throw new DocHubError('Templates cannot be tracked. Choose a regular document.')
    const entry = docHubListEntry({ ...remote, id: remote.id || documentId })
    let status = 'SETUP_REQUIRED',
      signers: { name: string; signed: boolean }[] = []
    if (remote.signRequestId) {
      const request = await api
        .call(`/sign-requests/${docHubId(remote.signRequestId)}?include=document,signers.user`)
        .catch(() => null)
      if (request) {
        status = signingStatus(request)
        signers = (Array.isArray(request.signersData) ? request.signersData : [])
          .filter((signer: any) => !signer.removed)
          .map((signer: any) => ({
            name: text(signer.name || signer.email || 'Signatory', 100),
            signed: Boolean(signer.signedAt || signer.status === 'FINALIZED'),
          }))
      } else status = 'UNKNOWN'
    }
    return { ...entry, status, signers }
  }
  /**
   * Starts tracking a document already in DocHub: linked to a task or subtask (an existing one, or one made here), it
   * joins the DocHub list and updates like the others. Nothing is changed in DocHub: no recipients or drafts are added.
   */
  async function track(tenant: string, user: any, input: any) {
    const id = String(input?.id || '')
    if (!uuid.test(id)) throw new DocHubError('A valid tracking ID is required.')
    const documentId = String(input?.documentId || '').trim()
    if (!DOCUMENT_ID.test(documentId)) throw new DocHubError('Choose a DocHub document.')
    if (!isDocHubKind(input?.kind)) throw new DocHubError(`Choose a document type: ${DOCHUB_KINDS.join(', ')}.`)
    const followUpDays = input?.followUpDays === undefined ? 3 : Number(input.followUpDays)
    if (!Number.isInteger(followUpDays) || followUpDays < 0 || followUpDays > 90)
      throw new DocHubError('Follow-up must be from 0 to 90 days.')
    if (!input?.taskId && !input?.newTask)
      throw new DocHubError('Link the document to a task or subtask, or add a new one for it.')
    const api = await active(tenant)
    await locked(`${tenant}:track:${documentId}`, async () => {
      let existing: any
      try {
        existing = await load(tenant, id)
      } catch (e) {
        if (!(e instanceof DocHubError) || e.status !== 404) throw e
      }
      // A retry after a lost answer: this tracking ID already holds the document.
      if (existing) {
        if (existing.documentId !== documentId)
          throw new DocHubError('This tracking ID already belongs to another document.', 409)
        return
      }
      const other = await database()
        .from('tenant_dochub_documents')
        .select('id')
        .eq('tenant_id', tenant)
        .eq('document_id', documentId)
        .maybeSingle()
      check(other.error)
      if (other.data) throw new DocHubError('This DocHub document is already tracked.', 409)
      const remote = await api.call(`/documents/${docHubId(documentId)}`).catch(notFoundInDocHub)
      if (remote.isTemplate) throw new DocHubError('Templates cannot be tracked. Choose a regular document.')
      const title = text(input?.title || remote.title || remote.name, 180) || 'DocHub document'
      const taskId = input?.taskId
        ? String(input.taskId)
        : String((await createWorkFor(tenant, user, input.newTask, 'track', title)).id)
      const current = (await deps.load(tenant)).data
      const ctx = linkedContext(current, user, { taskId })
      const name = actorName(user)
      const doc = {
        id,
        kind: input.kind,
        title,
        fileName: '',
        documentId,
        signers: [],
        sequential: false,
        followUpDays,
        taskId,
        clientId: ctx.clientId,
        projectId: ctx.projectId,
        createdBy: user.id,
        createdByName: name,
        createdAt: new Date().toISOString(),
        docHubOwner: ownerName(remote),
        status: 'UPLOADED',
        events: [],
        // Made outside this app: never add recipients or a signing draft to it.
        tracked: true,
        rolesPrepared: true,
        draftAttempted: true,
        firstCheckPending: true,
      }
      addEvent(doc, 'tracked', `${name} started tracking this document from DocHub. Nothing was changed in DocHub.`)
      await save(tenant, doc)
    })
    return refresh(tenant, id, true)
  }
  async function notifySigner(tenant: string, id: string, signerId: string, actor: any) {
    const refreshed = await refresh(tenant, id, true)
    if (refreshed.error)
      throw new DocHubError(
        'The latest DocHub signer status could not be verified. Refresh the document successfully before sending a notification.',
        409,
      )
    return locked(`${tenant}:${id}`, async () => {
      const doc = await load(tenant, id)
      if (
        !['SENT', 'VIEWED', 'PARTIALLY_SIGNED'].includes(String(doc.status || '').toUpperCase()) ||
        !doc.signRequestId
      )
        throw new DocHubError(
          'Notifications are available only while the DocHub sign request is awaiting signatures.',
          409,
        )
      const signer = (doc.signers || []).find(
        (candidate: any) => String(candidate.id || '') === signerId && !candidate.removed,
      )
      if (!signer) throw new DocHubError('The selected signatory is no longer available.', 404)
      const signerStatus = String(signer.status || '').toUpperCase()
      if (signer.signedAt || signerStatus === 'FINALIZED')
        throw new DocHubError('This signatory has already signed the document.', 409)
      if (signerStatus === 'REJECTED')
        throw new DocHubError('This signatory rejected the request and cannot be reminded.', 409)
      const last = Date.parse(String(signer.notificationSentAt || ''))
      if (Number.isFinite(last) && Date.now() - last < 180_000)
        throw new DocHubError(
          'DocHub allows one reminder per signatory every 3 minutes. Wait before sending another.',
          429,
        )
      const api = await active(tenant)
      try {
        await api.call(`/sign-requests/${docHubId(doc.signRequestId)}/resend-email`, 'POST', {
          signerId: String(signer.id),
        })
      } catch (error) {
        if (error instanceof DocHubError && error.providerStatus === 429)
          throw new DocHubError(
            'DocHub rate-limited this signatory reminder. Wait at least 3 minutes before trying again.',
            429,
            429,
          )
        if (error instanceof DocHubError && error.providerStatus === 422)
          throw new DocHubError(
            'DocHub rejected the reminder. The request may no longer be in progress, the signer may already be finalized or rejected, or a sequential signer may not be the current signer.',
            409,
            422,
          )
        throw error
      }
      const senderName =
        String(actor?.name || actor?.username || 'User')
          .trim()
          .slice(0, 120) || 'User'
      const sentAt = new Date().toISOString()
      signer.notificationSentAt = sentAt
      signer.notificationSentByName = senderName
      addEvent(
        doc,
        `notification:${signer.id}:${sentAt}`,
        `${senderName} resent the DocHub signing invitation to ${signer.name || signer.email}.`,
      )
      await save(tenant, doc)
      try {
        await mirror(tenant, doc)
      } catch {
        doc.error =
          'DocHub resent the invitation, but its task activity entry is pending synchronization. Refresh to retry.'
        await save(tenant, doc)
      }
      return doc
    })
  }
  const scans = new Map<string, Promise<void>>(),
    lastScan = new Map<string, number>()
  async function scan(tenant: string, taskId?: string) {
    if (!db) return
    const key = `${tenant}:${taskId || ''}`
    if (scans.has(key)) return scans.get(key)
    if (Date.now() - (lastScan.get(key) || 0) < 120_000) return
    const work = (async () => {
      const configured = await database()
        .from('tenant_dochub_accounts')
        .select('enabled')
        .eq('tenant_id', tenant)
        .maybeSingle()
      check(configured.error)
      if (!configured.data?.enabled) return
      const result = await documentQuery(
        tenant,
        'id,status:data->status,error:data->error,checkedAt:data->checkedAt,driveAutoSave:data->driveAutoSave,driveFile:data->driveFile,driveError:data->driveError,driveSkipped:data->driveSkipped,driveAttempts:data->driveAttempts',
        taskId,
      )
      check(result.error)
      const pending = (result.data || [])
        .filter((doc: any) => {
          if (doc.error?.includes('synchronization')) return true
          // A signed document whose Drive filing failed is tried again, a few times.
          if (doc.status === 'COMPLETED')
            return Boolean(
              doc.driveAutoSave &&
                !doc.driveFile &&
                !doc.driveSkipped &&
                doc.driveError &&
                (Number(doc.driveAttempts) || 0) < DRIVE_MAX_ATTEMPTS,
            )
          return (
            !terminal.has(doc.status) && !['REVIEW_REQUIRED', 'IMPORT_FAILED', 'UPLOAD_FAILED'].includes(doc.status)
          )
        })
        .sort((a: any, b: any) => String(a.checkedAt || '').localeCompare(String(b.checkedAt || '')))
        .slice(0, 10)
      for (const doc of pending) await refresh(tenant, doc.id).catch(() => undefined)
      lastScan.set(key, Date.now())
    })()
    scans.set(key, work)
    try {
      await work
    } finally {
      if (scans.get(key) === work) scans.delete(key)
    }
  }
  /** Manual filing of a signed document, also for ones signed before automatic filing existed. */
  async function saveToDrive(tenant: string, id: string) {
    return locked(`${tenant}:${id}`, async () => {
      const doc = await load(tenant, id)
      if (doc.status !== 'COMPLETED')
        throw new DocHubError('Only a fully signed document can be saved to Google Drive.', 409)
      if (!deps.driveFiler) throw new DocHubError('Google Drive is not available.', 503)
      if (!doc.driveFile) {
        doc.driveSkipped = false
        doc.driveAttempts = 0
        await fileToDrive(tenant, doc)
        await save(tenant, doc)
        try {
          await mirror(tenant, doc)
        } catch {}
      }
      return doc
    })
  }
  /**
   * Void a request that is out for signature but not fully signed, so its signatories can no longer sign it.
   * The latest status is read first, so a document signed in the meantime is never voided.
   */
  async function voidRequest(tenant: string, id: string, actor: any) {
    const refreshed = await refresh(tenant, id, true)
    if (refreshed.error)
      throw new DocHubError(
        'The latest DocHub status could not be verified. Refresh the document successfully before voiding it.',
        409,
      )
    return locked(`${tenant}:${id}`, async () => {
      const doc = await load(tenant, id)
      if (!canVoidDocHub(doc))
        throw new DocHubError(
          doc.status === 'COMPLETED'
            ? 'This document is fully signed and cannot be voided.'
            : 'Only a request that is out for signature can be voided. An unsent or finished document can be removed from the tracker instead.',
          409,
        )
      const api = await active(tenant)
      try {
        await api.call(`/sign-requests/${docHubId(doc.signRequestId)}/void`, 'POST', {})
      } catch (error) {
        if (error instanceof DocHubError && error.providerStatus === 422)
          throw new DocHubError(
            'DocHub did not void this request. It may already be finished, voided or rejected; refresh to see its current status.',
            409,
            422,
          )
        if (error instanceof DocHubError && error.providerStatus === 404)
          throw new DocHubError(
            'This request was not found in DocHub. Refresh the document, then remove it from the tracker.',
            409,
            404,
          )
        throw error
      }
      const name = actorName(actor),
        at = new Date().toISOString()
      doc.status = 'VOIDED'
      doc.remoteStatus = 'VOIDED'
      doc.voidedAt = at
      doc.voidedByName = name
      addEvent(
        doc,
        `voided-by:${at}`,
        `${name} voided the signature request from the tracker. Signatories can no longer sign it.`,
      )
      addEvent(doc, 'status:VOIDED', 'The signature request was voided.')
      await save(tenant, doc)
      try {
        await mirror(tenant, doc)
      } catch {
        doc.error = 'The request was voided, but its task activity entry is pending synchronization. Refresh to retry.'
        await save(tenant, doc)
      }
      return doc
    })
  }
  /**
   * Take a document off the tracker: its history row and its link on the task. Nothing is changed in DocHub, so an
   * unsent draft stays there; a request out for signature has to be voided first, and fully signed records are kept.
   */
  async function remove(tenant: string, id: string, actor: any) {
    return locked(`${tenant}:${id}`, async () => {
      const doc = await load(tenant, id)
      if (!canRemoveDocHub(doc.status))
        throw new DocHubError(
          ['COMPLETED', 'COMPLETE', 'DONE'].includes(doc.status)
            ? 'A fully signed document is kept as the signing record.'
            : 'This request is still out for signature. Void it first, then remove it.',
          409,
        )
      const name = actorName(actor)
      for (let attempt = 0; attempt < 4; attempt++) {
        const current = (await deps.load(tenant)).data
        if (!current) break
        const { next, changed } = removeDocumentFromWorkspace(current, doc, name)
        if (!changed) break
        try {
          await deps.commit(tenant, next, null, 'dochub-remove', current)
          break
        } catch (e) {
          if (!(e instanceof LifecycleError) || attempt === 3) throw e
        }
      }
      const r = await database().from('tenant_dochub_documents').delete().eq('tenant_id', tenant).eq('id', id)
      check(r.error)
      // An unsent draft (or a voided request) still exists in DocHub; the person may want to delete it there too.
      return { id, stillInDocHub: Boolean(doc.documentId) && doc.status !== 'MISSING' }
    })
  }
  return {
    account,
    active,
    load,
    save,
    list,
    revision,
    mirror,
    prepare,
    untracked,
    preview,
    track,
    refresh,
    notifySigner,
    voidRequest,
    remove,
    scan,
    locked,
    check,
    signedPdf,
    saveToDrive,
  }
}

export function registerDocHubRoutes(app: Express, deps: Deps, service = createDocHubService(deps)) {
  const wrap =
    (fn: (req: Request, res: Response) => Promise<any>): RequestHandler =>
    async (req, res) => {
      try {
        await fn(req, res)
      } catch (e) {
        res.status(e instanceof DocHubError ? e.status : 503).json({
          error:
            e instanceof DocHubError
              ? e.message
              : 'DocHub is unavailable. Check the account settings and database migration.',
        })
      }
    }
  const guard =
    (admin = false): RequestHandler =>
    async (req, res, next) => {
      const user = (req as any).authUser
      try {
        const org = await deps.organizationById(user.organizationId)
        if (!org || org.status !== 'Active') throw new DocHubError('This account is unavailable.', 403)
        if (
          admin
            ? user.role !== 'Administrator' || !user.modules.includes('settings')
            : !user.modules?.some((m: string) => ['documents', 'items', 'action', 'clients', 'projects'].includes(m))
        )
          throw new DocHubError('Your role does not have access to this DocHub action.', 403)
        res.setHeader('Cache-Control', 'no-store')
        next()
      } catch (e) {
        res
          .status(e instanceof DocHubError ? e.status : 503)
          .json({ error: e instanceof Error ? e.message : 'Account unavailable.' })
      }
    }
  const limiter = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many DocHub requests. Wait a minute and retry.' },
  })
  const notificationLimiter = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many reminder notifications. Wait a minute and retry.' },
  })
  const scope = [deps.requireAuth, deps.requireTenant, guard(), limiter],
    admins = [deps.requireAuth, deps.requireTenant, guard(true), limiter]
  const tenant = (req: Request) => (req as any).authUser.organizationId as string
  // Per-person visibility: a document belongs to its task, else to its client, else to whoever prepared it.
  const documentFilter = (state: any, user: any) => {
    const visible = visibleTaskIds(state, user)
    if (!visible) return () => true
    const clients = scopeFor(state, user.id).fullClients
    return (doc: any) =>
      doc?.taskId
        ? visible.has(String(doc.taskId))
        : doc?.clientId
          ? clients.has(String(doc.clientId))
          : String(doc?.createdBy || '') === String(user.id)
  }
  const visibleDocument: RequestHandler = async (req, res, next) => {
    try {
      const state = (await deps.load(tenant(req))).data
      const doc = await service.load(tenant(req), String(req.params.id))
      if (!documentFilter(state, (req as any).authUser)(doc))
        return void res.status(404).json({ error: 'Document not found.' })
      next()
    } catch (e) {
      res
        .status(e instanceof DocHubError ? e.status : 503)
        .json({ error: e instanceof DocHubError ? e.message : 'DocHub is unavailable. Retry shortly.' })
    }
  }
  const write = (req: Request) => {
    const u = (req as any).authUser
    // A job role may see Document Creation without changing it (shared/roles.ts).
    const editable = !Array.isArray(u.editModules) || u.editModules.includes('documents')
    if (u.role === 'Viewer' || !u.modules?.includes('documents') || !editable)
      throw new DocHubError('Document Creation write access is required.', 403)
    return u
  }
  const webhookUrl = (id: string) => {
    try {
      const u = new URL(process.env.APP_BASE_URL || '')
      if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return ''
      return `${u.origin}/api/webhooks/dochub/${id}`
    } catch {
      return ''
    }
  }
  app.get(
    '/api/account/dochub',
    ...admins,
    wrap(async (req, res) => {
      const a = await service.account(tenant(req))
      let encryptionReady = true
      try {
        encryptionKey()
      } catch {
        encryptionReady = false
      }
      res.json({
        configured: !!a,
        enabled: !!a?.enabled,
        maskedKey: a ? `••••••••${a.key_suffix}` : '',
        verifiedAt: a?.verified_at,
        webhookConfigured: !!a?.encrypted_webhook_secret,
        webhookRegistered: !!a?.webhook_id,
        webhookUrl: webhookUrl(tenant(req)),
        encryptionReady,
      })
    }),
  )
  app.put(
    '/api/account/dochub',
    ...admins,
    wrap(async (req, res) => {
      const id = tenant(req),
        previous = await service.account(id),
        key = String(req.body?.apiKey || '').trim(),
        webhookSecret = String(req.body?.webhookSecret || '').trim()
      if (!previous && !key) throw new DocHubError('Enter the DocHub API key.')
      if (key && (key.length < 20 || key.length > 4096 || /\s/.test(key)))
        throw new DocHubError('Enter a valid DocHub API key.')
      if (webhookSecret && (webhookSecret.length < 16 || webhookSecret.length > 4096 || /\s/.test(webhookSecret)))
        throw new DocHubError('Enter a valid webhook signing secret.')
      const encrypted_api_key = key ? encryptSecret(key, id, 'dochub') : previous.encrypted_api_key
      if (key) await apiClient(key, deps.request).call('/documents?perPage=1')
      const row = {
        ...previous,
        tenant_id: id,
        encrypted_api_key,
        key_suffix: key ? key.slice(-4) : previous.key_suffix,
        enabled: req.body.enabled !== false,
        encrypted_webhook_secret: webhookSecret
          ? encryptSecret(webhookSecret, id, 'dochub-webhook')
          : previous?.encrypted_webhook_secret || null,
        verified_at: key ? new Date().toISOString() : previous?.verified_at,
        updated_at: new Date().toISOString(),
      }
      const r = await deps.db.from('tenant_dochub_accounts').upsert(row)
      service.check(r.error)
      res.json({ ok: true })
    }),
  )
  app.post(
    '/api/account/dochub/test',
    ...admins,
    wrap(async (req, res) => {
      const api = await service.active(tenant(req))
      await api.call('/documents?perPage=1')
      res.json({
        ok: true,
        message:
          'API key and document read access verified. Upload and signing permissions are checked during preparation.',
      })
    }),
  )
  app.post(
    '/api/account/dochub/webhook',
    ...admins,
    wrap(async (req, res) => {
      const id = tenant(req),
        url = webhookUrl(id)
      if (!url) throw new DocHubError('Set APP_BASE_URL to your public HTTPS tracker URL on the server first.')
      const a = await service.account(id)
      if (a?.webhook_id)
        throw new DocHubError(
          'A webhook is already registered. Manage or rotate it in the DocHub developer portal and save its new secret here.',
          409,
        )
      const api = await service.active(id)
      const remote = await api.call('/webhooks', 'POST', {
        name: 'BA Client Ops Tracker',
        url,
        events: [
          'document.status_changed',
          'sign_request.created',
          'sign_request.voided',
          'signer.finalized',
          'signer.rejected',
        ],
      })
      if (!remote.secret || !remote.id)
        throw new DocHubError(
          'Webhook registration did not return a signing secret. Manage it in DocHub and enter the secret here.',
          502,
        )
      const r = await deps.db
        .from('tenant_dochub_accounts')
        .update({
          encrypted_webhook_secret: encryptSecret(remote.secret, id, 'dochub-webhook'),
          webhook_id: remote.id,
          webhook_url: url,
          updated_at: new Date().toISOString(),
        })
        .eq('tenant_id', id)
      if (r.error)
        throw new DocHubError(
          'The webhook was created but its secret could not be saved. Open the DocHub developer portal, rotate that webhook secret, and save it here before trying registration again.',
          503,
        )
      res.json({ ok: true })
    }),
  )
  app.get(
    '/api/dochub/status',
    ...scope,
    wrap(async (req, res) => {
      const a = await service.account(tenant(req))
      res.json({ configured: !!a, enabled: !!a?.enabled, webhookConfigured: !!a?.encrypted_webhook_secret })
    }),
  )
  app.get(
    '/api/dochub/revision',
    ...scope,
    wrap(async (req, res) => {
      res.json({ revision: await service.revision(tenant(req), String(req.query.taskId || '') || undefined) })
    }),
  )
  app.post(
    '/api/dochub/sync',
    ...scope,
    wrap(async (req, res) => {
      await service.scan(tenant(req), String(req.query.taskId || '') || undefined)
      res.json({ ok: true })
    }),
  )
  app.get(
    '/api/dochub/documents',
    ...scope,
    wrap(async (req, res) => {
      const id = tenant(req),
        result = await service.list(id, String(req.query.taskId || '') || undefined)
      const shown = documentFilter((await deps.load(id)).data, (req as any).authUser)
      result.documents = result.documents.filter(shown)
      let names = new Map<string, string>()
      if (result.documents.some((doc: any) => doc.createdBy && !doc.createdByName)) {
        const users = await deps.db.from('app_users').select('id,name,username').eq('organization_id', id)
        if (!users.error)
          names = new Map(
            (users.data || []).map((user: any) => [String(user.id), String(user.name || user.username || 'User')]),
          )
      }
      res.json({
        revision: result.revision,
        documents: result.documents.map((doc: any) =>
          publicDocument({
            ...doc,
            signers: doc.signers || [],
            events: doc.events || [],
            createdByName:
              doc.createdByName || names.get(String(doc.createdBy || '')) || (doc.createdBy ? 'Former user' : 'System'),
          }),
        ),
      })
    }),
  )
  app.post(
    '/api/dochub/prepare',
    ...scope,
    wrap(async (req, res) => {
      const u = write(req)
      res.json({ document: publicDocument(await service.prepare(tenant(req), u, req.body)) })
    }),
  )
  // Work Hub › DocHub: documents in the account's DocHub not tracked here yet, for everyone who can see DocHub.
  app.get(
    '/api/dochub/untracked',
    ...scope,
    wrap(async (req, res) => {
      res.json({ documents: await service.untracked(tenant(req), req.query.fresh === '1') })
    }),
  )
  app.get(
    '/api/dochub/untracked/:documentId',
    ...scope,
    wrap(async (req, res) => {
      res.json({ document: await service.preview(tenant(req), String(req.params.documentId)) })
    }),
  )
  app.post(
    '/api/dochub/track',
    ...scope,
    wrap(async (req, res) => {
      const u = write(req)
      res.json({ document: publicDocument(await service.track(tenant(req), u, req.body)) })
    }),
  )
  app.post(
    '/api/dochub/documents/:id/refresh',
    ...scope,
    visibleDocument,
    wrap(async (req, res) => {
      res.json({ document: publicDocument(await service.refresh(tenant(req), String(req.params.id))) })
    }),
  )
  app.post(
    '/api/dochub/documents/:id/signers/:signerId/notify',
    ...scope,
    visibleDocument,
    notificationLimiter,
    wrap(async (req, res) => {
      const actor = write(req)
      const signerId = String(req.params.signerId || '').trim()
      if (!signerId || signerId.length > 200) throw new DocHubError('Choose a valid signatory.')
      const document = await service.notifySigner(tenant(req), String(req.params.id), signerId, actor)
      res.json({ ok: true, document: publicDocument(document), message: 'DocHub reminder sent.' })
    }),
  )
  app.post(
    '/api/dochub/documents/:id/void',
    ...scope,
    visibleDocument,
    wrap(async (req, res) => {
      const actor = write(req)
      const document = await service.voidRequest(tenant(req), String(req.params.id), actor)
      res.json({ ok: true, document: publicDocument(document), message: 'Signature request voided.' })
    }),
  )
  app.delete(
    '/api/dochub/documents/:id',
    ...scope,
    visibleDocument,
    wrap(async (req, res) => {
      const actor = write(req)
      const result = await service.remove(tenant(req), String(req.params.id), actor)
      res.json({
        ok: true,
        ...result,
        message: result.stillInDocHub
          ? 'Removed from the tracker. The document is still in DocHub; delete it there if you no longer need it.'
          : 'Removed from the tracker.',
      })
    }),
  )
  app.post(
    '/api/dochub/documents/:id/recover',
    ...scope,
    visibleDocument,
    wrap(async (req, res) => {
      write(req)
      const id = tenant(req),
        key = String(req.params.id),
        documentId = String(req.body?.documentId || '').trim()
      if (!/^[a-zA-Z0-9_-]{3,120}$/.test(documentId)) throw new DocHubError('Enter the existing DocHub document ID.')
      await service.locked(`${id}:${key}`, async () => {
        const doc = await service.load(id, key)
        if (doc.documentId) throw new DocHubError('This preparation already has a DocHub document.', 409)
        const api = await service.active(id),
          remote = await api.call(`/documents/${docHubId(documentId)}`)
        if (remote.isTemplate) throw new DocHubError('Choose a regular document.')
        doc.documentId = documentId
        doc.status = 'UPLOADED'
        delete doc.fileData
        delete doc.uploadKey
        await service.save(id, doc)
      })
      res.json({ document: publicDocument(await service.refresh(id, key, true)) })
    }),
  )
  app.get(
    '/api/dochub/documents/:id/pdf',
    ...scope,
    visibleDocument,
    wrap(async (req, res) => {
      const doc = await service.load(tenant(req), String(req.params.id))
      const { buffer, fileName } = await service.signedPdf(tenant(req), doc)
      res.setHeader('Content-Type', 'application/pdf')
      res.setHeader('Content-Length', String(buffer.length))
      res.setHeader('Cache-Control', 'private, no-store')
      res.setHeader('Content-Disposition', signedPdfContentDisposition(fileName))
      res.send(buffer)
    }),
  )
  app.post(
    '/api/dochub/documents/:id/drive',
    ...scope,
    visibleDocument,
    wrap(async (req, res) => {
      write(req)
      res.json({ document: publicDocument(await service.saveToDrive(tenant(req), String(req.params.id))) })
    }),
  )
  return service
}

// Register BEFORE express.json(): the HMAC requires exact raw bytes.
export function registerDocHubWebhook(app: Express, deps: Deps, service: ReturnType<typeof createDocHubService>) {
  app.post(
    '/api/webhooks/dochub/:tenant',
    express.raw({ type: 'application/json', limit: '256kb' }),
    async (req, res) => {
      try {
        const tenant = String(req.params.tenant)
        if (!uuid.test(tenant) || !Buffer.isBuffer(req.body)) return void res.sendStatus(400)
        const account = await service.account(tenant)
        if (!account?.enabled || !account?.encrypted_webhook_secret) return void res.sendStatus(401)
        const secret = decryptSecret(account.encrypted_webhook_secret, tenant, 'dochub-webhook')
        if (!verifyDocHubWebhook(req.body, req.get('X-DocHub-Timestamp'), req.get('X-DocHub-Signature-256'), secret))
          return void res.sendStatus(401)
        const event = JSON.parse(req.body.toString('utf8'))
        if (event.id !== req.get('X-DocHub-Event-Id') || event.type !== req.get('X-DocHub-Event'))
          return void res.sendStatus(400)
        const org = await deps.organizationById(tenant)
        if (!org || org.status !== 'Active') return void res.sendStatus(403)
        if (event.type === 'webhook.ping') return void res.sendStatus(204)
        // The signed event is a refresh signal, never an authority to overwrite status or select another tenant.
        const documentId = String(event.data?.document?.id || ''),
          requestId = String(event.data?.sign_request?.id || '')
        const { documents: docs } = await service.list(tenant)
        const matched = docs.filter(
          (d: any) => (documentId && d.documentId === documentId) || (requestId && d.signRequestId === requestId),
        )
        for (const doc of matched) {
          const updated = await service.refresh(tenant, doc.id, true)
          if (updated.error) return void res.sendStatus(503)
        }
        res.sendStatus(204)
      } catch {
        res.sendStatus(503)
      }
    },
  )
}
