import type { ActivityLog, AppNotification, TaskEvidence, WorkItem } from '../../shared/types'
import { http } from '../../shared/http'

export const TASK_EVIDENCE_MAX_BYTES = 10 * 1024 * 1024

export type TaskEvidenceMutationResult = {
  item: WorkItem
  activity?: ActivityLog
  notifications?: AppNotification[]
  updatedAt?: string
}

function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error || new Error('Could not read the selected file.'))
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      if (comma < 0) reject(new Error('Could not encode the selected file.'))
      else resolve(result.slice(comma + 1))
    }
    reader.readAsDataURL(file)
  })
}

export async function uploadTaskEvidence(taskId: string, file: File): Promise<TaskEvidenceMutationResult> {
  if (file.size > TASK_EVIDENCE_MAX_BYTES) throw new Error('Evidence files must be 10 MB or smaller.')
  const dataBase64 = await fileToBase64(file)
  return http.post<TaskEvidenceMutationResult>(
    `/api/tasks/${encodeURIComponent(taskId)}/evidence`,
    { fileName: file.name, mimeType: file.type || 'application/octet-stream', fileSize: file.size, dataBase64 },
    { fallback: 'Could not upload evidence.' },
  )
}

export async function deleteTaskEvidence(taskId: string, evidenceId: string): Promise<TaskEvidenceMutationResult> {
  return http.delete<TaskEvidenceMutationResult>(
    `/api/tasks/${encodeURIComponent(taskId)}/evidence/${encodeURIComponent(evidenceId)}`,
    { bare: true, fallback: 'Could not delete evidence.' },
  )
}

export function taskEvidenceUrl(taskId: string, evidence: TaskEvidence) {
  return `/api/tasks/${encodeURIComponent(taskId)}/evidence/${encodeURIComponent(evidence.id)}`
}
