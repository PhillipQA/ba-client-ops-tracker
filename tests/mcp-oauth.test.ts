import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  acceptableRedirect,
  authorizationServerMetadata,
  checkRegistration,
  mcpResource,
  pkceMatches,
  protectedResourceMetadata,
  publicBase,
  redirectAllowed,
  validChallenge,
  withQuery,
  wwwAuthenticate,
} from '../server/mcp/oauth'

const BASE = 'https://batracker.example.com'
const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk-long-enough'
const challenge = createHash('sha256').update(verifier).digest('base64url')

test('discovery: the resource is the /mcp address and names this server as its authorization server', () => {
  const resource = protectedResourceMetadata(BASE)
  assert.equal(resource.resource, `${BASE}/mcp`)
  assert.deepEqual(resource.authorization_servers, [BASE])
  const server = authorizationServerMetadata(BASE)
  assert.equal(server.issuer, BASE)
  assert.equal(server.registration_endpoint, `${BASE}/oauth/register`)
  assert.equal(server.token_endpoint, `${BASE}/oauth/token`)
  // What Claude checks: S256 PKCE, public clients, and the two grants.
  assert.deepEqual(server.code_challenge_methods_supported, ['S256'])
  assert.deepEqual(server.token_endpoint_auth_methods_supported, ['none'])
  assert.deepEqual(server.grant_types_supported, ['authorization_code', 'refresh_token'])
  assert.match(
    wwwAuthenticate(BASE),
    /^Bearer resource_metadata="https:\/\/batracker\.example\.com\/\.well-known\/oauth-protected-resource"/,
  )
  assert.match(wwwAuthenticate(BASE, 'invalid_token'), /error="invalid_token"/)
})

test('the public address comes from APP_BASE_URL without a trailing slash, else from the request', () => {
  const req = { protocol: 'http', get: () => 'localhost:5173' } as any
  assert.equal(publicBase(req, 'https://batracker.example.com/'), BASE)
  assert.equal(publicBase(req, ''), 'http://localhost:5173')
  assert.equal(mcpResource(BASE), `${BASE}/mcp`)
})

test('PKCE: only S256 of the verifier sent at sign-in matches', () => {
  assert.ok(validChallenge(challenge))
  assert.ok(pkceMatches(verifier, challenge))
  assert.equal(pkceMatches(`${verifier}x`, challenge), false)
  assert.equal(pkceMatches('short', createHash('sha256').update('short').digest('base64url')), false)
  assert.equal(pkceMatches(undefined, challenge), false)
  assert.equal(validChallenge('plain-text-challenge'), false)
})

test('return addresses: https, or http on this computer; loopback matches on any port', () => {
  assert.ok(acceptableRedirect('https://claude.ai/api/mcp/auth_callback'))
  assert.ok(acceptableRedirect('http://localhost:3118/callback'))
  assert.ok(acceptableRedirect('http://127.0.0.1/callback'))
  for (const bad of [
    'http://evil.example/callback',
    'javascript:alert(1)',
    'https://user:pw@claude.ai/x',
    'https://claude.ai/x#frag',
    42,
  ])
    assert.equal(acceptableRedirect(bad), false, String(bad))

  const claude = ['https://claude.ai/api/mcp/auth_callback']
  assert.ok(redirectAllowed(claude, 'https://claude.ai/api/mcp/auth_callback'))
  assert.equal(redirectAllowed(claude, 'https://claude.ai/api/mcp/auth_callback/other'), false)
  assert.equal(redirectAllowed(claude, 'https://claude.com/api/mcp/auth_callback'), false)

  const local = ['http://localhost/callback', 'http://127.0.0.1/callback']
  assert.ok(redirectAllowed(local, 'http://localhost:51234/callback'))
  assert.ok(redirectAllowed(local, 'http://127.0.0.1:8080/callback'))
  assert.equal(redirectAllowed(local, 'http://localhost:51234/other'), false)
  assert.equal(redirectAllowed(local, 'https://localhost:51234/callback'), false)
  // A registered https address never matches on another port.
  assert.equal(redirectAllowed(['https://app.example/cb'], 'https://app.example:8443/cb'), false)
})

test('registration: public clients with code + refresh only, 1–10 acceptable return addresses', () => {
  const ok = checkRegistration({
    client_name: '  Claude  ',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback'],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  })
  assert.ok(ok.ok)
  if (ok.ok) {
    assert.equal(ok.value.clientName, 'Claude')
    assert.deepEqual(ok.value.redirectUris, ['https://claude.ai/api/mcp/auth_callback'])
  }
  assert.equal(checkRegistration({ redirect_uris: [] }).ok, false)
  assert.equal(checkRegistration({ redirect_uris: ['http://evil.example/cb'] }).ok, false)
  assert.equal(
    checkRegistration({ redirect_uris: ['https://a.example/cb'], token_endpoint_auth_method: 'client_secret_basic' })
      .ok,
    false,
  )
  assert.equal(
    checkRegistration({ redirect_uris: ['https://a.example/cb'], grant_types: ['client_credentials'] }).ok,
    false,
  )
  assert.equal(checkRegistration({ redirect_uris: ['https://a.example/cb'], response_types: ['token'] }).ok, false)
  assert.equal(
    checkRegistration({ redirect_uris: Array.from({ length: 11 }, (_, i) => `https://a.example/${i}`) }).ok,
    false,
  )
})

test('the app is sent back with its parameters added and nothing lost', () => {
  const url = new URL(
    withQuery('https://claude.ai/api/mcp/auth_callback?x=1', { code: 'abc', state: 's t', error: undefined }),
  )
  assert.equal(url.searchParams.get('x'), '1')
  assert.equal(url.searchParams.get('code'), 'abc')
  assert.equal(url.searchParams.get('state'), 's t')
  assert.equal(url.searchParams.has('error'), false)
})
