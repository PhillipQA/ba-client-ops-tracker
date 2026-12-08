/**
 * MCP connector: an AI app (played by this test, like Claude would) registers, the person allows it on the consent
 * page, the app swaps the code for tokens, uses tools as that person (create and update a task, comment, log time,
 * look up trackers, RTMs and reports), refreshes its token, and the person disconnects it from My profile.
 */
import { createHash, randomBytes } from 'node:crypto'
import { expect, test, type APIRequestContext } from '@playwright/test'
import { ADMIN_STATE, createClient, dialog, open, shot, taskRow, unique } from './support/app'

test.use({ storageState: ADMIN_STATE })

const CALLBACK = 'http://127.0.0.1:47123/callback'

async function mcp(request: APIRequestContext, token: string, method: string, params?: unknown) {
  const response = await request.post('/mcp', {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: Math.floor(Math.random() * 1e6), method, params },
  })
  return { status: response.status(), body: response.status() === 200 ? await response.json() : null }
}

async function tool(request: APIRequestContext, token: string, name: string, args: Record<string, unknown> = {}) {
  const { status, body } = await mcp(request, token, 'tools/call', { name, arguments: args })
  expect(status, `${name} answered`).toBe(200)
  const result = body.result
  expect(result.isError, `${name}: ${result.content?.[0]?.text}`).toBeFalsy()
  return JSON.parse(result.content[0].text)
}

test('connect an AI app with OAuth, work through MCP tools, then disconnect it', async ({
  page,
  request,
}, testInfo) => {
  // Without a token, /mcp says where to sign in.
  const anonymous = await request.post('/mcp', { data: { jsonrpc: '2.0', id: 1, method: 'initialize' } })
  expect(anonymous.status()).toBe(401)
  expect(anonymous.headers()['www-authenticate']).toContain('resource_metadata=')
  const resource = await (await request.get('/.well-known/oauth-protected-resource')).json()
  expect(resource.resource).toMatch(/\/mcp$/)
  const server = await (await request.get('/.well-known/oauth-authorization-server')).json()
  expect(server.code_challenge_methods_supported).toEqual(['S256'])

  // The app registers itself.
  const registered = await request.post('/oauth/register', {
    data: {
      client_name: 'E2E Claude',
      redirect_uris: ['http://127.0.0.1/callback'],
      token_endpoint_auth_method: 'none',
    },
  })
  expect(registered.status()).toBe(201)
  const { client_id: clientId } = await registered.json()

  // The person allows it (signed in already, so the consent page shows straight away).
  const client = await createClient(page)
  const verifier = randomBytes(48).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  await page.route('http://127.0.0.1:47123/**', route => route.fulfill({ status: 200, body: 'back in the app' }))
  const authorize = new URL('/oauth/authorize', page.url())
  for (const [key, value] of Object.entries({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'xyz',
    resource: resource.resource,
  }))
    authorize.searchParams.set(key, value)
  await page.goto(authorize.toString())
  await expect(page.getByRole('heading', { name: 'Connect E2E Claude?' })).toBeVisible()
  await expect(page.getByText('It cannot delete, close, reopen or reassign work')).toBeVisible()
  await shot(page, testInfo, '01-consent')
  await page.getByRole('button', { name: 'Allow' }).click()
  await page.waitForURL(/127\.0\.0\.1:47123\/callback\?/)
  const back = new URL(page.url())
  expect(back.searchParams.get('state')).toBe('xyz')
  const code = back.searchParams.get('code') || ''
  expect(code).not.toBe('')

  // The app swaps the code for tokens, once (with the PKCE verifier).
  const form = {
    grant_type: 'authorization_code',
    code,
    redirect_uri: CALLBACK,
    client_id: clientId,
    code_verifier: verifier,
  }
  const tokens = await (await request.post('/oauth/token', { form })).json()
  expect(tokens.token_type).toBe('Bearer')
  expect(tokens.refresh_token).toBeTruthy()
  expect((await request.post('/oauth/token', { form })).status()).toBe(400)

  // MCP: the handshake, the person's tools, then work as them.
  const init = await mcp(request, tokens.access_token, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'e2e', version: '1' },
  })
  expect(init.body.result.serverInfo.name).toBe('ba-client-ops-tracker')
  const listed = (await mcp(request, tokens.access_token, 'tools/list')).body.result.tools.map((t: any) => t.name)
  for (const name of [
    'find_tasks',
    'create_task',
    'update_tasks',
    'log_time',
    'list_trackers',
    'list_rtms',
    'list_reports',
  ])
    expect(listed).toContain(name)

  const title = unique('MCP Task')
  const created = await tool(request, tokens.access_token, 'create_task', { title, client, priority: 'Medium' })
  const taskId = created.created.id
  const found = await tool(request, tokens.access_token, 'find_tasks', { text: title })
  expect(found.tasks.map((t: any) => t.id)).toContain(taskId)
  const updated = await tool(request, tokens.access_token, 'update_tasks', {
    updates: [{ taskId, priority: 'High', followUpDate: '2030-01-15' }],
  })
  expect(updated.updated[0].priority).toBe('High')
  await tool(request, tokens.access_token, 'add_task_comment', { taskId, text: 'Added from the MCP connector test.' })
  const today = new Date().toISOString().slice(0, 10)
  await tool(request, tokens.access_token, 'log_time', { taskId, date: today, hours: 0.5, category: 'Meeting' })
  const task = await tool(request, tokens.access_token, 'get_task', { id: taskId })
  expect(task.priority).toBe('High')
  expect(task.followUpDate).toBe('2030-01-15')
  expect(task.comments.at(-1).text).toContain('MCP connector test')
  expect(task.timeLogged.hours).toBe(0.5)
  // A duplicate title is refused as a tool error, not a failure.
  const duplicate = await mcp(request, tokens.access_token, 'tools/call', {
    name: 'create_task',
    arguments: { title, client },
  })
  expect(duplicate.body.result.isError).toBe(true)

  expect(Array.isArray((await tool(request, tokens.access_token, 'list_trackers')).trackers)).toBe(true)
  expect(Array.isArray((await tool(request, tokens.access_token, 'list_rtms')).rtms)).toBe(true)
  const reports = (await tool(request, tokens.access_token, 'list_reports')).reports
  if (reports.length)
    expect(
      Array.isArray((await tool(request, tokens.access_token, 'run_report', { report: reports[0].id })).widgets),
    ).toBe(true)

  // What the AI did shows in the app.
  await open(page, '/tasks', 'Tasks')
  await expect(taskRow(page, title)).toContainText('High')
  await shot(page, testInfo, '02-task-made-through-mcp')

  // Refreshing replaces both tokens; the old refresh token stops working.
  const refreshForm = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId }
  const refreshed = await (await request.post('/oauth/token', { form: refreshForm })).json()
  expect(refreshed.access_token).not.toBe(tokens.access_token)
  expect((await request.post('/oauth/token', { form: refreshForm })).status()).toBe(400)
  expect((await mcp(request, refreshed.access_token, 'ping')).status).toBe(200)

  // The person disconnects it from My profile; its token stops working.
  await page.locator('[data-tour="profile"]').click()
  const profile = dialog(page, 'My profile')
  const section = profile.getByRole('region', { name: 'Connected AI apps' })
  await expect(section.getByText('E2E Claude')).toBeVisible()
  await section.scrollIntoViewIfNeeded()
  await shot(page, testInfo, '03-connected-apps')
  await section.getByRole('button', { name: 'Disconnect' }).first().click()
  await expect(section.getByText('E2E Claude is disconnected')).toBeVisible()
  expect((await mcp(request, refreshed.access_token, 'ping')).status).toBe(401)
})
