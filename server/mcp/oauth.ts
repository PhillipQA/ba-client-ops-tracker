// OAuth 2.1 for the MCP server (see mcp-routes.ts): the pure parts, so they can be tested without a database.
//
// An AI app (Claude, for one) connects to /mcp for one person: it registers itself (dynamic client registration,
// RFC 7591), sends the person to /oauth/authorize, where they sign in to the tracker and allow it, then swaps the
// one-time code for tokens at /oauth/token (with PKCE, S256 only). Access tokens last an hour; refresh tokens are
// replaced on every use. Only hashes of codes and tokens are stored.

import { createHash, randomBytes } from 'node:crypto'
import type { Request } from 'express'

export const OAUTH_LIMITS = {
  /** A sign-in code must be swapped for tokens within this time. */
  codeMs: 5 * 60 * 1000,
  /** How long an access token works. */
  accessMs: 60 * 60 * 1000,
  /** A refresh token not used for this long stops working; each use starts it again. */
  refreshMs: 30 * 24 * 60 * 60 * 1000,
  redirectUris: 10,
  clientName: 200,
} as const

/** What a connection may do: read what the person can see, and make the safe changes the tools offer. */
export const MCP_SCOPE = 'tracker'
export const SCOPES_SUPPORTED = [MCP_SCOPE, 'offline_access']

export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex')
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url')

/** The app's public address, without a trailing slash: APP_BASE_URL, or the address this request came in on. */
export function publicBase(req: Pick<Request, 'protocol' | 'get'>, configured = process.env.APP_BASE_URL) {
  const base = String(configured || '').trim() || `${req.protocol}://${req.get('host')}`
  return base.replace(/\/+$/, '')
}

export const mcpResource = (base: string) => `${base}/mcp`

/** RFC 9728: where this server's authorization server is. */
export function protectedResourceMetadata(base: string) {
  return {
    resource: mcpResource(base),
    authorization_servers: [base],
    scopes_supported: SCOPES_SUPPORTED,
    bearer_methods_supported: ['header'],
    resource_name: 'BA Client Ops Tracker',
  }
}

/** RFC 8414: the authorization server's endpoints and what it supports. */
export function authorizationServerMetadata(base: string) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    scopes_supported: SCOPES_SUPPORTED,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
  }
}

/** The 401 answer's header that tells an MCP client where to start signing in. */
export const wwwAuthenticate = (base: string, error = '') =>
  `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"${error ? `, error="${error}"` : ''}, scope="${MCP_SCOPE}"`

/** PKCE (RFC 7636), S256: the verifier the app sends now hashes to the challenge it sent when signing in began. */
export function pkceMatches(verifier: unknown, challenge: string) {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false
  return createHash('sha256').update(verifier).digest('base64url') === challenge
}

export const validChallenge = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9\-_]{43}$/.test(value)

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/** An address an app may be sent back to: https, or http on this computer (Claude Code and other local apps). */
export function acceptableRedirect(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2000) return false
  try {
    const url = new URL(value)
    if (url.hash || url.username || url.password) return false
    return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname))
  } catch {
    return false
  }
}

/**
 * Whether `given` is one of the app's registered addresses. Exactly, except that a local (loopback) address matches
 * on any port, since local apps pick a free port each time (RFC 8252 7.3).
 */
export function redirectAllowed(registered: string[], given: unknown) {
  if (typeof given !== 'string' || !acceptableRedirect(given)) return false
  if (registered.includes(given)) return true
  const url = new URL(given)
  if (url.protocol !== 'http:' || !LOOPBACK.has(url.hostname)) return false
  return registered.some(entry => {
    try {
      const known = new URL(entry)
      return (
        known.protocol === 'http:' &&
        known.hostname === url.hostname &&
        known.pathname === url.pathname &&
        known.search === url.search
      )
    } catch {
      return false
    }
  })
}

export type ClientRegistration = { clientName: string; redirectUris: string[] }

/** Checks an app's registration (RFC 7591). Only public clients: no secret, PKCE instead. */
export function checkRegistration(
  body: unknown,
): { ok: true; value: ClientRegistration } | { ok: false; error: string } {
  const input = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  const uris = Array.isArray(input.redirect_uris) ? input.redirect_uris : []
  if (!uris.length || uris.length > OAUTH_LIMITS.redirectUris || !uris.every(acceptableRedirect))
    return { ok: false, error: 'redirect_uris must list 1 to 10 https addresses (or http on localhost).' }
  const method = input.token_endpoint_auth_method
  if (method !== undefined && method !== 'none')
    return { ok: false, error: 'Only public clients are supported: token_endpoint_auth_method must be "none".' }
  const grants = Array.isArray(input.grant_types) ? input.grant_types : ['authorization_code']
  if (!grants.every(grant => grant === 'authorization_code' || grant === 'refresh_token'))
    return { ok: false, error: 'Only the authorization_code and refresh_token grants are supported.' }
  const responses = Array.isArray(input.response_types) ? input.response_types : ['code']
  if (!responses.every(type => type === 'code')) return { ok: false, error: 'Only response_type "code" is supported.' }
  const name = typeof input.client_name === 'string' ? input.client_name.trim().slice(0, OAUTH_LIMITS.clientName) : ''
  return { ok: true, value: { clientName: name, redirectUris: [...new Set(uris as string[])] } }
}

/** The scope a connection gets: this app's one scope, whatever else was asked for. */
export const grantedScope = () => MCP_SCOPE

/** An address with these query parameters added (for sending the person back to the app). */
export function withQuery(address: string, params: Record<string, string | undefined>) {
  const url = new URL(address)
  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value)
  return url.toString()
}

/** The name to show for an app's return address: its host, which the person should recognise. */
export const redirectHost = (address: string) => {
  try {
    return new URL(address).host
  } catch {
    return address
  }
}
