// Where MCP connections are kept (schema v51): registered apps, one-time sign-in codes and connections (tokens).
// Codes and tokens are stored only as SHA-256 hashes, so a copy of these tables connects nobody.

import { randomUUID } from 'node:crypto'
import { db } from '../core/database'
import { OAUTH_LIMITS, randomToken, sha256Hex, type ClientRegistration } from './oauth'

/** Schema v51 is missing (or the database is not configured): MCP cannot work until it is there. */
export class McpSetupError extends Error {
  constructor() {
    super('MCP connections need the database update schema v51: run database/migrations.sql.')
  }
}

const missingTable = (error: unknown) => (error as { code?: string } | null)?.code === '42P01'

function check<T>(result: { data: T; error: unknown }): T {
  if (result.error) {
    if (missingTable(result.error)) throw new McpSetupError()
    throw result.error
  }
  return result.data
}

function database() {
  if (!db) throw new McpSetupError()
  return db
}

export type OAuthClient = { clientId: string; clientName: string; redirectUris: string[] }
export type Connection = {
  id: string
  clientId: string
  organizationId: string
  userId: string
  scope: string
}
export type IssuedTokens = { accessToken: string; refreshToken: string; expiresIn: number; scope: string }

export async function registerClient(registration: ClientRegistration): Promise<OAuthClient> {
  const clientId = `mcp_${randomToken(18)}`
  check(
    await database().from('mcp_oauth_clients').insert({
      client_id: clientId,
      client_name: registration.clientName,
      redirect_uris: registration.redirectUris,
    }),
  )
  return { clientId, ...registration }
}

export async function clientById(clientId: unknown): Promise<OAuthClient | null> {
  if (typeof clientId !== 'string' || clientId.length < 16 || clientId.length > 100) return null
  const row = check(
    await database()
      .from('mcp_oauth_clients')
      .select('client_id,client_name,redirect_uris')
      .eq('client_id', clientId)
      .maybeSingle(),
  ) as any
  if (!row) return null
  return {
    clientId: String(row.client_id),
    clientName: String(row.client_name || ''),
    redirectUris: Array.isArray(row.redirect_uris) ? row.redirect_uris.map(String) : [],
  }
}

/** A one-time code for this person and app, to be swapped for tokens within a few minutes. */
export async function createCode(input: {
  clientId: string
  organizationId: string
  userId: string
  redirectUri: string
  codeChallenge: string
  scope: string
  resource: string
}) {
  const code = randomToken(32)
  check(
    await database()
      .from('mcp_oauth_codes')
      .insert({
        code_hash: sha256Hex(code),
        client_id: input.clientId,
        organization_id: input.organizationId,
        user_id: input.userId,
        redirect_uri: input.redirectUri,
        code_challenge: input.codeChallenge,
        scope: input.scope,
        resource: input.resource,
        expires_at: new Date(Date.now() + OAUTH_LIMITS.codeMs).toISOString(),
      }),
  )
  return code
}

/** Takes a code out (it works once), with what it was made for; null when unknown or expired. */
export async function consumeCode(code: unknown) {
  if (typeof code !== 'string' || code.length < 20 || code.length > 200) return null
  const rows = check(
    await database().from('mcp_oauth_codes').delete().eq('code_hash', sha256Hex(code)).select('*'),
  ) as any[]
  const row = rows?.[0]
  if (!row || Date.parse(row.expires_at) < Date.now()) return null
  return {
    clientId: String(row.client_id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    redirectUri: String(row.redirect_uri),
    codeChallenge: String(row.code_challenge),
    scope: String(row.scope || ''),
    resource: String(row.resource || ''),
  }
}

function newPair() {
  const accessToken = randomToken(32)
  const refreshToken = randomToken(32)
  const now = Date.now()
  return {
    accessToken,
    refreshToken,
    columns: {
      access_hash: sha256Hex(accessToken),
      access_expires_at: new Date(now + OAUTH_LIMITS.accessMs).toISOString(),
      refresh_hash: sha256Hex(refreshToken),
      refresh_expires_at: new Date(now + OAUTH_LIMITS.refreshMs).toISOString(),
    },
  }
}

/** A new connection for a person and app. */
export async function createConnection(input: {
  clientId: string
  organizationId: string
  userId: string
  scope: string
}): Promise<IssuedTokens> {
  const pair = newPair()
  check(
    await database()
      .from('mcp_oauth_tokens')
      .insert({
        id: randomUUID(),
        client_id: input.clientId,
        organization_id: input.organizationId,
        user_id: input.userId,
        scope: input.scope,
        ...pair.columns,
      }),
  )
  await database()
    .from('mcp_oauth_clients')
    .update({ last_used_at: new Date().toISOString() })
    .eq('client_id', input.clientId)
  return {
    accessToken: pair.accessToken,
    refreshToken: pair.refreshToken,
    expiresIn: OAUTH_LIMITS.accessMs / 1000,
    scope: input.scope,
  }
}

/**
 * Swaps a refresh token for new tokens (the old refresh token stops working: rotation). Null when the token is
 * unknown, expired, revoked or belongs to another app.
 */
export async function refreshConnection(refreshToken: unknown, clientId: string): Promise<IssuedTokens | null> {
  if (typeof refreshToken !== 'string' || refreshToken.length < 20 || refreshToken.length > 200) return null
  const pair = newPair()
  // One statement finds and replaces it, so two refreshes with the same token cannot both succeed.
  const rows = check(
    await database()
      .from('mcp_oauth_tokens')
      .update(pair.columns)
      .eq('refresh_hash', sha256Hex(refreshToken))
      .eq('client_id', clientId)
      .is('revoked_at', null)
      .gt('refresh_expires_at', new Date().toISOString())
      .select('id,scope'),
  ) as any[]
  const row = rows?.[0]
  if (!row) return null
  return {
    accessToken: pair.accessToken,
    refreshToken: pair.refreshToken,
    expiresIn: OAUTH_LIMITS.accessMs / 1000,
    scope: String(row.scope || ''),
  }
}

/** The connection an access token belongs to, while it is valid. */
export async function connectionForAccessToken(accessToken: string): Promise<Connection | null> {
  if (!accessToken || accessToken.length < 20 || accessToken.length > 200) return null
  const row = check(
    await database()
      .from('mcp_oauth_tokens')
      .select('id,client_id,organization_id,user_id,scope,access_expires_at,revoked_at,last_used_at')
      .eq('access_hash', sha256Hex(accessToken))
      .maybeSingle(),
  ) as any
  if (!row || row.revoked_at || Date.parse(row.access_expires_at) <= Date.now()) return null
  // Noted at most once a minute: when the person last used it, for the list of their connections.
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 60_000)
    void database()
      .from('mcp_oauth_tokens')
      .update({ last_used_at: new Date().toISOString() })
      .eq('id', row.id)
      .then(
        () => undefined,
        () => undefined,
      )
  return {
    id: String(row.id),
    clientId: String(row.client_id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    scope: String(row.scope || ''),
  }
}

/** Ends a connection by one of its tokens (RFC 7009). Unknown tokens are ignored. */
export async function revokeByToken(token: unknown) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return
  const hash = sha256Hex(token)
  const now = new Date().toISOString()
  for (const column of ['access_hash', 'refresh_hash'])
    check(await database().from('mcp_oauth_tokens').update({ revoked_at: now }).eq(column, hash).is('revoked_at', null))
}

export type ConnectionSummary = { id: string; app: string; connectedAt: string; lastUsedAt: string | null }

/** A person's working connections, newest first. */
export async function connectionsOf(organizationId: string, userId: string): Promise<ConnectionSummary[]> {
  const rows = check(
    await database()
      .from('mcp_oauth_tokens')
      .select('id,client_id,created_at,last_used_at,refresh_expires_at')
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .is('revoked_at', null)
      .gt('refresh_expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(50),
  ) as any[]
  const clientIds = [...new Set((rows || []).map(row => String(row.client_id)))]
  const names = new Map<string, string>()
  if (clientIds.length) {
    const clients = check(
      await database().from('mcp_oauth_clients').select('client_id,client_name').in('client_id', clientIds),
    ) as any[]
    for (const client of clients || []) names.set(String(client.client_id), String(client.client_name || ''))
  }
  return (rows || []).map(row => ({
    id: String(row.id),
    app: names.get(String(row.client_id)) || 'AI app',
    connectedAt: String(row.created_at),
    lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
  }))
}

/** Ends one of a person's own connections. False when it is not theirs or already ended. */
export async function revokeConnection(organizationId: string, userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false
  const rows = check(
    await database()
      .from('mcp_oauth_tokens')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', id)
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .is('revoked_at', null)
      .select('id'),
  ) as any[]
  return Boolean(rows?.length)
}

/** Clears codes that were never used and connections ended long ago. */
export async function pruneOAuth() {
  if (!db) return
  const now = new Date()
  await db.from('mcp_oauth_codes').delete().lt('expires_at', now.toISOString())
  await db
    .from('mcp_oauth_tokens')
    .delete()
    .lt('refresh_expires_at', new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString())
}
