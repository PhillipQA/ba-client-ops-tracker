import type { Express } from 'express'
import { TestCaseError, type RtmTestCase } from '../../src/features/requirements/testCases'
import {
  cleanSuggestions,
  cleanSuggestRequest,
  suggestContext,
  SUGGEST_INSTRUCTIONS,
} from '../../src/features/requirements/testCaseAi'
import { AI_UNAVAILABLE } from '../ai/ai-messages'
import { rtmRouteKit, type RtmRouteDeps } from './rtm-routes'

/**
 * AI-suggested test cases (Requirements & Traceability › Test cases › Suggest with AI). The account's Document Agent
 * drafts test cases for chosen requirements, or takes them from a test case file; nothing is saved here. The person
 * reviews the suggestions and saves the ones they keep through the test case import, as Draft. Changing the RTM's test
 * cases needs edit rights, so asking for suggestions does too.
 */
type Agent = { secret: string; config: unknown }
type Deps = RtmRouteDeps & {
  aiAgents: { active: (tenantId: string, agent: 'document') => Promise<Agent | null> }
  /** runTenantAi: instructions, input, time limit (ms) and output token limit. */
  runAi: (
    secret: string,
    config: unknown,
    instructions: string,
    input: string,
    timeoutMs: number,
    maxTokens: number,
  ) => Promise<string>
  /** The agent's provider name and model, as the person confirmed them. */
  describe: (config: unknown) => { provider: string; name: string; model: string }
}
const UNAVAILABLE = 'Test case suggestions are unavailable right now. Try again in a moment. Nothing was saved.'
const PER_MINUTE = 4

function parseJson(answer: string) {
  const cleaned = answer
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{'),
      end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start)
      try {
        return JSON.parse(cleaned.slice(start, end + 1))
      } catch {
        /* falls through */
      }
    throw new TestCaseError(
      'The Document Agent sent back an answer that could not be read. Try again with fewer requirements or files. Nothing was saved.',
      422,
    )
  }
}

export function registerRtmTestCaseAiRoutes(app: Express, deps: Deps) {
  const { db } = deps
  const { who, scope, route, matrixFor } = rtmRouteKit(deps, UNAVAILABLE)
  const recent = new Map<string, number[]>()
  const allow = (userId: string) => {
    const now = Date.now()
    const times = (recent.get(userId) || []).filter(at => now - at < 60000)
    if (times.length >= PER_MINUTE) return false
    recent.set(userId, [...times, now])
    return true
  }

  app.post(
    '/api/requirements/test-cases/suggest',
    ...scope,
    route(async (req, res) => {
      const user = who(req)
      const { matrix, data } = await matrixFor(user, req.body?.matrixId, 'write')
      if (req.body?.consent !== true)
        throw new TestCaseError('Confirm that the requirements and files may be sent to your account’s Document Agent.')
      const request = cleanSuggestRequest(req.body, matrix)
      const ai = await deps.aiAgents.active(user.organizationId, 'document')
      if (!ai) throw new TestCaseError(AI_UNAVAILABLE.document, 503)
      const agent = deps.describe(ai.config)
      if (req.body?.provider !== agent.provider || req.body?.model !== agent.model)
        throw new TestCaseError(
          'The Document Agent settings changed. Close this and open Suggest with AI again to confirm where it goes.',
          409,
        )
      if (!allow(user.id)) throw new TestCaseError('Too many suggestion requests. Wait a minute, then try again.', 429)
      const r = await db
        .from('tenant_test_cases')
        .select('id,code,data')
        .eq('tenant_id', user.organizationId)
        .eq('matrix_id', matrix.id)
      if (r.error)
        throw new TestCaseError(
          r.error.code === '42P01'
            ? 'Test cases need database update schema v48. Ask whoever manages the database to run database/migrations/schema-v48-rtm-test-cases.sql.'
            : UNAVAILABLE,
          503,
        )
      const cases = ((r.data || []) as { id: string; code: string; data: RtmTestCase }[]).map(row => ({
        ...row.data,
        id: row.id,
        code: row.code,
      }))
      const context = {
        client: (data?.clients || []).find((c: any) => c.id === matrix.clientId)?.name || '',
        project: (data?.projects || []).find((p: any) => p.id === matrix.projectId)?.name || '',
        ...suggestContext(request, matrix, cases),
      }
      let answer: string
      try {
        answer = await deps.runAi(ai.secret, ai.config, SUGGEST_INSTRUCTIONS, JSON.stringify(context), 180000, 16000)
      } catch {
        // Never pass on the provider's own error: it can carry account details.
        throw new TestCaseError(
          'The Document Agent did not answer. Check its key, model access and quota, or try fewer requirements. Nothing was saved.',
          502,
        )
      }
      const result = cleanSuggestions(parseJson(answer), request, matrix, cases)
      res.json({ ...result, provider: agent.name, model: agent.model })
    }),
  )
}
