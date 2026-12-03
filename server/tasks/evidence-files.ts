/** Evidence files people attach (task evidence, test run evidence): allowed types, safe names, and the 10 MB limit. */

export const TASK_EVIDENCE_MAX_BYTES = 10 * 1024 * 1024

export const TASK_EVIDENCE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/x-zip-compressed',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
])

export function safeEvidenceFileName(value: unknown) {
  const source = typeof value === 'string' ? value.trim() : ''
  const fileName = source.split(/[\\/]/).pop() || 'evidence-file'
  return (
    fileName
      .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
      .replace(/\s+/g, ' ')
      .slice(0, 140) || 'evidence-file'
  )
}

export function normalizedEvidenceMimeType(rawMimeType: unknown, fileName: string) {
  const mimeType = String(rawMimeType || '')
    .trim()
    .toLowerCase()
  if (TASK_EVIDENCE_MIME_TYPES.has(mimeType)) return mimeType
  const extension = fileName.toLowerCase().split('.').pop() || ''
  const byExtension: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    pdf: 'application/pdf',
    txt: 'text/plain',
    csv: 'text/csv',
    zip: 'application/zip',
    doc: 'application/msword',
    xls: 'application/vnd.ms-excel',
    ppt: 'application/vnd.ms-powerpoint',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  }
  return byExtension[extension] || mimeType || 'application/octet-stream'
}

export function evidenceBase64(value: unknown) {
  const raw = typeof value === 'string' ? value.replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '') : ''
  if (!raw || !/^[A-Za-z0-9+/=]+$/.test(raw)) throw new Error('The evidence file data is invalid.')
  const buffer = Buffer.from(raw, 'base64')
  if (!buffer.length) throw new Error('The evidence file is empty.')
  if (buffer.length > TASK_EVIDENCE_MAX_BYTES) throw new Error('Evidence files must be 10 MB or smaller.')
  return buffer
}
