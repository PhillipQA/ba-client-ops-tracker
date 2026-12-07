import type { AppNotification, WorkItem } from '../../shared/types'
import { http } from '../../shared/http'

export type TaskCommentMutationResult = {
  item: WorkItem
  notifications?: AppNotification[]
  updatedAt?: string
}

export async function addTaskComment(taskId: string, text: string): Promise<TaskCommentMutationResult> {
  return http.post<TaskCommentMutationResult>(
    `/api/tasks/${encodeURIComponent(taskId)}/comments`,
    { text },
    { fallback: 'Comment could not be saved.' },
  )
}
