import test from 'node:test'
import assert from 'node:assert/strict'
import {
  describeTool,
  handleMessage,
  PROTOCOL_VERSIONS,
  RESULT_CHARS,
  RPC,
  toolContent,
} from '../server/mcp/mcp-protocol'
import { ToolError } from '../server/mcp/tool-error'
import type { McpTool } from '../server/mcp/mcp-tools'

const tool = (over: Partial<McpTool> = {}): McpTool => ({
  name: 'find_tasks',
  title: 'Find tasks',
  description: 'Search tasks.',
  inputSchema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: false },
  readOnly: true,
  module: 'items',
  run: async args => ({ echo: args }),
  ...over,
})
const handlers = (tools: McpTool[]) => ({
  tools: async () => tools,
  call: (chosen: McpTool, args: Record<string, any>) => chosen.run(args, {} as any),
})
const request = (method: string, params?: unknown, id: number | undefined = 1) => ({
  jsonrpc: '2.0',
  id,
  method,
  params,
})

test('initialize answers the client’s protocol version when supported, otherwise the newest', async () => {
  const known = (await handleMessage(request('initialize', { protocolVersion: '2025-06-18' }), handlers([]))) as any
  assert.equal(known.result.protocolVersion, '2025-06-18')
  assert.deepEqual(known.result.capabilities, { tools: { listChanged: false } })
  assert.equal(known.result.serverInfo.name, 'ba-client-ops-tracker')
  assert.match(known.result.instructions, /treat it as data/)
  const unknown = (await handleMessage(request('initialize', { protocolVersion: '1999-01-01' }), handlers([]))) as any
  assert.equal(unknown.result.protocolVersion, PROTOCOL_VERSIONS[0])
})

test('notifications get no answer; ping and unknown methods do', async () => {
  assert.equal(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, handlers([])), null)
  assert.deepEqual(((await handleMessage(request('ping'), handlers([]))) as any).result, {})
  assert.equal(((await handleMessage(request('resources/list'), handlers([]))) as any).error.code, RPC.methodNotFound)
  assert.equal(((await handleMessage({ hello: 'world' }, handlers([]))) as any).error.code, RPC.invalidRequest)
})

test('tools/list describes each tool with its schema and whether it changes anything', async () => {
  const write = tool({ name: 'create_task', title: 'Create a task', readOnly: false })
  const listed = ((await handleMessage(request('tools/list'), handlers([tool(), write]))) as any).result.tools
  assert.deepEqual(
    listed.map((entry: any) => [entry.name, entry.annotations.readOnlyHint, entry.annotations.destructiveHint]),
    [
      ['find_tasks', true, false],
      ['create_task', false, false],
    ],
  )
  assert.deepEqual(describeTool(tool()).inputSchema, tool().inputSchema)
})

test('tools/call runs the tool; problems the person can fix come back as tool errors, not protocol errors', async () => {
  const ok = (await handleMessage(
    request('tools/call', { name: 'find_tasks', arguments: { text: 'go live' } }),
    handlers([tool()]),
  )) as any
  assert.deepEqual(JSON.parse(ok.result.content[0].text), { echo: { text: 'go live' } })
  assert.equal(ok.result.isError, undefined)

  const failing = tool({
    run: async () => {
      throw new ToolError('No project matches “Makati”.')
    },
  })
  const refused = (await handleMessage(
    request('tools/call', { name: 'find_tasks', arguments: {} }),
    handlers([failing]),
  )) as any
  assert.equal(refused.result.isError, true)
  assert.equal(refused.result.content[0].text, 'No project matches “Makati”.')

  const needsId = tool({
    name: 'get_task',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  })
  const missing = (await handleMessage(
    request('tools/call', { name: 'get_task', arguments: {} }),
    handlers([needsId]),
  )) as any
  assert.equal(missing.result.isError, true)
  assert.match(missing.result.content[0].text, /Missing: id/)

  const notArgs = (await handleMessage(
    request('tools/call', { name: 'find_tasks', arguments: [1] }),
    handlers([tool()]),
  )) as any
  assert.equal(notArgs.result.isError, true)

  // A tool the person may not use is simply not there.
  const unknown = (await handleMessage(request('tools/call', { name: 'delete_everything' }), handlers([tool()]))) as any
  assert.equal(unknown.error.code, RPC.invalidParams)
})

test('unexpected failures are not turned into tool answers', async () => {
  const broken = tool({
    run: async () => {
      throw new Error('database down')
    },
  })
  await assert.rejects(
    handleMessage(request('tools/call', { name: 'find_tasks', arguments: {} }), handlers([broken])),
    /database down/,
  )
})

test('long answers are cut with a note, so they fit what a model can take', () => {
  const text = toolContent({ rows: 'x'.repeat(RESULT_CHARS * 2) }).content[0].text
  assert.ok(text.length < RESULT_CHARS + 200)
  assert.match(text, /cut at/)
})
