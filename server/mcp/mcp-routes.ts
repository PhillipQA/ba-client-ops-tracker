// The MCP server and its OAuth sign-in, at this app's address:
//
//   /mcp                                     the MCP endpoint (Streamable HTTP, JSON answers); needs a Bearer token
//   /.well-known/oauth-protected-resource    where to sign in (RFC 9728)
//   /.well-known/oauth-authorization-server  the sign-in endpoints (RFC 8414)
//   /oauth/register                          an app registers itself (RFC 7591)
//   /oauth/authorize                         the person signs in to the tracker and allows the app
//   /oauth/token                             the app swaps its code for tokens, and refreshes them
//   /oauth/revoke                            the app ends its connection (RFC 7009)
//   /api/me/ai-connections                   the person's own connections, to see and end them in the app
//
// The session cookie is SameSite=Strict, so it does not come with the first visit from the AI app's site: the
// authorize page then asks for one click on this site first, which brings it.

import express, { type Express, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import { requireAuth, requireTenantWorkspace, sessionFromRequest, type SessionUser } from '../core/auth'
import { organizationById } from '../core/tenant-state'
import {
  authorizationServerMetadata,
  checkRegistration,
  grantedScope,
  mcpResource,
  pkceMatches,
  protectedResourceMetadata,
  publicBase,
  redirectAllowed,
  redirectHost,
  sha256Hex,
  validChallenge,
  withQuery,
  wwwAuthenticate,
} from './oauth'
import {
  clientById,
  connectionForAccessToken,
  connectionsOf,
  consumeCode,
  createCode,
  createConnection,
  McpSetupError,
  pruneOAuth,
  refreshConnection,
  registerClient,
  revokeByToken,
  revokeConnection,
  type OAuthClient,
} from './oauth-store'
import { handleMessage, RPC, type JsonRpcResponse } from './mcp-protocol'
import { McpAccessError, openSession, type McpSession } from './mcp-session'
import { scopedWorkspace, todayKey, toolsFor, type McpTool } from './mcp-tools'

const form = express.urlencoded({ extended: false, limit: '32kb' })

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'temporarily_unavailable', error_description: 'Too many registrations. Try again later.' },
})
const tokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'temporarily_unavailable', error_description: 'Too many token requests. Try again later.' },
})

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

/** Tokens and machine endpoints may be called from any site: they use no cookies. */
function openCors(req: Request, res: Response, next: () => void) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, MCP-Protocol-Version, Mcp-Session-Id')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Expose-Headers', 'WWW-Authenticate')
  if (req.method === 'OPTIONS') return void res.status(204).end()
  next()
}

function page(res: Response, status: number, title: string, body: string) {
  res.status(status)
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} · BA Client Ops Tracker</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f5f7;color:#1d2433;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{background:#fff;border:1px solid #dde1e8;border-radius:12px;max-width:440px;width:calc(100% - 32px);padding:28px;box-shadow:0 4px 18px rgba(20,30,60,.06)}
h1{font-size:20px;margin:0 0 12px}p,li{line-height:1.5;font-size:14px}ul{padding-left:20px}.muted{color:#5b6475}
.row{display:flex;gap:10px;margin-top:20px}button,a.button{flex:1;font:inherit;font-weight:600;padding:10px 14px;border-radius:8px;border:1px solid #c9cfda;background:#fff;color:#1d2433;cursor:pointer;text-align:center;text-decoration:none}
button.primary,a.primary{background:#2357d9;border-color:#2357d9;color:#fff}.host{font-weight:600;word-break:break-all}
</style></head><body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`)
}

type AuthorizeParams = {
  clientId: string
  redirectUri: string
  state?: string
  codeChallenge: string
  scope: string
  resource: string
}

const field = (source: any, name: string) => (typeof source?.[name] === 'string' ? source[name] : '')

/** Checks an authorize request. Errors before the return address is trusted are shown here, never redirected. */
async function readAuthorize(source: any, base: string) {
  const client = await clientById(field(source, 'client_id'))
  const redirectUri = field(source, 'redirect_uri')
  if (!client) return { fatal: 'This app is not registered here. Remove the connector in the AI app and add it again.' }
  if (!redirectAllowed(client.redirectUris, redirectUri))
    return { fatal: 'This app asked to return to an address it did not register.' }
  const state = typeof source?.state === 'string' ? source.state.slice(0, 1000) : undefined
  const back = (error: string, description: string) =>
    withQuery(redirectUri, { error, error_description: description, state, iss: base })
  if (field(source, 'response_type') !== 'code')
    return { redirect: back('unsupported_response_type', 'Only "code" is supported.') }
  if (field(source, 'code_challenge_method') !== 'S256' || !validChallenge(field(source, 'code_challenge')))
    return { redirect: back('invalid_request', 'PKCE with S256 is required.') }
  const resource = field(source, 'resource')
  if (resource && resource.replace(/\/+$/, '') !== mcpResource(base))
    return { redirect: back('invalid_target', `This server's resource is ${mcpResource(base)}.`) }
  const params: AuthorizeParams = {
    clientId: client.clientId,
    redirectUri,
    state,
    codeChallenge: field(source, 'code_challenge'),
    scope: grantedScope(),
    resource: mcpResource(base),
  }
  return { client, params }
}

const hiddenFields = (source: any) =>
  [
    'response_type',
    'client_id',
    'redirect_uri',
    'state',
    'code_challenge',
    'code_challenge_method',
    'scope',
    'resource',
  ]
    .filter(name => typeof source?.[name] === 'string')
    .map(name => `<input type="hidden" name="${name}" value="${escapeHtml(source[name])}">`)
    .join('')

/** Ties the consent form to the session that showed it. */
const sessionCheck = (token: string) => sha256Hex(`mcp-consent:${token}`).slice(0, 32)

function consentPage(
  res: Response,
  client: OAuthClient,
  params: AuthorizeParams,
  source: any,
  user: SessionUser,
  token: string,
  workspace: string,
) {
  const app = client.clientName || 'An AI app'
  const host = redirectHost(params.redirectUri)
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)
  page(
    res,
    200,
    `Connect ${app}?`,
    `<p><b>${escapeHtml(app)}</b> wants to use BA Client Ops Tracker as <b>${escapeHtml(user.name)}</b> in <b>${escapeHtml(workspace)}</b>.</p>
<p>It will be able to:</p>
<ul><li>see what you can see: tasks and time, trackers, RTMs and QA, and reports;</li>
<li>create tasks, change their dates, priority, open status and waiting on, comment, and log your time;</li>
<li>edit tracker rows, record test results, and raise or update defects.</li></ul>
<p class="muted">It cannot delete, close, reopen or reassign work, or send anything to Seeds or DocHub. You can end this connection any time in your profile.</p>
<p class="muted">After you allow it, you go back to <span class="host">${escapeHtml(host)}</span>.${local ? ' That is a program on your own computer: allow it only if you just started the connection there.' : ''}</p>
<form method="post" action="/oauth/authorize">${hiddenFields(source)}<input type="hidden" name="check" value="${sessionCheck(token)}">
<div class="row"><button type="submit" name="decision" value="deny">Cancel</button><button class="primary" type="submit" name="decision" value="allow">Allow</button></div></form>`,
  )
}

export function registerMcpRoutes(app: Express) {
  // ---- discovery ----
  const resourceMetadata = (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'public, max-age=3600')
    res.json(protectedResourceMetadata(publicBase(req)))
  }
  app.options(
    [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-authorization-server',
    ],
    openCors,
  )
  app.get('/.well-known/oauth-protected-resource', openCors, resourceMetadata)
  app.get('/.well-known/oauth-protected-resource/mcp', openCors, resourceMetadata)
  app.get('/.well-known/oauth-authorization-server', openCors, (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=3600')
    res.json(authorizationServerMetadata(publicBase(req)))
  })

  // ---- registration ----
  app.options('/oauth/register', openCors)
  app.post('/oauth/register', openCors, registerLimiter, async (req, res) => {
    const checked = checkRegistration(req.body)
    if (!checked.ok)
      return void res.status(400).json({ error: 'invalid_client_metadata', error_description: checked.error })
    try {
      const client = await registerClient(checked.value)
      res.status(201).json({
        client_id: client.clientId,
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: client.clientName || undefined,
        redirect_uris: client.redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      })
    } catch (error) {
      oauthServerError(res, error)
    }
  })

  // ---- the person allows the app ----
  app.get('/oauth/authorize', async (req, res) => {
    try {
      const base = publicBase(req)
      const read = await readAuthorize(req.query, base)
      if ('fatal' in read) return void page(res, 400, 'This connection can’t start', `<p>${escapeHtml(read.fatal)}</p>`)
      if ('redirect' in read) return void res.redirect(302, read.redirect!)
      const { token, user } = sessionFromRequest(req)
      if (user && user.status === 'Active') {
        if (user.accountType === 'platform' || !user.organizationId)
          return void page(
            res,
            403,
            'Use a workspace account',
            '<p>Internal Admin can’t be connected. Sign out, then sign in to your workspace and try again.</p>',
          )
        const organization = await organizationById(user.organizationId)
        return void consentPage(
          res,
          read.client,
          read.params,
          req.query,
          user,
          token,
          organization?.name || 'your workspace',
        )
      }
      const here = req.originalUrl
      if (req.query.continue !== '1')
        // Arriving from the AI app's site, the session cookie stays behind: one click here brings it.
        return void page(
          res,
          200,
          `Connect ${read.client.clientName || 'an AI app'}`,
          `<p>To connect it to BA Client Ops Tracker, continue to check who is signed in.</p>
<form method="get" action="/oauth/authorize">${hiddenFields(req.query)}<input type="hidden" name="continue" value="1">
<div class="row"><button class="primary" type="submit">Continue</button></div></form>`,
        )
      page(
        res,
        200,
        'Sign in first',
        `<p>Sign in to BA Client Ops Tracker. You come straight back here afterwards.</p>
<div class="row"><a class="button primary" href="/?mcp_return=${encodeURIComponent(here)}">Sign in</a></div>`,
      )
    } catch (error) {
      if (error instanceof McpSetupError)
        return void page(res, 503, 'Not set up yet', `<p>${escapeHtml(error.message)}</p>`)
      console.error('MCP authorize failed:', error)
      page(res, 500, 'Something went wrong', '<p>Try connecting again in a moment.</p>')
    }
  })

  app.post('/oauth/authorize', form, async (req, res) => {
    try {
      const base = publicBase(req)
      const read = await readAuthorize(req.body, base)
      if ('fatal' in read) return void page(res, 400, 'This connection can’t start', `<p>${escapeHtml(read.fatal)}</p>`)
      if ('redirect' in read) return void res.redirect(303, read.redirect!)
      const { token, user } = sessionFromRequest(req)
      if (
        !user ||
        user.status !== 'Active' ||
        user.accountType === 'platform' ||
        !user.organizationId ||
        field(req.body, 'check') !== sessionCheck(token)
      )
        return void page(
          res,
          403,
          'Sign-in changed',
          '<p>Your sign-in changed while this page was open. Start the connection again from the AI app.</p>',
        )
      const { params } = read
      if (field(req.body, 'decision') !== 'allow')
        return void res.redirect(
          303,
          withQuery(params.redirectUri, {
            error: 'access_denied',
            error_description: 'The person cancelled.',
            state: params.state,
            iss: base,
          }),
        )
      const code = await createCode({
        clientId: params.clientId,
        organizationId: user.organizationId,
        userId: user.id,
        redirectUri: params.redirectUri,
        codeChallenge: params.codeChallenge,
        scope: params.scope,
        resource: params.resource,
      })
      res.redirect(303, withQuery(params.redirectUri, { code, state: params.state, iss: base }))
    } catch (error) {
      if (error instanceof McpSetupError)
        return void page(res, 503, 'Not set up yet', `<p>${escapeHtml(error.message)}</p>`)
      console.error('MCP consent failed:', error)
      page(res, 500, 'Something went wrong', '<p>Try connecting again in a moment.</p>')
    }
  })

  // ---- tokens ----
  const tokenError = (res: Response, status: number, error: string, description: string) =>
    res.status(status).json({ error, error_description: description })
  app.options(['/oauth/token', '/oauth/revoke'], openCors)
  app.post('/oauth/token', openCors, tokenLimiter, form, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Pragma', 'no-cache')
    try {
      const body = req.body || {}
      const client = await clientById(field(body, 'client_id'))
      if (!client) return void tokenError(res, 401, 'invalid_client', 'Unknown client_id.')
      const grant = field(body, 'grant_type')
      if (grant === 'authorization_code') {
        const code = await consumeCode(field(body, 'code'))
        if (
          !code ||
          code.clientId !== client.clientId ||
          code.redirectUri !== field(body, 'redirect_uri') ||
          !pkceMatches(body.code_verifier, code.codeChallenge)
        )
          return void tokenError(res, 400, 'invalid_grant', 'The code is invalid, expired, used, or does not match.')
        const resource = field(body, 'resource')
        if (resource && resource.replace(/\/+$/, '') !== code.resource)
          return void tokenError(res, 400, 'invalid_target', 'The resource does not match.')
        const issued = await createConnection({
          clientId: client.clientId,
          organizationId: code.organizationId,
          userId: code.userId,
          scope: code.scope,
        })
        return void res.json(tokenBody(issued))
      }
      if (grant === 'refresh_token') {
        const issued = await refreshConnection(field(body, 'refresh_token'), client.clientId)
        if (!issued)
          return void tokenError(res, 400, 'invalid_grant', 'The refresh token is invalid, expired or revoked.')
        return void res.json(tokenBody(issued))
      }
      tokenError(res, 400, 'unsupported_grant_type', 'Use authorization_code or refresh_token.')
    } catch (error) {
      oauthServerError(res, error)
    }
  })

  app.post('/oauth/revoke', openCors, tokenLimiter, form, async (req, res) => {
    try {
      await revokeByToken(field(req.body, 'token'))
      res.status(200).end()
    } catch (error) {
      oauthServerError(res, error)
    }
  })

  // ---- the person's own connections ----
  app.get('/api/me/ai-connections', requireAuth, requireTenantWorkspace, async (req, res) => {
    const user = (req as any).authUser as SessionUser
    try {
      res.json({ connections: await connectionsOf(String(user.organizationId), user.id), available: true })
    } catch (error) {
      if (error instanceof McpSetupError)
        return void res.json({ connections: [], available: false, error: error.message })
      console.error('Listing AI connections failed:', error)
      res.status(500).json({ error: 'Connections could not be loaded.' })
    }
  })
  app.delete('/api/me/ai-connections/:id', requireAuth, requireTenantWorkspace, async (req, res) => {
    const user = (req as any).authUser as SessionUser
    try {
      const ended = await revokeConnection(String(user.organizationId), user.id, String(req.params.id))
      if (!ended) return void res.status(404).json({ error: 'That connection was not found or has already ended.' })
      res.json({ ok: true })
    } catch (error) {
      if (error instanceof McpSetupError) return void res.status(503).json({ error: error.message })
      console.error('Ending an AI connection failed:', error)
      res.status(500).json({ error: 'The connection could not be ended.' })
    }
  })

  // ---- the MCP endpoint ----
  app.options('/mcp', openCors)
  app.get('/mcp', openCors, (req, res) => {
    // No server-to-client stream: answers come back on each POST.
    if (!bearer(req)) return void unauthorized(req, res)
    res.setHeader('Allow', 'POST')
    res.status(405).json({ error: 'Use POST for MCP messages.' })
  })
  app.delete('/mcp', openCors, (_req, res) => {
    res.setHeader('Allow', 'POST')
    res.status(405).json({ error: 'This server keeps no MCP sessions.' })
  })
  app.post('/mcp', openCors, async (req, res) => {
    const token = bearer(req)
    if (!token) return void unauthorized(req, res)
    let session: McpSession | null = null
    try {
      const connection = await connectionForAccessToken(token)
      if (!connection) return void unauthorized(req, res, 'invalid_token')
      const messages = Array.isArray(req.body) ? req.body : [req.body]
      if (req.body === undefined || !messages.length)
        return void res
          .status(400)
          .json({ jsonrpc: '2.0', id: null, error: { code: RPC.parse, message: 'Send a JSON-RPC message as JSON.' } })

      let tools: McpTool[] | null = null
      let workspace: Promise<any> | null = null
      const today = todayKey()
      const signIn = async () => (session ??= await openSession(connection))
      const handlers = {
        tools: async () => (tools ??= toolsFor((await signIn()).user)),
        call: async (tool: McpTool, args: Record<string, any>) => {
          const current = await signIn()
          return tool.run(args, { session: current, today, state: () => (workspace ??= scopedWorkspace(current.user)) })
        },
      }
      const answers: JsonRpcResponse[] = []
      for (const message of messages) {
        const answer = await handleMessage(message, handlers)
        if (answer) answers.push(answer)
      }
      if (!answers.length) return void res.status(202).end()
      res.setHeader('Cache-Control', 'no-store')
      res.json(Array.isArray(req.body) ? answers : answers[0])
    } catch (error) {
      if (error instanceof McpSetupError) return void res.status(503).json({ error: error.message })
      if (error instanceof McpAccessError)
        return void res.status(403).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: error.message } })
      console.error('MCP request failed:', error)
      res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: RPC.internal, message: 'The tracker could not answer. Try again.' },
      })
    } finally {
      ;(session as McpSession | null)?.close()
    }
  })

  // Unused codes and long-ended connections are cleared now and then.
  const pruneTimer = setInterval(() => void pruneOAuth().catch(() => undefined), 6 * 60 * 60 * 1000)
  pruneTimer.unref()
}

function bearer(req: Request) {
  const header = String(req.headers.authorization || '')
  const match = /^Bearer\s+([A-Za-z0-9\-._~+/]+=*)$/i.exec(header.trim())
  return match ? match[1] : ''
}

function unauthorized(req: Request, res: Response, error = '') {
  res.setHeader('WWW-Authenticate', wwwAuthenticate(publicBase(req), error))
  res
    .status(401)
    .json({ error: error || 'unauthorized', error_description: 'Connect with OAuth to use this MCP server.' })
}

function tokenBody(issued: { accessToken: string; refreshToken: string; expiresIn: number; scope: string }) {
  return {
    access_token: issued.accessToken,
    token_type: 'Bearer',
    expires_in: issued.expiresIn,
    refresh_token: issued.refreshToken,
    scope: issued.scope,
  }
}

function oauthServerError(res: Response, error: unknown) {
  if (error instanceof McpSetupError)
    return void res.status(503).json({ error: 'temporarily_unavailable', error_description: error.message })
  console.error('OAuth request failed:', error)
  res.status(500).json({ error: 'server_error', error_description: 'Try again in a moment.' })
}
