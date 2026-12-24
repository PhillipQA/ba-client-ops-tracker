/**
 * Keeping the workspace in step with the server: save conflicts, merged edits, recovery, signing in from a
 * stored session, and refreshing in the background.
 */
import { useVisiblePolling } from '../useVisiblePolling'
import { workspaceAutoRefreshAllowed } from '../activePolling'
import { useEffect, useState } from 'react'
import { getAuthSession } from '../../features/accounts/auth'
import {
  databaseProblem,
  hasUnsavedEdits,
  pendingCloudEdits,
  type WorkspaceMerged,
  WORKSPACE_MERGED,
  loadCloudStore,
  resetCloudSession,
  queueCloudStoreSave,
  resolveSaveClash,
  saveBeforeLeaving,
} from '../cloudStore'
import type { ClashChoice } from '../conflictChoice'
import { mergeWorkspace } from '../workspaceMerge'
import { type Store, normalizeStore, seedStore, STORE_SCHEMA_VERSION } from '../store'
import type { UiState } from './useUiState'
import {
  forgetCopy,
  forgetWorkspaceCopies,
  keepCopy,
  pendingEditsKey,
  readCopy,
  readWorkspaceCopy,
} from './workspaceCopy'
import { TASK_LAYOUTS } from '../../features/tasks/taskViews'
import { returnToMcp } from '../mcpReturn'

/** The workspace this browser keeps when the server has no database; an empty one when there is none to read. */
async function localWorkspace(organizationId?: string) {
  try {
    const kept = await readWorkspaceCopy(organizationId)
    if (kept) return normalizeStore(JSON.parse(kept), seedStore())
  } catch {
    /* Not readable: start empty. */
  }
  return seedStore()
}

/** The workspace comes only from the database, so nothing of it is shown until it is here. */
export type WorkspaceLoad = 'loading' | 'ready' | 'failed'

export function useCloudSync(ui: UiState) {
  const {
    authUser,
    storeRef,
    setSaveConflict,
    setCloudStatus,
    setCloudMessage,
    setStore,
    setRecoveringCloud,
    setLastCloudSync,
    resetToken,
    setAuthChecking,
    setAuthUser,
    setActionCenterScope,
    setClientLayout,
    setTaskLayout,
    setBoardGroup,
    setBoardShowSubtasks,
    setTaskCalendarDate,
    workspaceRefreshBusy,
    setRefreshingCloud,
    cloudStatus,
    view,
    selectedClientId,
    selectedProjectId,
  } = ui
  const [workspaceLoad, setWorkspaceLoad] = useState<WorkspaceLoad>('loading')
  const [loadAttempt, setLoadAttempt] = useState(0)
  useEffect(() => {
    const onConflict = (event: Event) => {
      const message = (event as CustomEvent<string>).detail
      // Kept for the Save conflict box's download, also after a reload, as it is now. If it cannot be kept, the draft
      // on screen still is.
      void keepCopy(
        pendingEditsKey(authUser?.organizationId),
        JSON.stringify(pendingCloudEdits<Store>() || storeRef.current),
      )
      setSaveConflict(message)
      setCloudStatus('error')
      setCloudMessage(message)
    }
    window.addEventListener('workspace-save-conflict', onConflict)
    return () => window.removeEventListener('workspace-save-conflict', onConflict)
  }, [authUser?.organizationId, setSaveConflict, setCloudMessage, setCloudStatus, storeRef])
  // Quick edits wait a moment so they are saved together: they go out at once when the page is hidden or left.
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') saveBeforeLeaving()
    }
    const leaving = (event: BeforeUnloadEvent) => {
      saveBeforeLeaving()
      // The browser asks first when the last save failed: those edits are nowhere but on this page.
      if (hasUnsavedEdits()) event.preventDefault()
    }
    window.addEventListener('pagehide', saveBeforeLeaving)
    window.addEventListener('beforeunload', leaving)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('pagehide', saveBeforeLeaving)
      window.removeEventListener('beforeunload', leaving)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [])
  // A save merged changes made elsewhere (another person, tab or capture): show them, keeping edits made since.
  useEffect(() => {
    const onMerged = (event: Event) => {
      const detail = (event as CustomEvent<WorkspaceMerged>).detail
      const merged = mergeWorkspace(detail.saved as Store, storeRef.current, detail.data as Store)
      if (!merged.ok) {
        // The person changed the same field meanwhile. Their screen cannot show the other changes, and saving it as it
        // is would undo them: refuse, so saving stops and the Save conflict box appears (see cloudStore).
        detail.clash = merged.clash
        event.preventDefault()
        return
      }
      const next = normalizeStore(merged.data, seedStore())
      storeRef.current = next
      setStore(next)
    }
    window.addEventListener(WORKSPACE_MERGED, onMerged)
    return () => window.removeEventListener(WORKSPACE_MERGED, onMerged)
  }, [setStore, storeRef])

  const recoverCloud = async () => {
    setRecoveringCloud(true)
    try {
      const pendingKey = pendingEditsKey(authUser?.organizationId)
      const activePending = pendingCloudEdits<Store>()
      const pending = activePending
        ? JSON.stringify(activePending, null, 2)
        : (await readCopy(pendingKey)) || JSON.stringify(storeRef.current, null, 2)
      // Downloaded first: the download is the copy that matters, and keeping one in this browser can fail.
      const url = URL.createObjectURL(new Blob([pending], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `pending-workspace-edits-${Date.now()}.json`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      void keepCopy(pendingKey, pending)
      const result = await loadCloudStore<Store>({ recover: true })
      if (!result.configured || !result.data)
        throw new Error('The latest workspace could not be loaded. Your pending edits are retained.')
      const next = normalizeStore(result.data, seedStore())
      storeRef.current = next
      setStore(next)
      void forgetCopy(pendingKey)
      setLastCloudSync(result.updatedAt || '')
      setSaveConflict('')
      setCloudStatus('synced')
      setCloudMessage('Latest workspace loaded. Reapply your edits from the downloaded copy.')
    } catch (error) {
      setCloudMessage(error instanceof Error ? error.message : 'Reload failed.')
    } finally {
      setRecoveringCloud(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    if (resetToken !== null) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
      setAuthChecking(false)
      return
    }
    void getAuthSession()
      .then(user => {
        // Already signed in and connecting an AI app: straight back to its connection page.
        if (!cancelled && !returnToMcp(user)) setAuthUser(user)
      })
      .catch(error => {
        console.error(error)
      })
      .finally(() => {
        if (!cancelled) setAuthChecking(false)
      })
    return () => {
      cancelled = true
    }
  }, [setAuthChecking, setAuthUser])

  useEffect(() => {
    setActionCenterScope('mine')
  }, [authUser?.id, authUser?.organizationId, setActionCenterScope])

  useEffect(() => {
    if (!authUser) {
      setClientLayout('tiles')
      return
    }
    try {
      const saved = localStorage.getItem(`ba-client-layout:${authUser.organizationId}:${authUser.id}`)
      setClientLayout(saved === 'list' || saved === 'table' ? saved : 'tiles')
    } catch {
      setClientLayout('tiles')
    }
  }, [authUser?.id, authUser?.organizationId, setClientLayout])

  useEffect(() => {
    setTaskLayout('table')
    setBoardGroup('status')
    setBoardShowSubtasks(false)
    setTaskCalendarDate('due')
    if (!authUser) return
    try {
      const saved = JSON.parse(
        localStorage.getItem(`ba-task-view:${authUser.organizationId}:${authUser.id}`) || '{}',
      ) as { layout?: string; group?: string; subtasks?: boolean; calendarDate?: string }
      setTaskLayout(TASK_LAYOUTS.find(layout => layout === saved.layout) || 'table')
      setTaskCalendarDate(saved.calendarDate === 'followUp' ? 'followUp' : 'due')
      setBoardGroup(saved.group === 'waiting' ? 'waiting' : 'status')
      setBoardShowSubtasks(saved.subtasks === true)
    } catch {
      /* Defaults already applied. */
    }
  }, [authUser?.id, authUser?.organizationId, setBoardGroup, setTaskLayout, setBoardShowSubtasks, setTaskCalendarDate])

  useEffect(() => {
    resetCloudSession()
    setSaveConflict('')
    setWorkspaceLoad('loading')
    if (!authUser) return
    if (authUser.accountType === 'platform') {
      setWorkspaceLoad('ready')
      setStore(seedStore())
      setCloudStatus('synced')
      setCloudMessage('Internal Admin · control plane')
      setLastCloudSync('')
      return
    }
    let cancelled = false
    const connectCloud = async () => {
      setCloudStatus('checking')
      setCloudMessage('Loading from the database…')
      setStore(seedStore())
      void readCopy(pendingEditsKey(authUser.organizationId)).then(pendingKept => {
        if (pendingKept && !cancelled)
          setSaveConflict(
            'A pending copy from a previous save conflict is available. Download it and reapply the needed edits to the latest workspace.',
          )
      })
      try {
        const result = await loadCloudStore<Store>()
        if (cancelled) return
        if (!result.configured) {
          // A server without a database: this browser's copy is the workspace.
          const local = await localWorkspace(authUser.organizationId)
          if (cancelled) return
          setStore(local)
          setCloudStatus('local')
          setCloudMessage('Local browser storage')
          setWorkspaceLoad('ready')
          return
        }
        if (result.data) {
          const sourceVersion = Number((result.data as Partial<Store>).schemaVersion || 0)
          const cloud = normalizeStore(result.data, seedStore())
          setStore(cloud)
          setLastCloudSync(result.updatedAt || new Date().toISOString())
          setCloudMessage('Database synced')
          setCloudStatus('synced')
          setWorkspaceLoad('ready')
          // Copies older versions of the app kept in this browser are not used any more.
          void forgetWorkspaceCopies(authUser.organizationId)
          if (sourceVersion < STORE_SCHEMA_VERSION) {
            void queueCloudStoreSave(cloud).catch(error =>
              console.error('Could not save migrated tracker data:', error),
            )
          }
          return
        }
        // A new database: it starts from what this browser kept while there was none.
        const local = await localWorkspace(authUser.organizationId)
        if (cancelled) return
        const saved = await queueCloudStoreSave(local)
        if (cancelled) return
        setStore(local)
        setLastCloudSync(saved.updatedAt || new Date().toISOString())
        setCloudMessage('Database initialized from this browser')
        setCloudStatus('synced')
        setWorkspaceLoad('ready')
        void forgetWorkspaceCopies(authUser.organizationId)
      } catch (error) {
        if (cancelled) return
        console.error(error)
        setCloudStatus('error')
        setCloudMessage(databaseProblem(error, 'The database did not answer.'))
        setWorkspaceLoad('failed')
      }
    }
    void connectCloud()
    return () => {
      cancelled = true
    }
  }, [authUser?.id, loadAttempt, setCloudStatus, setStore, setSaveConflict, setCloudMessage, setLastCloudSync])

  const refreshWorkspace = async (manual = false, signal?: AbortSignal) => {
    if (!authUser || authUser.accountType === 'platform' || workspaceRefreshBusy.current) return
    workspaceRefreshBusy.current = true
    if (manual) setRefreshingCloud(true)
    try {
      const result = await loadCloudStore<Store>({ onlyIfChanged: !manual, signal })
      if (signal?.aborted || !result.configured) return
      if (result.data) {
        const refreshed = normalizeStore(result.data, seedStore())
        storeRef.current = refreshed
        setStore(refreshed)
        setLastCloudSync(result.updatedAt || new Date().toISOString())
        setCloudStatus('synced')
        setCloudMessage('Database synced')
      }
    } catch (error) {
      if (!signal?.aborted) {
        console.error('Workspace refresh failed:', error)
        if (manual) setCloudMessage(error instanceof Error ? error.message : 'Could not refresh the workspace.')
      }
    } finally {
      workspaceRefreshBusy.current = false
      if (manual) setRefreshingCloud(false)
    }
  }
  useVisiblePolling(signal => refreshWorkspace(false, signal), {
    enabled: Boolean(
      authUser &&
        authUser.accountType !== 'platform' &&
        (cloudStatus === 'synced' || cloudStatus === 'saving') &&
        workspaceAutoRefreshAllowed(view, selectedClientId, selectedProjectId),
    ),
    interval: 5 * 60_000,
    scope: `${authUser?.id}:${view}:${selectedClientId || ''}:${selectedProjectId || ''}`,
    events: ['dochub-updated'],
  })

  /**
   * Settles a save conflict for the one record it is about (Phase 4B): keep this browser's version or take the other
   * one. Returns the next clashing record, if any, for the next choice; otherwise saving resumes.
   */
  const settleConflict = async (choice: ClashChoice) => {
    const result = await resolveSaveClash<Store>(choice)
    if (!result.done) return result.next
    void forgetCopy(pendingEditsKey(authUser?.organizationId))
    setSaveConflict('')
    setLastCloudSync(result.saved.updatedAt || new Date().toISOString())
    setCloudStatus('synced')
    setCloudMessage('Database synced')
    return undefined
  }

  /** Loads the workspace again after it could not be loaded. */
  const retryLoad = () => setLoadAttempt(attempt => attempt + 1)

  return { recoverCloud, refreshWorkspace, retryLoad, settleConflict, workspaceLoad }
}

export type CloudSync = ReturnType<typeof useCloudSync>
