import type { Express, RequestHandler } from 'express'
import { readFile } from 'node:fs/promises'
import rateLimit from 'express-rate-limit'
import { documentGuard } from './document-access'
import {
  aiProviderName,
  documentTemplateRow,
  IntegrationError,
  normalizeAiConfig,
} from '../integrations/tenant-integrations'
import type { createAiAgentManager } from '../ai/ai-agent-manager'
import { runTenantAi } from '../ai/tenant-ai'
import { AI_UNAVAILABLE } from '../ai/ai-messages'
import { renderFsdDocx } from './fsd-export'
import {
  cleanFsdSections,
  coreInstructions,
  featureInstructions,
  openItemsInstructions,
  readCoreReply,
  readFeatureReply,
  readOpenItemsReply,
  sourcesForPrompt,
  validateFsdDetails,
  validateFsdWriteInput,
} from './fsd-writer'
import type { FsdCoreResult, FsdFeatureResult } from '../../src/features/documents/fsd-model'
import { documentOutputName } from '../../src/features/documents/documentFilename'

export { validateFsdDetails }

/** Each writing step may take a few minutes on a long source set. */
const WRITE_TIMEOUT = 240000
const CORE_TOKENS = 24000
const FEATURE_TOKENS = 20000
const OPEN_ITEM_TOKENS = 8000

export function registerFsdRoutes(
  app: Express,
  deps: {
    db: any
    requireAuth: RequestHandler
    requireTenant: RequestHandler
    aiAgents: ReturnType<typeof createAiAgentManager>
    logoPath: string
  },
) {
  const scope = [deps.requireAuth, deps.requireTenant, documentGuard]
  const active = async (req: any) => {
    const ai = await deps.aiAgents.active(req.authUser.organizationId, 'document')
    if (!ai) throw new IntegrationError(AI_UNAVAILABLE.document, 503)
    return ai
  }
  const fail = (res: any, e: unknown, fallback: string) =>
    res.status(e instanceof IntegrationError ? e.status : 502).json({
      error: e instanceof IntegrationError ? e.message : fallback,
    })
  // One document takes one core step plus one step per feature, so the limit allows a few documents a minute.
  const limiter = rateLimit({
    windowMs: 60000,
    limit: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many FSD requests. Wait a minute and try again.' },
  })

  app.get('/api/documents/fsd/provider', ...scope, async (req, res) => {
    try {
      const ai = await deps.aiAgents.active((req as any).authUser.organizationId, 'document')
      res.json(
        ai ? { enabled: true, ...normalizeAiConfig(ai.config), name: aiProviderName(ai.config) } : { enabled: false },
      )
    } catch {
      res.status(503).json({ error: 'Account AI settings are unavailable.' })
    }
  })

  // Step 1: the shared sections, the features to detail, and open items.
  app.post('/api/documents/fsd/core', ...scope, limiter, async (req, res) => {
    try {
      const input = validateFsdWriteInput(req.body)
      const ai = await active(req)
      const reply = await runTenantAi(
        ai.secret,
        ai.config,
        coreInstructions(input),
        sourcesForPrompt(input.sources),
        WRITE_TIMEOUT,
        CORE_TOKENS,
      )
      const core = readCoreReply(reply, input)
      const result: FsdCoreResult = {
        ...core,
        provider: aiProviderName(ai.config),
        model: normalizeAiConfig(ai.config).model,
      }
      res.json(result)
    } catch (e) {
      fail(res, e, 'The FSD could not be written. Check the Document Agent key, model access, quota and connection.')
    }
  })

  // Step 2: one feature's section. Run once per feature; a failed feature can be run again on its own.
  app.post('/api/documents/fsd/feature', ...scope, limiter, async (req, res) => {
    try {
      const input = validateFsdWriteInput(req.body)
      const plan = Array.isArray(req.body?.plan) ? req.body.plan.slice(0, 10) : []
      const index = Number(req.body?.index)
      if (!plan.length || !Number.isInteger(index) || index < 0 || index >= plan.length)
        throw new IntegrationError('Choose the feature to write.')
      const features = plan.map((f: any) => ({
        name:
          String(f?.name || '')
            .slice(0, 120)
            .trim() || 'Feature',
        summary: String(f?.summary || '').slice(0, 400),
      }))
      const functional = String(req.body?.functional || '').slice(0, 60000)
      const reference = String(req.body?.reference || '').slice(0, 60000)
      const raised = (Array.isArray(req.body?.raised) ? req.body.raised : [])
        .slice(0, 200)
        .map((q: unknown) => String(q).slice(0, 500))
      const ai = await active(req)
      const feature = features[index]
      const reply = await runTenantAi(
        ai.secret,
        ai.config,
        featureInstructions(input, feature, index, features, functional, reference, raised),
        sourcesForPrompt(input.sources),
        WRITE_TIMEOUT,
        FEATURE_TOKENS,
      )
      const result: FsdFeatureResult = readFeatureReply(reply, `5.${index + 1} ${feature.name}`)
      res.json(result)
    } catch (e) {
      fail(res, e, 'This feature could not be written. Try again.')
    }
  })

  // Step 3: the open items raised by every step, merged into one short list. The page keeps its own list if this fails.
  app.post('/api/documents/fsd/open-items', ...scope, limiter, async (req, res) => {
    try {
      const details = validateFsdDetails(req.body?.details)
      const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 400).map((i: any) => ({
        section: String(i?.section || '').slice(0, 200),
        question: String(i?.question || '').slice(0, 1000),
      }))
      if (!items.length) return void res.json({ items: [] })
      const ai = await active(req)
      const reply = await runTenantAi(
        ai.secret,
        ai.config,
        openItemsInstructions({ details }),
        items.map((i: { section: string; question: string }) => `- [${i.section}] ${i.question}`).join('\n'),
        WRITE_TIMEOUT,
        OPEN_ITEM_TOKENS,
      )
      res.json({ items: readOpenItemsReply(reply) })
    } catch (e) {
      fail(res, e, 'The open items could not be merged.')
    }
  })

  app.post('/api/documents/fsd/export', ...scope, limiter, async (req, res) => {
    try {
      const details = validateFsdDetails(req.body?.details)
      const sections = cleanFsdSections(req.body?.sections)
      const templateRow = await documentTemplateRow(deps.db, (req as any).authUser.organizationId, 'fsd')
      if (templateRow && !templateRow.is_enabled)
        throw new IntegrationError(
          'The FSD template is not configured. Add or restore it in Settings → Templates.',
          503,
        )
      const customTemplate =
        templateRow?.is_enabled && templateRow.content_base64
          ? Buffer.from(templateRow.content_base64, 'base64')
          : undefined
      const output = renderFsdDocx(details, sections, await readFile(deps.logoPath), customTemplate)
      const fallback = details.reference || `FSD-${details.client}-${details.feature}`
      res.json({
        fileData: output.toString('base64'),
        fileName: documentOutputName(String(req.body?.fileName || ''), 'docx', fallback),
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      })
    } catch (e) {
      res.status(e instanceof IntegrationError ? e.status : 500).json({
        error:
          e instanceof IntegrationError
            ? e.message
            : 'Could not export the FSD. Confirm the FSD template is installed.',
      })
    }
  })
}
