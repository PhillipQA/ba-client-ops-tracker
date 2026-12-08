// An MCP request acts as the person who connected the AI app, with exactly their rights: each request gets a short
// sign-in of its own (a normal session), and its tools call the app's own API routes with it. So every rule the
// screens follow (what the person may see and change, Seeds sign-in, modules, archived work) applies unchanged.

import { port } from '../core/config'
import { db } from '../core/database'
import {
  rememberSeedsExceptionSession,
  safeUser,
  sessionFromRequest,
  sessions,
  type OrganizationInfo,
  type SessionUser,
} from '../core/auth'
import { loadTenantState, organizationById } from '../core/tenant-state'
import { seedsSignInRoute } from '../auth/google-sign-in'
import { seedsExemptionOf } from '../auth/seeds-exemptions'
import type { Connection } from './oauth-store'

/** Why this connection cannot act now (the person was disabled, removed, or Seeds no longer lists them). */
export class McpAccessError extends Error {}

export type ApiResult = { ok: boolean; status: number; body: any }
export type McpSession = {
  user: SessionUser
  /** Calls one of the app's API routes as this person. */
  api: (method: string, path: string, body?: unknown) => Promise<ApiResult>
  close: () => void
}

/** Signs the connection's person in for one MCP request. */
export async function openSession(connection: Connection): Promise<McpSession> {
  if (!db) throw new McpAccessError('The database is not configured.')
  const { data: row, error } = await db
    .from('app_users')
    .select('id,organization_id,username,name,email,phone,role,modules,status,created_on,last_login_at,deleted_at')
    .eq('id', connection.userId)
    .eq('organization_id', connection.organizationId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) throw error
  if (!row || row.status === 'Disabled') throw new McpAccessError('This account is no longer active.')
  const organization = (await organizationById(connection.organizationId)) as OrganizationInfo | null
  if (!organization || organization.status !== 'Active') throw new McpAccessError('This workspace is not active.')

  // Seeds decides who is in, as for a password sign-in (with the person's Seeds exception, if they have one).
  const state = await loadTenantState(connection.organizationId)
  const exemption = await seedsExemptionOf(db, String(row.id), connection.organizationId)
  const route = seedsSignInRoute(state.data, { role: row.role, email: row.email }, exemption, 'password')
  if (!route) throw new McpAccessError('Seeds no longer lists this person as an active employee.')

  const token = sessions.create(safeUser(row, organization))
  if (route === 'exception') rememberSeedsExceptionSession(token, String(row.id))
  const cookie = `ba_session=${token}`
  const signedIn = sessionFromRequest({ headers: { cookie } } as any).user
  if (!signedIn || signedIn.status !== 'Active') {
    sessions.delete(token)
    throw new McpAccessError('This account cannot sign in now.')
  }

  return {
    user: signedIn,
    async api(method, path, body) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          cookie,
          accept: 'application/json',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      })
      const text = await response.text()
      let parsed: any = {}
      try {
        parsed = text ? JSON.parse(text) : {}
      } catch {
        parsed = { error: text.slice(0, 300) }
      }
      return { ok: response.ok, status: response.status, body: parsed }
    },
    close: () => sessions.delete(token),
  }
}
