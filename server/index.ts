import './core/env'
import { createDocHubService, registerDocHubRoutes, registerDocHubWebhook } from './integrations/dochub'
import { registerBrdRoutes } from './documents/brd-documents'
import { registerFsdRoutes } from './documents/fsd-documents'
import { registerTestCaseRoutes } from './documents/testcase-documents'
import { registerRtmAiRoutes } from './documents/rtm-ai'
import { registerRtmTestCaseRoutes } from './requirements/rtm-test-cases'
import { registerRtmTestCaseAiRoutes } from './requirements/rtm-test-case-ai'
import { runTenantAi } from './ai/tenant-ai'
import { describeAiFailure } from './ai/ai-failure'
import { registerRtmTestRunRoutes } from './requirements/rtm-test-runs'
import { registerRtmDefectRoutes } from './requirements/rtm-defects'
import { registerRtmReleaseRoutes } from './requirements/rtm-releases'
import { registerRtmQaDashboardRoutes } from './requirements/rtm-qa-dashboard'
import { registerSignoffRoutes } from './documents/signoff-documents'
import { registerAccountUsers } from './accounts/account-users'
import express from 'express'
import path from 'node:path'
import { compressJson } from './platform/compression'
import { registerStaticSite } from './platform/static-site'
import { registerTaskViewRoutes } from './workspace/task-view-routes'
import { requirePlatformAdmin } from './platform/platform-auth'
import { registerPlatformSettings } from './platform/platform-settings'
import { aiProviderName, normalizeAiConfig, registerIntegrationRoutes } from './integrations/tenant-integrations'
import { registerAiAgentRoutes } from './ai/ai-agent-manager'
import { createServer as createViteServer } from 'vite'
import { dateKeyInTimeZone } from './services/follow-up-rollover'
import { reconcileNotifications } from './services/notification-engine'
import { registerGoogleCalendarRoutes } from './integrations/google-calendar'
import { registerCommunications } from './integrations/communications'
import { DEFAULT_SEEDS_URL } from './seeds/seeds-client'
import { registerSeedsRoutes } from './seeds/seeds-routes'
import { registerWorkflowRoutes } from './workspace/workflow-routes'
import { WorkspaceRaceError } from './services/workspace-guard'
import { registerTrackerRoutes } from './trackers/trackers'
import { trackerTaskCreator, trackerTaskUpdater } from './trackers/tracker-task-updates'
import { SEEDS_ACTOR } from './seeds/seeds-sync'
import { LifecycleError } from '../src/features/tasks/lifecycle'
import { registerEmailTemplateRoutes } from './integrations/email-templates'
import { registerCustomReportRoutes } from './reports/custom-reports'
import { registerTrackerTemplateRoutes } from './trackers/tracker-templates'
import { authRequestDiagnostics, configureHttpServer } from './auth/auth-transport'
import { securityHeaders } from './auth/security-headers'
import { jsonBodies } from './auth/body-limits'
import { followUpTimeZone, isProduction, port, projectRoot } from './core/config'
import { db } from './core/database'
import {
  bootstrapPasswordUsable,
  loadSession,
  requireAuth,
  requireTenantWorkspace,
  safeUser,
  secureHashPassword,
  sessionFromRequest,
  sessions,
  type SessionUser,
} from './core/auth'
import {
  authoritativeWorkEvents,
  commitTenantState,
  loadTenantState,
  normalizedSchemaStatus,
  onTenantCommitted,
  organizationById,
  TenantSaveError,
  verifyTenantUserPassword,
} from './core/tenant-state'
import { aiAgents, integrations } from './core/services'
import {
  bxiCoreBootstrapPassword,
  defaultTaskSettings,
  internalAdminBootstrapPassword,
  openTaskStatus,
} from './core/constants'
import {
  discordRuntimes,
  discordStatusPayload,
  discordUserWindows,
  reconcileDiscord,
  reconnectDiscord,
  registerDiscordRoutes,
  setDiscordCapture,
} from './integrations/discord'
import { loginLimiter } from './auth/rate-limits'
import { registerAuthRoutes } from './auth/auth-routes'
import { registerStoreRoutes } from './workspace/store-routes'
import { registerInternalAdminRoutes } from './platform/internal-admin'
import { registerAssistantRoutes } from './ai/assistant-routes'
import { createMemoryStore, registerMemoryRoutes } from './ai/assistant-memory'
import { registerBriefRoutes } from './ai/brief-routes'
import { registerSqlAssistRoutes } from './ai/sql-assist-routes'
import { createTimerStore, registerTimerRoutes } from './tasks/task-timers'
import { createPreferenceStore, registerActionCenterRoutes } from './workspace/action-center-routes'
import { registerDrfRoutes } from './documents/drf-documents'
import { registerTaskRoutes } from './tasks/task-routes'
import { registerTaskWriteRoutes } from './tasks/task-write-routes'
import { registerMcpRoutes } from './mcp/mcp-routes'

/**
 * Saves work the server changed for a person (a subtask made from an email, a subtask completed by a tick in a Google
 * Sheet), with its work history and notifications, like that person's own save.
 */
function commitServerWork(id: string, next: any, user: SessionUser, reason: string, current: any) {
  const workEvents = authoritativeWorkEvents(current, next, user)
  const priorIds = new Set(
    (Array.isArray(current.workEvents) ? current.workEvents : []).map((event: any) => String(event.id)),
  )
  const newEventIds = workEvents
    .filter((event: any) => !priorIds.has(String(event.id)))
    .map((event: any) => String(event.id))
  const notified = reconcileNotifications(
    { ...next, workEvents },
    { today: dateKeyInTimeZone(new Date(), followUpTimeZone), newEventIds },
  ).state
  return commitTenantState(id, notified, user, reason, current)
}

const app = express()

// Render and similar hosts terminate TLS at a trusted reverse proxy.
app.set('trust proxy', 1)
app.disable('x-powered-by')
app.use(securityHeaders({ production: isProduction }))

app.use('/api/auth', authRequestDiagnostics)

const docHubDeps: Parameters<typeof createDocHubService>[0] = {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  organizationById,
  load: loadTenantState,
  commit: commitTenantState,
  // A task made for a document in Work Hub › DocHub is saved like the person's own, with its work history.
  commitWork: (id, next, actor, reason, current) => commitServerWork(id, next, actor as SessionUser, reason, current),
  openStatus: openTaskStatus,
  today: () => dateKeyInTimeZone(new Date(), followUpTimeZone),
}
const docHubService = createDocHubService(docHubDeps)
registerDocHubWebhook(app, docHubDeps, docHubService)
// The request's sign-in is read from the database when this server does not hold it (made on another instance or
// before a restart) or has not checked it for a minute (signed out elsewhere). Every check below reads that copy.
app.use(loadSession)
// Large JSON bodies only for signed-in requests; sign-in and anonymous requests get a small limit (see body-limits).
app.use(jsonBodies({ json: express.json, signedIn: req => Boolean(sessionFromRequest(req).user) }))
// Large JSON answers (the workspace, tracker rows, reports) go out compressed when the browser accepts it.
app.use('/api', compressJson())

registerAuthRoutes(app)

registerStoreRoutes(app)

registerInternalAdminRoutes(app)

// What each person asked the BA Assistant to remember.
const assistantMemory = createMemoryStore(db)
registerMemoryRoutes(app, { store: assistantMemory })
// The assistant reads trackers through the tracker routes (registered below), with the same access rules.
registerAssistantRoutes(app, {
  memory: assistantMemory,
  trackers: (tenant, user, pick) => trackers.trackersFor(tenant, user, pick),
  emails: (tenant, userId) => communications.recentEmails(tenant, userId),
  email: (tenant, userId, id) => communications.emailFor(tenant, userId, id),
})
// Each person's task timers.
const taskTimers = createTimerStore(db)
registerTimerRoutes(app, { store: taskTimers })
registerSqlAssistRoutes(app)
registerBriefRoutes(app, {
  trackers: (tenant, user, pick) => trackers.trackersFor(tenant, user, pick),
  waitingEmails: (tenant, userId, since) => communications.waitingEmails(tenant, userId, since),
})

registerBrdRoutes(app, {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  aiAgents,
  templatePath: path.join(projectRoot, 'templates', 'brd-template.docx'),
})

registerFsdRoutes(app, {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  aiAgents,
  logoPath: path.join(projectRoot, 'templates', 'fsd-logo.png'),
})

registerTestCaseRoutes(app, { requireAuth, requireTenant: requireTenantWorkspace, aiAgents })
registerRtmAiRoutes(app, { requireAuth, requireTenant: requireTenantWorkspace, aiAgents, load: loadTenantState })
registerRtmTestCaseRoutes(app, { db, requireAuth, requireTenant: requireTenantWorkspace, load: loadTenantState })
registerRtmTestCaseAiRoutes(app, {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  load: loadTenantState,
  aiAgents,
  runAi: runTenantAi,
  describe: config => ({
    provider: normalizeAiConfig(config).provider,
    name: aiProviderName(config) || 'AI',
    model: normalizeAiConfig(config).model,
  }),
})
// Evidence files of test runs go to the account's Drive (set up further down; looked up per request).
registerRtmTestRunRoutes(app, {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  load: loadTenantState,
  drive: () => communications.driveFiler,
})
registerRtmDefectRoutes(app, { db, requireAuth, requireTenant: requireTenantWorkspace, load: loadTenantState })
registerRtmReleaseRoutes(app, { db, requireAuth, requireTenant: requireTenantWorkspace, load: loadTenantState })
registerRtmQaDashboardRoutes(app, { db, requireAuth, requireTenant: requireTenantWorkspace, load: loadTenantState })
// Connected Google Sheets read as the person who connected them, through the same Google sign-in as Gmail (registered below).
const trackers = registerTrackerRoutes(app, {
  db,
  timeZone: followUpTimeZone,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  load: loadTenantState,
  commit: (id, next, actor, reason, current) => commitServerWork(id, next, actor as SessionUser, reason, current),
  googleAccess: (tenantId, userId) => communications.googleAccess(tenantId, userId),
  // Jarvis drafts checks for a ticket in a QA ticket queue's Test view.
  jarvis: async (tenantId, instructions, input) => {
    const ai = await aiAgents.active(tenantId, 'ba_assistant')
    if (!ai) return null
    try {
      return await runTenantAi(ai.secret, ai.config, instructions, input, 45000, 4000)
    } catch (error) {
      console.error(describeAiFailure(error, 'Jarvis QA checklist').log)
      throw error
    }
  },
  // Looked up when a Sheet is made: the Drive is set up further down, with the rest of communications.
  drive: {
    ready: tenantId => communications.driveFiler.ready(tenantId),
    sheet: job => {
      const make = communications.driveFiler.sheet
      if (!make) throw new Error('Google Drive is not available.')
      return make(job)
    },
  },
  // A box ticked or unticked in a connected Sheet completes or reopens the subtask in that cell, as whoever synced.
  updateTasks: trackerTaskUpdater({
    load: loadTenantState,
    commit: (id, next, actor, reason, current) => commitServerWork(id, next, actor as SessionUser, reason, current),
    today: () => dateKeyInTimeZone(new Date(), followUpTimeZone),
    retryable: error => error instanceof LifecycleError || (error instanceof TenantSaveError && error.status === 409),
  }),
  // Tasks for the rows of new Seeds projects, saved as the Seeds sync (the only caller).
  createTasks: trackerTaskCreator({
    load: loadTenantState,
    commit: (id, next, actor, reason, current) =>
      commitServerWork(id, next, (actor.id === SEEDS_ACTOR.id ? SEEDS_ACTOR : actor) as SessionUser, reason, current),
    today: () => dateKeyInTimeZone(new Date(), followUpTimeZone),
    retryable: error => error instanceof LifecycleError || (error instanceof TenantSaveError && error.status === 409),
  }),
})
// A completed or reopened task updates the tracker rows linked to it, and their Sheet when the column comes from one.
onTenantCommitted((tenantId, before, after, actor) => trackers.onWorkspaceSaved(tenantId, before, after, actor))
registerEmailTemplateRoutes(app, { db, requireAuth, requireTenant: requireTenantWorkspace })
registerCustomReportRoutes(app, { db, requireAuth, requireTenant: requireTenantWorkspace })
// Each person's Action Center layout, and a job role's starting layout.
registerActionCenterRoutes(app, {
  store: createPreferenceStore(db),
  load: loadTenantState,
  commit: commitTenantState,
})
// Each person's saved Tasks views, in the same per-person preferences.
registerTaskViewRoutes(app, { store: createPreferenceStore(db) })
registerWorkflowRoutes(app, {
  requireAuth,
  requireTenant: requireTenantWorkspace,
  load: loadTenantState,
  commit: commitTenantState,
  defaults: defaultTaskSettings,
})
registerSeedsRoutes(app, {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  load: loadTenantState,
  commit: commitTenantState,
  raced: error => error instanceof WorkspaceRaceError || (error instanceof TenantSaveError && error.raced),
  openStatus: openTaskStatus,
  today: () => dateKeyInTimeZone(new Date(), followUpTimeZone),
  token: () => (process.env.SEEDS_API_TOKEN || '').trim(),
  apiUrl: () => (process.env.SEEDS_API_URL || '').trim() || DEFAULT_SEEDS_URL,
  googleClientId: () => (process.env.SEEDS_GOOGLE_CLIENT_ID || '').trim(),
}).start()
registerTrackerTemplateRoutes(app, { db, requireAuth, requireTenant: requireTenantWorkspace })

registerSignoffRoutes(app, {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  templatePath: path.join(projectRoot, 'templates', 'signoff-template.docx'),
  goLiveTemplatePath: path.join(projectRoot, 'templates', 'golive-template.docx'),
  templatePaths: {
    uat: path.join(projectRoot, 'templates', 'uat-template.docx'),
    uatdeploy: path.join(projectRoot, 'templates', 'uatdeploy-template.docx'),
    training: path.join(projectRoot, 'templates', 'training-template.docx'),
  },
})

registerDrfRoutes(app)

registerDiscordRoutes(app)

registerAccountUsers(app, {
  requireAuth,
  requireTenant: requireTenantWorkspace,
  organizationById,
  load: loadTenantState,
  commit: commitTenantState,
  hashPassword: secureHashPassword,
  verifyCurrentPassword: verifyTenantUserPassword,
  refreshSessions(organizationId, account, organization, passwordChanged) {
    for (const [token, session] of sessions) {
      if (session.organizationId !== organizationId || session.id !== account.id) continue
      if (account.status !== 'Active' || passwordChanged) sessions.delete(token)
      else sessions.set(token, safeUser(account, organization))
    }
  },
})
registerPlatformSettings(app, {
  db,
  requireAuth,
  requirePlatformAdmin,
  organizationById,
  loadTenantState,
  normalizedSchemaStatus,
  defaultTaskSettings,
  commitTenantState,
  integrations,
})
registerDocHubRoutes(app, docHubDeps, docHubService)
registerIntegrationRoutes(app, {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  organizationById,
  store: integrations,
  reconnect: reconnectDiscord,
  status: discordStatusPayload,
})
registerAiAgentRoutes(app, { requireAuth, requirePlatformAdmin, manager: aiAgents })
registerGoogleCalendarRoutes(app, {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  requirePlatformAdmin,
  organizationById,
  sessionFromRequest,
  sessionByToken: token => sessions.get(token) || null,
})

const communications = registerCommunications(app, {
  db,
  requireAuth,
  requireTenant: requireTenantWorkspace,
  sessionFromRequest,
  sessionByToken: token => sessions.get(token) || null,
  requirePlatformAdmin,
  organizationById,
  load: loadTenantState,
  commit: commitServerWork,
  openStatus: openTaskStatus,
})

// Fully signed DocHub documents are filed into the shared Google Drive by the same filer.
docHubDeps.driveFiler = communications.driveFiler
// Discord messages are saved through the same communications store.
setDiscordCapture((message, organizationId) => communications.captureDiscord(message, organizationId))

// Task evidence goes to the same shared Google Drive when it is connected.
registerTaskRoutes(app, { drive: () => communications.driveFiler })
// Creating tasks and the safe task changes, for callers other than the task screens (the MCP server's tools).
registerTaskWriteRoutes(app, { commitWork: commitServerWork })
// The MCP server and its OAuth sign-in, so AI apps such as Claude can work in a person's account (see server/mcp).
registerMcpRoutes(app)

if (!isProduction) {
  const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' })
  app.use(vite.middlewares)
} else {
  const dist = path.join(projectRoot, 'dist')
  registerStaticSite(app, dist)
}

// Sign-ins kept in the database (schema v47) are loaded, so a restart or deploy signs no one out, and signing a person
// out everywhere (account disabled, password changed) reaches every one of their sessions.
void sessions.restore().then(count => {
  if (count) console.log(`Restored ${count} sign-in${count === 1 ? '' : 's'} from the database.`)
})
// With more than one instance: sign-ins made, and signed out, on the others are picked up every minute.
const sessionSyncTimer = setInterval(() => void sessions.restore(), 60_000)
sessionSyncTimer.unref()
const server = app.listen(port, () => {
  console.log(`BA Client Ops Tracker running on http://localhost:${port}`)
  console.log(`HTTP timeouts: keepAlive=${server.keepAliveTimeout}ms, headers=${server.headersTimeout}ms`)
  if (isProduction && !bootstrapPasswordUsable(internalAdminBootstrapPassword)) {
    console.warn(
      'SECURITY: INTERNAL_ADMIN_BOOTSTRAP_PASSWORD is not configured with 12+ characters. It is required only while the Internal Admin account is in bootstrap state.',
    )
  }
  if (isProduction && !bootstrapPasswordUsable(bxiCoreBootstrapPassword)) {
    console.warn(
      'SECURITY: BXI_CORE_BOOTSTRAP_PASSWORD is not configured with 12+ characters. It is required only while the initial BXI-Core Admin account is in bootstrap state.',
    )
  }
  void reconcileDiscord()
})
configureHttpServer(server)

// Expired sessions and old login-failure counters are dropped even if nobody presents them again.
const housekeepingTimer = setInterval(() => {
  sessions.prune()
  loginLimiter.prune()
}, 5 * 60_000)
housekeepingTimer.unref()

const discordTimer = setInterval(() => {
  const now = Date.now()
  for (const [id, value] of discordUserWindows) if (now - value.startedAt > 60000) discordUserWindows.delete(id)
}, 30000)
discordTimer.unref()
process.on('SIGTERM', () => {
  clearInterval(discordTimer)
  for (const runtime of discordRuntimes.values()) void runtime.client.destroy()
  // Sign-ins and sign-outs still being written are finished first, briefly.
  void Promise.race([sessions.flush(), new Promise(resolve => setTimeout(resolve, 2000))]).finally(() =>
    process.exit(0),
  )
})
