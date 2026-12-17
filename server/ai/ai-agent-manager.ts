import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
/**
 * The AI agents (BA Assistant, Document Agent). Their keys are set once, in Internal Admin › AI, and serve every
 * account that has its AI module on (Internal Admin › the account › Modules). Accounts no longer hold AI keys.
 * Each agent can be tested there: one tiny request with its provider, model and key.
 */
import type { Express, Request, Response, NextFunction } from 'express'
import rateLimit from 'express-rate-limit'
import {
  IntegrationError,
  encryptionKey,
  normalizeAiConfig,
  type AiProvider,
} from '../integrations/tenant-integrations'
import { runTenantAi } from './tenant-ai'
export { AI_UNAVAILABLE } from './ai-messages'

export type AiAgentId = 'ba_assistant' | 'document'

export const AI_AGENT_DEFINITIONS: Record<
  AiAgentId,
  {
    id: AiAgentId
    name: string
    shortName: string
    description: string
    defaultConfig: { provider: AiProvider; model: string }
    responsibilities: string[]
    context: string[]
  }
> = {
  ba_assistant: {
    id: 'ba_assistant',
    name: 'BA Assistant',
    shortName: 'BA Assistant',
    description: 'Conversational Business Analyst support for client, project, task, activity and inquiry work.',
    defaultConfig: { provider: 'gemini', model: 'gemini-3.8-flash' },
    responsibilities: ['Assess inquiries', 'Review work', 'Draft updates', 'Suggest follow-ups'],
    context: ['Authorized clients', 'Projects', 'Tasks', 'Activities', 'User work history'],
  },
  document: {
    id: 'document',
    name: 'Document Agent',
    shortName: 'Document Agent',
    description:
      'Dedicated document-generation agent for requirements extraction, BRD/FSD creation and document validation.',
    defaultConfig: { provider: 'openai', model: 'gpt-5.6-terra' },
    responsibilities: [
      'Extract requirements',
      'Draft BRD',
      'Build FSD',
      'Validate FSD',
      'Generate test coverage',
      'Map RTM sources',
    ],
    context: ['Uploaded requirement sources', 'Document details', 'Selected presets', 'Template structure'],
  },
}

export function validAgentId(value: unknown): AiAgentId {
  if (value === 'ba_assistant' || value === 'document') return value
  throw new IntegrationError('Unknown AI agent.', 404)
}

function agentAad(agentId: AiAgentId) {
  return `platform:ai-agent:${agentId}:v1`
}

export function encryptAgentSecret(secret: string, agentId: AiAgentId, key = encryptionKey()) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(agentAad(agentId)))
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join('.')
}

export function decryptAgentSecret(value: string, agentId: AiAgentId, key = encryptionKey()) {
  try {
    const [version, iv, tag, body] = value.split('.')
    if (version !== 'v1') throw new Error('Unsupported encrypted value')
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'))
    decipher.setAAD(Buffer.from(agentAad(agentId)))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8')
  } catch {
    throw new IntegrationError(
      'The saved AI key could not be decrypted. Restore the original master key, or enter the key again in Internal Admin › AI.',
      503,
    )
  }
}

const missingTable = (error: any) =>
  error?.code === '42P01' ||
  (/platform_ai_agents/i.test(String(error?.message || '')) &&
    /does not exist|schema cache|not found/i.test(String(error?.message || '')))

export const AI_NEEDS_SCHEMA = 'AI keys need database schema v44. Run database/migrations.sql, then try again.'

/** Whether an account has AI: its AI module is on (Internal Admin › the account › Modules). */
export function aiModuleOn(modules: unknown) {
  return Array.isArray(modules) && modules.map(String).includes('ai')
}

export function createAiAgentManager(db: any) {
  function database() {
    if (!db) throw new IntegrationError('The database is not configured.', 503)
    return db
  }

  async function agentRow(agentId: AiAgentId) {
    const { data, error } = await database()
      .from('platform_ai_agents')
      .select('*')
      .eq('agent_id', agentId)
      .maybeSingle()
    if (error && missingTable(error)) return { row: null, schemaReady: false }
    if (error) throw new IntegrationError('AI settings are unavailable. Check the database connection.', 503)
    return { row: data, schemaReady: true }
  }

  async function aiOn(tenantId: string) {
    const { data, error } = await database()
      .from('organizations')
      .select('enabled_modules,status')
      .eq('id', tenantId)
      .maybeSingle()
    if (error) throw new IntegrationError('AI settings are unavailable. Check the database connection.', 503)
    return Boolean(data && data.status === 'Active' && aiModuleOn(data.enabled_modules))
  }

  /** An agent as Internal Admin sees it; never the key itself. */
  async function summary(agentId: AiAgentId) {
    const definition = AI_AGENT_DEFINITIONS[agentId]
    const { row, schemaReady } = await agentRow(agentId)
    if (!row)
      return {
        ...definition,
        configured: false,
        enabled: false,
        maskedKey: '',
        config: definition.defaultConfig,
        updatedAt: null,
        updatedBy: '',
        schemaReady,
      }
    return {
      ...definition,
      configured: true,
      enabled: Boolean(row.is_enabled),
      maskedKey: `••••••••${row.secret_suffix}`,
      config: normalizeAiConfig({ provider: row.provider, model: row.model }),
      updatedAt: row.updated_at || null,
      updatedBy: String(row.updated_by || ''),
      schemaReady,
    }
  }

  /** The key and model an account's AI feature uses now, or null: AI off for the account, or no key set. */
  async function active(tenantId: string, agentId: AiAgentId) {
    if (!(await aiOn(tenantId))) return null
    const { row } = await agentRow(agentId)
    if (!row || !row.is_enabled) return null
    return {
      secret: decryptAgentSecret(row.encrypted_secret, agentId),
      config: normalizeAiConfig({ provider: row.provider, model: row.model }),
      revision: row.updated_at,
      agentId,
      inherited: false,
    }
  }

  async function save(agentId: AiAgentId, input: any, actor = '') {
    const definition = AI_AGENT_DEFINITIONS[agentId]
    const { row: previous, schemaReady } = await agentRow(agentId)
    if (!schemaReady) throw new IntegrationError(AI_NEEDS_SCHEMA, 409)
    const config = normalizeAiConfig(
      input?.config || (previous ? { provider: previous.provider, model: previous.model } : definition.defaultConfig),
    )
    let secret = typeof input?.secret === 'string' ? input.secret.trim() : ''
    if (secret && (secret.length < 20 || secret.length > 4096 || /\s/.test(secret)))
      throw new IntegrationError('That doesn’t look like an AI provider key. Paste the whole key.')
    if (!secret && previous) {
      if (normalizeAiConfig({ provider: previous.provider, model: previous.model }).provider !== config.provider)
        throw new IntegrationError('Changing the AI provider needs that provider’s key.')
      secret = decryptAgentSecret(previous.encrypted_secret, agentId)
    }
    if (!secret) throw new IntegrationError(`Enter an API key for the ${definition.name}.`)
    const record = {
      agent_id: agentId,
      provider: config.provider,
      model: config.model,
      encrypted_secret: encryptAgentSecret(secret, agentId),
      secret_suffix: secret.slice(-4),
      is_enabled: typeof input?.enabled === 'boolean' ? input.enabled : (previous?.is_enabled ?? true),
      updated_by: String(actor || '').slice(0, 200),
      updated_at: new Date().toISOString(),
    }
    const { error } = await database().from('platform_ai_agents').upsert(record, { onConflict: 'agent_id' })
    if (error) throw new IntegrationError('The AI settings could not be saved. Check the database connection.', 503)
    return summary(agentId)
  }

  async function remove(agentId: AiAgentId) {
    const { schemaReady } = await agentRow(agentId)
    if (!schemaReady) throw new IntegrationError(AI_NEEDS_SCHEMA, 409)
    const { error } = await database().from('platform_ai_agents').delete().eq('agent_id', agentId)
    if (error) throw new IntegrationError('The AI key could not be removed.', 503)
  }

  /**
   * Sends one tiny request with an agent's provider, model and key, to show whether they work before anyone uses AI.
   * Uses what is in the form when given (a key not yet saved, another model), else what is saved. Never saves.
   */
  async function test(agentId: AiAgentId, input: any, run: typeof runTenantAi = runTenantAi) {
    const { row: saved } = await agentRow(agentId)
    const config = normalizeAiConfig(
      input?.config ||
        (saved ? { provider: saved.provider, model: saved.model } : AI_AGENT_DEFINITIONS[agentId].defaultConfig),
    )
    let secret = typeof input?.secret === 'string' ? input.secret.trim() : ''
    if (!secret && saved) {
      if (normalizeAiConfig({ provider: saved.provider, model: saved.model }).provider !== config.provider)
        throw new IntegrationError('Enter that provider’s key to test it.')
      secret = decryptAgentSecret(saved.encrypted_secret, agentId)
    }
    if (!secret) throw new IntegrationError('Enter an API key to test.')
    const started = Date.now()
    try {
      // Room to answer: models that think first would otherwise stop short and look broken.
      const reply = await run(secret, config, 'Reply with the single word OK.', 'Connection test.', 30000, 2048)
      return {
        ok: true,
        provider: config.provider,
        model: config.model,
        ms: Date.now() - started,
        message: `Connected: ${config.model} replied (“${reply.trim().slice(0, 40)}”) in ${((Date.now() - started) / 1000).toFixed(1)} s.`,
      }
    } catch (error) {
      return {
        ok: false,
        provider: config.provider,
        model: config.model,
        message: aiTestError(error, secret, config.model),
      }
    }
  }

  return { active, summary, save, remove, test }
}

/** What went wrong in a test, in plain words, with the provider's own reason; the key itself is never shown. */
export function aiTestError(error: unknown, secret: string, model: string) {
  const raw = String((error as any)?.message || error || 'Unknown error')
  const hide = (text: string) => (secret ? text.split(secret).join('••••') : text)
  const status = Number((error as any)?.status) || Number(/\((\d{3})\)/.exec(raw)?.[1]) || 0
  const said = hide(raw).replace(/\s+/g, ' ').slice(0, 300)
  if (
    status === 401 ||
    /api key not valid|invalid api key|incorrect api key|invalid x-api-key|unauthori[sz]ed/i.test(raw)
  )
    return `The key was rejected. Check that it is the whole key for this provider. (${said})`
  if (status === 403 || /permission|not allowed|forbidden/i.test(raw))
    return `The key has no access to ${model}. Check the model name and the key's project or permissions. (${said})`
  if (status === 404 || /not found|does not exist|unknown model|model_not_found/i.test(raw))
    return `The model “${model}” was not found. Check its exact name with the provider. (${said})`
  if (status === 429 || /quota|rate limit|resource.?exhausted|insufficient/i.test(raw))
    return `The provider refused for quota or rate limits. Check the account's billing and limits. (${said})`
  if (/timeout|timed out|aborted|ENOTFOUND|ECONNRE|fetch failed|network/i.test(raw))
    return `The provider could not be reached in time. Try again. (${said})`
  return `The test failed: ${said}`
}

type Middleware = (req: Request, res: Response, next: NextFunction) => any

/** Internal Admin › AI: one key per agent, for every account with AI on, and a test of each before it is used. */
export function registerAiAgentRoutes(
  app: Express,
  deps: {
    requireAuth: Middleware
    requirePlatformAdmin: Middleware
    manager: ReturnType<typeof createAiAgentManager>
  },
) {
  const wrap =
    (fn: (req: Request, res: Response) => Promise<any>): Middleware =>
    async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      try {
        await fn(req, res)
      } catch (e) {
        res
          .status(e instanceof IntegrationError ? e.status : 503)
          .json({ error: e instanceof IntegrationError ? e.message : 'The AI settings are unavailable right now.' })
      }
    }
  const limiter = rateLimit({
    windowMs: 60000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many settings requests. Wait a minute and retry.' },
  })
  const scope = [deps.requireAuth, deps.requirePlatformAdmin, limiter]
  const agent = (req: Request) => validAgentId(req.params.agentId)

  app.get(
    '/api/internal-admin/ai-agents',
    ...scope,
    wrap(async (_req, res) => {
      const agents = await Promise.all(
        (Object.keys(AI_AGENT_DEFINITIONS) as AiAgentId[]).map(agentId => deps.manager.summary(agentId)),
      )
      let encryptionReady = true
      try {
        encryptionKey()
      } catch {
        encryptionReady = false
      }
      res.json({ agents, schemaReady: agents.every(item => item.schemaReady), encryptionReady })
    }),
  )
  app.put(
    '/api/internal-admin/ai-agents/:agentId',
    ...scope,
    wrap(async (req, res) => {
      const actor = (req as any).authUser
      res.json(await deps.manager.save(agent(req), req.body || {}, actor?.name || actor?.username || 'Internal Admin'))
    }),
  )
  app.post(
    '/api/internal-admin/ai-agents/:agentId/test',
    ...scope,
    wrap(async (req, res) => {
      res.json(await deps.manager.test(agent(req), req.body || {}))
    }),
  )
  app.delete(
    '/api/internal-admin/ai-agents/:agentId',
    ...scope,
    wrap(async (req, res) => {
      await deps.manager.remove(agent(req))
      res.json({ ok: true })
    }),
  )
}
