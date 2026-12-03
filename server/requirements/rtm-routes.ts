import type { Request, RequestHandler, Response } from 'express'
import { scopeFor } from '../../src/shared/access'
import { archivedWorkReason } from '../../src/features/tasks/lifecycle'
import type { RtmMatrix } from '../../src/features/requirements/rtm'
import { TestCaseError } from '../../src/features/requirements/testCases'

/**
 * What the RTM test routes share (test cases, test runs): who may see or change an RTM's test data. It follows the RTM:
 * the Requirements page, and the RTM's client or project for people with per-person visibility. Changing it also needs
 * edit rights on that page and an RTM that is not archived (nor on a closed client or project).
 */
export type RtmRouteDeps = {
  db: any
  requireAuth: RequestHandler
  requireTenant: RequestHandler
  load: (tenantId: string) => Promise<{ data: any }>
  now?: () => Date
}
export type RtmUser = {
  id: string
  name?: string
  username?: string
  role: string
  organizationId: string
  modules?: string[]
  editModules?: string[]
  accountType?: string
}

export function rtmRouteKit(deps: RtmRouteDeps, unavailable: string) {
  const { db } = deps
  const now = () => (deps.now ? deps.now() : new Date()).toISOString()
  const who = (req: Request) => (req as any).authUser as RtmUser
  const name = (user: RtmUser) =>
    String(user.name || user.username || 'User')
      .trim()
      .slice(0, 120) || 'User'
  const guard: RequestHandler = (req, res, next) => {
    const user = (req as any).authUser as RtmUser | undefined
    if (!db) return void res.status(503).json({ error: 'Database is not configured.' })
    if (!user?.organizationId || user.accountType === 'platform' || !user.modules?.includes('requirements'))
      return void res.status(403).json({ error: 'Requirements & Traceability access is required.' })
    res.setHeader('Cache-Control', 'no-store')
    next()
  }
  const scope = [deps.requireAuth, deps.requireTenant, guard]
  const canWrite = (user: RtmUser) =>
    user.role !== 'Viewer' && (!Array.isArray(user.editModules) || user.editModules.includes('requirements'))
  const route =
    (handler: (req: Request, res: Response) => Promise<void>): RequestHandler =>
    async (req, res) => {
      try {
        await handler(req, res)
      } catch (error) {
        if (error instanceof TestCaseError) return void res.status(error.status).json({ error: error.message })
        res.status(500).json({ error: unavailable })
      }
    }
  // One change at a time per key (an RTM, a run) in this server, so numbers and revisions never collide.
  const queues = new Map<string, Promise<unknown>>()
  const locked = <T>(key: string, work: () => Promise<T>) => {
    const run = (queues.get(key) || Promise.resolve()).catch(() => undefined).then(work)
    queues.set(key, run)
    return run.finally(() => {
      if (queues.get(key) === run) queues.delete(key)
    })
  }
  const visibleTo = (data: any, user: RtmUser, matrix: RtmMatrix) => {
    const access = scopeFor(data, user.id)
    return (
      access.all || access.fullClients.has(String(matrix.clientId)) || access.fullProjects.has(String(matrix.projectId))
    )
  }
  /** Every RTM this person may see, with the workspace they come from. */
  async function visibleMatrices(user: RtmUser) {
    const { data } = await deps.load(user.organizationId)
    const all = (Array.isArray(data?.rtms) ? data.rtms : []) as RtmMatrix[]
    return { data, matrices: all.filter(matrix => matrix?.id && visibleTo(data, user, matrix)) }
  }
  /**
   * The RTM, if this person may see it (or change it, for 'write'); "not found" otherwise, so ids reveal nothing. With
   * the account's user ids (owners, testers must be one of them).
   */
  async function matrixFor(user: RtmUser, matrixId: unknown, mode: 'read' | 'write') {
    if (typeof matrixId !== 'string' || !matrixId || matrixId.length > 100) throw new TestCaseError('Select an RTM.')
    const { data } = await deps.load(user.organizationId)
    const matrix = (Array.isArray(data?.rtms) ? data.rtms : []).find((m: RtmMatrix) => m?.id === matrixId) as
      | RtmMatrix
      | undefined
    if (!matrix || !visibleTo(data, user, matrix))
      throw new TestCaseError('RTM not found. It may have been deleted.', 404)
    if (mode === 'write') {
      const access = scopeFor(data, user.id)
      const writable =
        access.all ||
        access.writeClients.has(String(matrix.clientId)) ||
        access.writeProjects.has(String(matrix.projectId))
      if (!canWrite(user) || !writable) throw new TestCaseError('You can view this RTM but not change it.', 403)
      if (matrix.status === 'Archived') throw new TestCaseError('Archived RTM. Activate it to change its tests.', 409)
      const reason = archivedWorkReason(data, matrix)
      if (reason) throw new TestCaseError(reason, 409)
    }
    const people = new Set<string>(
      (Array.isArray(data?.accounts) ? data.accounts : []).map((account: any) => String(account?.id)),
    )
    return { matrix, data, people }
  }
  return { now, who, name, scope, canWrite, route, locked, matrixFor, visibleMatrices }
}
