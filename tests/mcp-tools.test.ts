import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { newTaskFrom, registerTaskWriteRoutes } from '../server/tasks/task-write-routes'
import { allTools, toolsFor } from '../server/mcp/mcp-tools'

const admin = { id: 'u-admin', name: 'Ada Admin', role: 'Administrator', modules: [], status: 'Active' } as any
const today = '2026-12-08'
const state = () => ({
  clients: [
    { id: 'c1', name: 'Think Library' },
    { id: 'c2', name: 'Old Client', archived: true },
  ],
  projects: [
    { id: 'p1', name: 'Makati rollout', clientId: 'c1' },
    { id: 'p2', name: 'Finished', clientId: 'c1', seedsArchived: true },
    { id: 'p3', name: 'Elsewhere', clientId: 'c9' },
  ],
  accounts: [
    { id: 'u-admin', name: 'Ada Admin', username: 'ada', role: 'Administrator', status: 'Active' },
    { id: 'u-bo', name: 'Bo Contributor', username: 'bo', role: 'Contributor', status: 'Active' },
    { id: 'u-off', name: 'Off Person', username: 'off', role: 'Contributor', status: 'Disabled' },
  ],
  items: [
    {
      id: 't1',
      type: 'Task',
      title: 'Go live',
      clientId: 'c1',
      projectId: 'p1',
      status: 'Open',
      assignedToUserId: 'u-bo',
    },
    {
      id: 't3',
      type: 'Task',
      title: 'Kickoff',
      clientId: 'c1',
      projectId: '',
      status: 'Open',
      assignedToUserId: 'u-bo',
    },
    {
      id: 't2',
      type: 'Task',
      title: 'Done task',
      clientId: 'c1',
      projectId: 'p1',
      status: 'Closed',
      assignedToUserId: 'u-bo',
    },
  ],
  taskSettings: {
    statuses: [
      { id: 'open', label: 'Open', closed: false },
      { id: 'progress', label: 'In Progress', closed: false },
      { id: 'closed', label: 'Closed', closed: true },
    ],
  },
})

test('a new task needs an active client; its project is optional but must be active, open and the client’s', () => {
  const task = newTaskFrom(
    { title: '  UAT sign-off ', clientId: 'c1', projectId: 'p1', priority: 'High', dueDate: '2026-12-20' },
    state(),
    admin,
    today,
  )
  assert.equal(task.title, 'UAT sign-off')
  assert.equal(task.status, 'Open')
  assert.equal(task.priority, 'High')
  assert.equal(task.dueDate, '2026-12-20')
  assert.equal(task.assignedToUserId, 'u-admin')
  assert.equal(task.dateRaised, today)
  assert.equal(newTaskFrom({ title: 'Client only', clientId: 'c1' }, state(), admin, today).projectId, '')

  const refused = (body: any, pattern: RegExp) => assert.throws(() => newTaskFrom(body, state(), admin, today), pattern)
  refused({ title: 'x', clientId: 'c2' }, /active client/)
  refused({ title: 'x' }, /active client/)
  refused({ title: 'x', clientId: 'c1', projectId: 'p3' }, /different client/)
  refused({ title: 'x', clientId: 'c1', projectId: 'nope' }, /active project/)
  refused({ title: 'x', clientId: 'c1', projectId: 'p2' }, /completed/)
  refused({ title: '', clientId: 'c1' }, /task title/)
  refused({ title: 'x'.repeat(201), clientId: 'c1' }, /200 characters/)
  refused({ title: 'x', clientId: 'c1', priority: 'Whenever' }, /Priority/)
  refused({ title: 'x', clientId: 'c1', dueDate: '20/12/2026' }, /Due date/)
  refused({ title: 'x', clientId: 'c1', assignedToUserId: 'u-off' }, /active team member/)
  // Same title for the same client and project: refused, with the existing task's id.
  assert.throws(
    () => newTaskFrom({ title: 'go live', clientId: 'c1', projectId: 'p1' }, state(), admin, today),
    (error: any) => error.status === 409 && error.extra.taskId === 't1',
  )
  // Client-only tasks are unique for the client too; the same title under a project is a different task.
  assert.throws(
    () => newTaskFrom({ title: ' kickoff ', clientId: 'c1' }, state(), admin, today),
    (error: any) => error.status === 409 && error.extra.taskId === 't3',
  )
  assert.equal(
    newTaskFrom({ title: 'Kickoff', clientId: 'c1', projectId: 'p1' }, state(), admin, today).title,
    'Kickoff',
  )
})

test('a subtask goes under an open task and takes its client, project and assignee', () => {
  const subtask = newTaskFrom({ title: 'Print receipts', parentTaskId: 't1' }, state(), admin, today) as any
  assert.equal(subtask.parentTaskId, 't1')
  assert.equal(subtask.clientId, 'c1')
  assert.equal(subtask.projectId, 'p1')
  assert.equal(subtask.assignedToUserId, 'u-bo')
  assert.equal(subtask.assignmentInherited, true)
  assert.throws(() => newTaskFrom({ title: 'x', parentTaskId: 't2' }, state(), admin, today))
  assert.throws(() => newTaskFrom({ title: 'x', parentTaskId: 'missing' }, state(), admin, today), /not found/)
})

test('the task routes are POST /api/tasks and POST /api/tasks/updates', () => {
  const saves: any[] = []
  let current: any = state()
  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => {
    ;(req as any).authUser = { ...admin, organizationId: 'org-1', modules: ['items'] }
    next()
  })
  registerTaskWriteRoutes(app, {
    commitWork: async (_tenant, next) => {
      saves.push(next)
      current = next
    },
  })
  // requireAuth reads the real session store, so this test checks only that the routes are registered here;
  // their rules are covered by newTaskFrom above and by the shared Jarvis update rules (taskUpdate).
  const routes = (app as any)._router.stack
    .filter((layer: any) => layer.route)
    .map((layer: any) => `${Object.keys(layer.route.methods)[0]} ${layer.route.path}`)
  assert.deepEqual(routes.sort(), ['post /api/tasks', 'post /api/tasks/updates'])
  assert.equal(saves.length, 0)
  assert.ok(current)
})

test('tools: unique names, an object schema and a description each; nothing deletes', () => {
  const tools = allTools()
  const names = tools.map(tool => tool.name)
  assert.equal(new Set(names).size, names.length)
  for (const tool of tools) {
    assert.equal((tool.inputSchema as any).type, 'object', tool.name)
    assert.ok(tool.description.length > 20, `${tool.name} needs a description`)
    assert.doesNotMatch(tool.name, /delete|remove|close|archive|send/, tool.name)
  }
  for (const expected of [
    'find_tasks',
    'get_task',
    'create_task',
    'update_tasks',
    'log_time',
    'list_trackers',
    'update_tracker_row',
    'list_rtms',
    'record_test_result',
    'create_defect',
    'create_test_cases',
    'list_reports',
    'run_report',
  ])
    assert.ok(names.includes(expected), expected)
})

test('a person gets the tools of their modules, and a Viewer only the read-only ones', () => {
  const names = (user: any) => toolsFor(user).map(tool => tool.name)
  const tasksOnly = names({ id: 'u', role: 'Contributor', modules: ['items'] })
  assert.ok(tasksOnly.includes('create_task'))
  assert.ok(!tasksOnly.includes('list_trackers'))
  assert.ok(!tasksOnly.includes('list_rtms'))

  const viewer = names({ id: 'v', role: 'Viewer', modules: ['items', 'trackers', 'requirements', 'reports'] })
  assert.ok(viewer.includes('find_tasks'))
  assert.ok(viewer.includes('run_report'))
  for (const write of [
    'create_task',
    'update_tasks',
    'log_time',
    'update_tracker_row',
    'record_test_result',
    'create_defect',
    'create_test_cases',
  ])
    assert.ok(!viewer.includes(write), write)
})

test('create_test_cases: drafts only, requirements by code, one bad case does not stop the rest', async () => {
  const tool = allTools().find(entry => entry.name === 'create_test_cases')!
  assert.equal(tool.readOnly, false)
  assert.equal(tool.module, 'requirements')
  const rtm = {
    id: 'm1',
    name: 'BXI RTM',
    requirements: [
      { id: 'r1', code: 'REQ-001', title: 'Login' },
      { id: 'r2', code: 'REQ-002', title: 'Lock after wrong PINs' },
    ],
  }
  const posted: any[] = []
  let next = 1
  const ctx: any = {
    today,
    state: async () => ({ ...state(), rtms: [rtm] }),
    session: {
      api: async (method: string, path: string, body: any) => {
        posted.push({ method, path, body })
        if (!body.testCase.steps.length) return { ok: false, status: 400, body: { error: 'Steps are missing.' } }
        const code = `TC-00${next++}`
        return { ok: true, status: 201, body: { testCase: { id: `tc${next}`, code, title: body.testCase.title } } }
      },
    },
  }
  const mr = 'https://gitlab.com/iripple/bxi/-/merge_requests/142'
  const result: any = await tool.run(
    {
      rtm: 'BXI RTM',
      testCases: [
        {
          title: 'Lock after 5 wrong PINs',
          requirements: ['req-002', 'r1'],
          steps: [{ action: 'Enter a wrong PIN 5 times', expected: 'The account locks' }],
          sourceLinks: [mr],
          status: 'Ready',
        },
        { title: 'Unknown requirement', requirements: ['REQ-999'], steps: [{ action: 'a', expected: 'b' }] },
        { title: 'Server refuses', steps: [] },
      ],
    },
    ctx,
  )
  assert.deepEqual(
    result.created.map((entry: any) => entry.code),
    ['TC-001'],
  )
  assert.equal(result.failed.length, 2)
  assert.match(result.failed[0].error, /No requirement REQ-999/)
  assert.match(result.failed[1].error, /Steps are missing/)
  assert.equal(posted.length, 2, 'the case with an unknown requirement is not sent')
  const first = posted[0]
  assert.equal(first.method, 'POST')
  assert.equal(first.path, '/api/requirements/test-cases')
  assert.equal(first.body.matrixId, 'm1')
  assert.equal(first.body.testCase.status, 'Draft', 'always a draft, whatever the AI asks')
  assert.deepEqual(first.body.testCase.requirementIds, ['r2', 'r1'])
  assert.deepEqual(first.body.testCase.sourceLinks, [mr])

  await assert.rejects(
    () =>
      tool.run({ rtm: 'BXI RTM', testCases: [{ title: 'Only bad', requirements: ['REQ-999'], steps: [] }] }, ctx),
    /No test case was added/,
  )
  await assert.rejects(
    () =>
      tool.run(
        { rtm: 'BXI RTM', testCases: Array.from({ length: 21 }, (_, i) => ({ title: `T${i}`, steps: [] })) },
        ctx,
      ),
    /At most 20/,
  )
})
