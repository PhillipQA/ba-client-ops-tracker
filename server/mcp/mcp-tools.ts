// The MCP server's tools: what an AI app connected to a person's account can look up and do.
//
// Everything runs as that person (see mcp-session.ts): lookups read the workspace scoped to what they can see, the
// same way Jarvis does, and changes go through the app's own API routes, so the screens' rules apply. Changes are the
// safe ones only: create work, change dates / priority / open status / waiting on, comment, log time, edit tracker
// rows, draft test cases, record test results and raise or update defects. Nothing here deletes, closes, reassigns or sends to Seeds or
// DocHub.

import { scopedState, scopeFor } from '../../src/shared/access'
import { agentTools, type AgentTool } from '../ai/assistant-agent'
import { EFFORT_CATEGORIES } from '../../src/features/tasks/effort'
import { DEFECT_SEVERITIES, DEFECT_STATUSES } from '../../src/features/requirements/defects'
import { STEP_MARKS } from '../../src/features/requirements/testRuns'
import {
  TEST_CASE_LIMITS,
  TEST_CASE_PRIORITIES,
  TEST_CASE_TYPES,
} from '../../src/features/requirements/testCases'
import {
  computeWidget,
  sourceFields,
  sourceRecords,
  widgetCsv,
  type ReportData,
} from '../../src/features/reports/custom/reportData'
import { moduleAllowed } from '../core/auth'
import { followUpTimeZone } from '../core/config'
import { emptyTenantData, ensureTenantFollowUpsCurrent, tenantIdForUser } from '../core/tenant-state'
import { dateKeyInTimeZone } from '../services/follow-up-rollover'
import type { McpSession } from './mcp-session'
import { ToolError } from './tool-error'

export { ToolError }

export type ToolContext = {
  session: McpSession
  /** The person's workspace, scoped to what they may see (loaded on first use). */
  state: () => Promise<any>
  today: string
}

export type McpTool = {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  /** Changes nothing. */
  readOnly: boolean
  /** The module the person needs (one of their app modules). */
  module: string
  run: (args: Record<string, any>, ctx: ToolContext) => Promise<unknown>
}

const ROWS_MAX = 100
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
const str = (value: unknown, max = 200) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'A date, YYYY-MM-DD.' }
const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length ? { required } : {}),
  additionalProperties: false,
})

/** The API's answer, or a ToolError with its message. */
async function call(ctx: ToolContext, method: string, path: string, body?: unknown) {
  const result = await ctx.session.api(method, path, body)
  if (!result.ok) throw new ToolError(String(result.body?.error || `The request failed (${result.status}).`))
  return result.body
}

const words = (value: string) => value.toLowerCase().match(/[\p{L}\d][\p{L}\d.-]*/gu) || []
const matchesAll = (haystack: string, needle: string) => {
  const hay = haystack.toLowerCase()
  return words(needle).every(word => hay.includes(word))
}

/** A record by id, exact name, or every word of the name (or contract number, for projects). */
function pick<T extends Record<string, any>>(
  items: T[],
  given: unknown,
  label: string,
  extra?: (item: T) => string,
): T {
  const value = str(given)
  if (!value) throw new ToolError(`Say which ${label}.`)
  const found =
    items.find(item => String(item.id) === value) ||
    items.find(item => String(item.name || item.title || '').toLowerCase() === value.toLowerCase()) ||
    items.find(item => (extra ? extra(item).toLowerCase() === value.toLowerCase() : false))
  if (found) return found
  const close = items.filter(item => matchesAll(String(item.name || item.title || ''), value))
  if (close.length === 1) return close[0]
  if (close.length > 1)
    throw new ToolError(
      `More than one ${label} matches “${value}”: ${close
        .slice(0, 8)
        .map(item => `${item.name || item.title} (id ${item.id})`)
        .join('; ')}. Use the id.`,
    )
  throw new ToolError(`No ${label} matches “${value}”.`)
}

// ---------- Tasks & time: lookups shared with Jarvis ----------

const AGENT_SCHEMAS: Record<string, { title: string; inputSchema: Record<string, unknown> }> = {
  find_tasks: {
    title: 'Find tasks',
    inputSchema: object({
      text: { type: 'string', description: 'Words in the title or description.' },
      client: { type: 'string', description: 'Client name or id.' },
      project: { type: 'string', description: 'Project name, id or contract number.' },
      status: { type: 'string', enum: ['open', 'done', 'all'], description: 'Default: open.' },
      mine: { type: 'boolean', description: 'Only tasks assigned to me.' },
      limit: { type: 'integer', minimum: 1, maximum: 20 },
    }),
  },
  get_task: {
    title: 'Get a task',
    inputSchema: object({ id: { type: 'string', description: 'Task or subtask id (from find_tasks).' } }, ['id']),
  },
  due_work: {
    title: 'Due and overdue work',
    inputSchema: object({
      from: DATE,
      to: DATE,
      mine: { type: 'boolean', description: 'Only work assigned to me.' },
    }),
  },
  time_logged: {
    title: 'Time logged',
    inputSchema: object({
      from: DATE,
      to: DATE,
      mine: { type: 'boolean', description: 'false: everyone I can see. Default: only me.' },
    }),
  },
  recent_activity: {
    title: 'Recent task activity',
    inputSchema: object({
      from: DATE,
      to: DATE,
      mine: { type: 'boolean', description: 'false: others I can see too. Default: only me.' },
    }),
  },
  get_project: {
    title: 'Get a project',
    inputSchema: object({ project: { type: 'string', description: 'Project name, id or contract number.' } }, [
      'project',
    ]),
  },
  get_client: {
    title: 'Get a client',
    inputSchema: object({ client: { type: 'string', description: 'Client name or id.' } }, ['client']),
  },
}

function agentLookups(): McpTool[] {
  return Object.entries(AGENT_SCHEMAS).map(([name, schema]) => ({
    name,
    title: schema.title,
    description: '',
    inputSchema: schema.inputSchema,
    readOnly: true,
    module: name === 'get_client' ? 'clients' : name === 'get_project' ? 'projects' : 'items',
    async run(args, ctx) {
      const state = await ctx.state()
      const tool = agentTools({
        state,
        user: ctx.session.user,
        today: ctx.today,
        allowed: module => moduleAllowed(ctx.session.user, module as any),
      }).find((entry: AgentTool) => entry.name === name)
      if (!tool) throw new ToolError('You don’t have access to this.')
      return tool.run(args)
    },
  }))
}

/** Each lookup's description is the one Jarvis's agent uses, so both describe them the same way. */
export function describeAgentLookups(tools: McpTool[]) {
  const about = new Map(
    agentTools({ state: {}, user: { id: '', name: '' }, today: '2000-01-01', allowed: () => true }).map(tool => [
      tool.name,
      tool.about,
    ]),
  )
  for (const tool of tools) if (!tool.description) tool.description = about.get(tool.name) || tool.title
  return tools
}

// ---------- Tasks & time: changes ----------

const taskChanges: McpTool[] = [
  {
    name: 'create_task',
    title: 'Create a task or subtask',
    description:
      'Creates a task for an active client (and optionally one of its projects), or a subtask under an open task (it takes the task’s client and project). Assigned to me unless an assignee is given. Titles must be unique within the client and project (or within the parent task).',
    inputSchema: object(
      {
        title: { type: 'string', maxLength: 200 },
        description: { type: 'string', maxLength: 5000 },
        client: { type: 'string', description: 'Client name or id (not for subtasks).' },
        project: { type: 'string', description: 'Project name, id or contract number (not for subtasks).' },
        parentTaskId: { type: 'string', description: 'Makes a subtask under this open task.' },
        assignee: { type: 'string', description: 'Team member name, username or id. Default: me.' },
        priority: { type: 'string', enum: ['Low', 'Medium', 'High', 'Urgent'] },
        dueDate: DATE,
        followUpDate: DATE,
      },
      ['title'],
    ),
    readOnly: false,
    module: 'items',
    async run(args, ctx) {
      const state = await ctx.state()
      const body: Record<string, unknown> = {
        title: args.title,
        description: args.description || '',
        priority: args.priority,
        dueDate: args.dueDate,
        followUpDate: args.followUpDate,
      }
      if (args.parentTaskId) body.parentTaskId = str(args.parentTaskId, 100)
      else {
        const project = args.project
          ? pick(list(state.projects), args.project, 'project', item => String(item.contractNumber || ''))
          : undefined
        const client = args.client
          ? pick(list(state.clients), args.client, 'client')
          : list(state.clients).find(item => item.id === project?.clientId)
        if (!client) throw new ToolError('Say which client (or a project of it).')
        body.clientId = client.id
        if (project) body.projectId = project.id
      }
      if (args.assignee)
        body.assignedToUserId = pick(
          list(state.accounts).filter(account => account.status !== 'Disabled'),
          args.assignee,
          'team member',
          account => String(account.username || ''),
        ).id
      const { item } = await call(ctx, 'POST', '/api/tasks', body)
      return { created: { id: item.id, title: item.title, kind: item.parentTaskId ? 'subtask' : 'task' } }
    },
  },
  {
    name: 'update_tasks',
    title: 'Update tasks',
    description:
      'Changes up to 10 tasks I may change (as an Administrator, or the assignee): due date, follow-up date, priority, an open status, or who it is waiting on. An empty date clears it. Closing, reopening, reassigning and deleting are done in the app.',
    inputSchema: object(
      {
        updates: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: object(
            {
              taskId: { type: 'string' },
              dueDate: { type: 'string', description: 'YYYY-MM-DD, or "" to clear.' },
              followUpDate: { type: 'string', description: 'YYYY-MM-DD, or "" to clear.' },
              priority: { type: 'string', enum: ['Low', 'Medium', 'High', 'Urgent'] },
              status: { type: 'string', description: 'An open status of this workspace, such as "In Progress".' },
              waitingOn: { type: 'string', description: 'An open "waiting on" option of this workspace.' },
            },
            ['taskId'],
          ),
        },
      },
      ['updates'],
    ),
    readOnly: false,
    module: 'items',
    async run(args, ctx) {
      const result = await call(ctx, 'POST', '/api/tasks/updates', { tasks: list(args.updates) })
      return {
        message: result.message,
        updated: list(result.updated).map(item => ({
          id: item.id,
          title: item.title,
          status: item.status,
          priority: item.priority,
          dueDate: item.dueDate || undefined,
          followUpDate: item.followUpDate || undefined,
          waitingOn: item.waitingOn,
        })),
        skipped: result.skipped,
      }
    },
  },
  {
    name: 'add_task_comment',
    title: 'Comment on a task',
    description: 'Adds a comment to a task or subtask, as me. Up to 2,000 characters.',
    inputSchema: object({ taskId: { type: 'string' }, text: { type: 'string', maxLength: 2000 } }, ['taskId', 'text']),
    readOnly: false,
    module: 'items',
    async run(args, ctx) {
      const result = await call(ctx, 'POST', `/api/tasks/${encodeURIComponent(str(args.taskId, 100))}/comments`, {
        text: args.text,
      })
      return { commented: { taskId: result.item?.id, title: result.item?.title } }
    },
  },
  {
    name: 'log_time',
    title: 'Log time',
    description: `Logs my time on a task, in 15-minute steps. Without Seeds: give a category (${EFFORT_CATEGORIES.join(', ')}). With Seeds on, time goes on the task (not a subtask; name the subtask with subtaskId instead), and Seeds may require a Seeds task or remarks; the error says what is missing. It is not sent to Seeds here.`,
    inputSchema: object(
      {
        taskId: { type: 'string' },
        date: DATE,
        hours: { type: 'number', minimum: 0.25, maximum: 24, multipleOf: 0.25 },
        category: { type: 'string', enum: [...EFFORT_CATEGORIES] },
        note: { type: 'string', description: 'Notes, or the Seeds remarks.' },
        subtaskId: { type: 'string', description: 'With Seeds: the subtask the time was for.' },
        seedsTaskId: { type: 'string', description: 'With Seeds: the Seeds task, when the project needs one.' },
      },
      ['taskId', 'date', 'hours'],
    ),
    readOnly: false,
    module: 'items',
    async run(args, ctx) {
      const { taskId, ...entry } = args
      const result = await call(ctx, 'POST', `/api/tasks/${encodeURIComponent(str(taskId, 100))}/time-entries`, entry)
      return {
        logged: {
          taskId: result.item?.id,
          title: result.item?.title,
          date: result.entry?.date,
          hours: result.entry?.hours,
        },
      }
    },
  },
]

// ---------- Trackers ----------

const shownCell = (value: unknown) => (Array.isArray(value) ? value.join(', ') : value)
const hasValue = (value: unknown) => value !== undefined && value !== null && value !== ''

async function trackerWithColumns(ctx: ToolContext, given: unknown) {
  const { trackers } = await call(ctx, 'GET', '/api/trackers')
  const chosen = pick(list(trackers), given, 'tracker')
  const { tracker } = await call(ctx, 'GET', `/api/trackers/${encodeURIComponent(chosen.id)}`)
  return tracker
}

const trackerTools: McpTool[] = [
  {
    name: 'list_trackers',
    title: 'List trackers',
    description: 'The trackers I can open: name, id, kind, row count, and whether I can edit them.',
    inputSchema: object({ text: { type: 'string', description: 'Only trackers whose name has these words.' } }),
    readOnly: true,
    module: 'trackers',
    async run(args, ctx) {
      const { trackers } = await call(ctx, 'GET', '/api/trackers')
      const text = str(args.text)
      return {
        trackers: list(trackers)
          .filter(tracker => !text || matchesAll(String(tracker.name || ''), text))
          .slice(0, 200)
          .map(tracker => ({
            id: tracker.id,
            name: tracker.name,
            kind: tracker.kind || 'standard',
            rows: tracker.rowCount,
            archived: Boolean(tracker.archived) || undefined,
            canEdit: Boolean(tracker.canEdit) && !tracker.archived,
          })),
      }
    },
  },
  {
    name: 'read_tracker',
    title: 'Read tracker rows',
    description:
      'A tracker’s columns and rows (cells by column name), with each row’s id and version for update_tracker_row. Pages of up to 100 rows; Secret columns are not shown.',
    inputSchema: object(
      {
        tracker: { type: 'string', description: 'Tracker name or id.' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: ROWS_MAX },
        text: { type: 'string', description: 'Only rows with these words in some cell.' },
      },
      ['tracker'],
    ),
    readOnly: true,
    module: 'trackers',
    async run(args, ctx) {
      const tracker = await trackerWithColumns(ctx, args.tracker)
      const offset = Math.max(0, Number(args.offset) || 0)
      const limit = Math.min(ROWS_MAX, Math.max(1, Number(args.limit) || 50))
      const text = str(args.text)
      const columns = list(tracker.columns).filter(column => column.type !== 'secret')
      const page = await call(
        ctx,
        'GET',
        `/api/trackers/${encodeURIComponent(tracker.id)}/rows?offset=${text ? 0 : offset}&limit=${text ? 1000 : limit}`,
      )
      const rows = list(page.rows)
        .map(row => ({
          id: row.id,
          version: row.version,
          taskId: row.taskId || undefined,
          cells: Object.fromEntries(
            columns
              .filter(column => hasValue(row.cells?.[column.id]))
              .map(column => [column.name, shownCell(row.cells[column.id])]),
          ),
        }))
        .filter(row => !text || matchesAll(JSON.stringify(row.cells), text))
      return {
        tracker: { id: tracker.id, name: tracker.name, canEdit: Boolean(tracker.canEdit) && !tracker.archived },
        columns: columns.map(column => ({
          name: column.name,
          type: column.type,
          options: column.options?.length ? column.options.map((option: any) => option.label ?? option) : undefined,
          readOnly: column.type === 'formula' || undefined,
        })),
        total: text ? rows.length : page.total,
        offset: text ? 0 : offset,
        rows: text ? rows.slice(0, limit) : rows,
      }
    },
  },
  {
    name: 'update_tracker_row',
    title: 'Update a tracker row',
    description:
      'Changes cells of one tracker row, by column name. Give the row’s version from read_tracker: if the row changed since, nothing is saved and you should read it again. Formula and Secret columns cannot be set.',
    inputSchema: object(
      {
        tracker: { type: 'string', description: 'Tracker name or id.' },
        rowId: { type: 'string' },
        version: { type: 'integer' },
        cells: {
          type: 'object',
          description: 'Column name → new value (text, number, true/false, a list for multi-select, or null to clear).',
          additionalProperties: true,
        },
      },
      ['tracker', 'rowId', 'version', 'cells'],
    ),
    readOnly: false,
    module: 'trackers',
    async run(args, ctx) {
      const tracker = await trackerWithColumns(ctx, args.tracker)
      const cells = cellsByColumnId(tracker, args.cells)
      const result = await call(
        ctx,
        'PATCH',
        `/api/trackers/${encodeURIComponent(tracker.id)}/rows/${encodeURIComponent(str(args.rowId, 100))}`,
        { version: Number(args.version), cells },
      )
      return { updated: { rowId: result.row?.id, version: result.row?.version } }
    },
  },
  {
    name: 'add_tracker_rows',
    title: 'Add tracker rows',
    description: 'Adds up to 50 rows to a tracker, cells by column name.',
    inputSchema: object(
      {
        tracker: { type: 'string', description: 'Tracker name or id.' },
        rows: {
          type: 'array',
          minItems: 1,
          maxItems: 50,
          items: { type: 'object', description: 'Column name → value.', additionalProperties: true },
        },
      },
      ['tracker', 'rows'],
    ),
    readOnly: false,
    module: 'trackers',
    async run(args, ctx) {
      const tracker = await trackerWithColumns(ctx, args.tracker)
      const rows = list(args.rows).map(row => ({ cells: cellsByColumnId(tracker, row) }))
      const result = await call(ctx, 'POST', `/api/trackers/${encodeURIComponent(tracker.id)}/rows`, { rows })
      return { added: list(result.rows).length, warning: result.warning || undefined }
    },
  },
]

function cellsByColumnId(tracker: any, given: unknown) {
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw new ToolError('Give the cells by column name.')
  const columns = list(tracker.columns)
  const cells: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(given as Record<string, unknown>)) {
    const column =
      columns.find(entry => entry.id === name) ||
      columns.find(entry => String(entry.name).toLowerCase() === name.trim().toLowerCase())
    if (!column) throw new ToolError(`“${tracker.name}” has no column “${name}”.`)
    if (column.type === 'secret' || column.type === 'formula')
      throw new ToolError(
        `“${column.name}” is a ${column.type === 'secret' ? 'Secret' : 'Formula'} column and can’t be set here.`,
      )
    cells[column.id] = value
  }
  if (!Object.keys(cells).length) throw new ToolError('Give at least one cell.')
  return cells
}

// ---------- RTM & QA ----------

async function rtmOf(ctx: ToolContext, given: unknown) {
  const state = await ctx.state()
  return pick(list(state.rtms), given, 'RTM')
}

const CREATE_CASES_MAX = 20

/** Requirement ids from codes (REQ-001) or ids of this RTM's requirements. */
function requirementIdsOf(matrix: any, given: unknown): string[] {
  const requirements = list(matrix.requirements)
  return list(given).map(value => {
    const wanted = str(value, 100)
    const found =
      requirements.find(requirement => String(requirement.id) === wanted) ||
      requirements.find(requirement => String(requirement.code || '').toLowerCase() === wanted.toLowerCase())
    if (!found) throw new ToolError(`No requirement ${wanted} in “${matrix.name}”. Use a code or id from get_rtm.`)
    return String(found.id)
  })
}

const rtmTools: McpTool[] = [
  {
    name: 'list_rtms',
    title: 'List RTMs',
    description:
      'The requirements traceability matrices (RTMs) I can see, with their client, project, status and size.',
    inputSchema: object({}),
    readOnly: true,
    module: 'requirements',
    async run(_args, ctx) {
      const state = await ctx.state()
      const named = (key: string, id: string) => list(state[key]).find(entry => entry.id === id)?.name
      return {
        rtms: list(state.rtms).map(matrix => ({
          id: matrix.id,
          name: matrix.name,
          status: matrix.status,
          client: named('clients', matrix.clientId),
          project: named('projects', matrix.projectId),
          version: matrix.version || undefined,
          requirements: list(matrix.requirements).length,
        })),
      }
    },
  },
  {
    name: 'get_rtm',
    title: 'Get an RTM',
    description: 'An RTM’s requirements: code, title, priority, and the status of each stage.',
    inputSchema: object({ rtm: { type: 'string', description: 'RTM name or id.' } }, ['rtm']),
    readOnly: true,
    module: 'requirements',
    async run(args, ctx) {
      const matrix = await rtmOf(ctx, args.rtm)
      return {
        id: matrix.id,
        name: matrix.name,
        status: matrix.status,
        requirements: list(matrix.requirements).map(requirement => ({
          id: requirement.id,
          code: requirement.code,
          title: requirement.title,
          priority: requirement.priority,
          stages: Object.fromEntries(
            Object.entries(requirement.phases || {}).map(([stage, phase]: [string, any]) => [stage, phase?.status]),
          ),
        })),
      }
    },
  },
  {
    name: 'list_test_cases',
    title: 'List test cases',
    description: 'An RTM’s test cases: code, title, type, priority, status, requirements, and the number of steps.',
    inputSchema: object({ rtm: { type: 'string', description: 'RTM name or id.' } }, ['rtm']),
    readOnly: true,
    module: 'requirements',
    async run(args, ctx) {
      const matrix = await rtmOf(ctx, args.rtm)
      const { testCases } = await call(
        ctx,
        'GET',
        `/api/requirements/test-cases?matrixId=${encodeURIComponent(matrix.id)}`,
      )
      return {
        testCases: list(testCases).map(testCase => ({
          id: testCase.id,
          code: testCase.code,
          title: testCase.title,
          type: testCase.type,
          priority: testCase.priority,
          status: testCase.status,
          requirementIds: testCase.requirementIds,
          steps: list(testCase.steps).length,
          sourceLinks: list(testCase.sourceLinks).length ? testCase.sourceLinks : undefined,
        })),
      }
    },
  },
  {
    name: 'create_test_cases',
    title: 'Draft test cases',
    description: `Adds test cases to an RTM, always as Draft so a person reviews them in the app and marks them Ready. Use it after reading the requirement, ticket or code change the cases come from (for example a GitLab merge request), and put that link in sourceLinks. Up to ${CREATE_CASES_MAX} cases per call; each gets the next TC-number. Check list_test_cases first so you do not repeat a case that exists.`,
    inputSchema: object(
      {
        rtm: { type: 'string', description: 'RTM name or id.' },
        testCases: {
          type: 'array',
          minItems: 1,
          maxItems: CREATE_CASES_MAX,
          items: object(
            {
              title: { type: 'string', maxLength: TEST_CASE_LIMITS.title },
              requirements: {
                type: 'array',
                items: { type: 'string' },
                description: 'Requirement codes (REQ-001) or ids from get_rtm that this case checks.',
              },
              type: { type: 'string', enum: [...TEST_CASE_TYPES] },
              priority: { type: 'string', enum: [...TEST_CASE_PRIORITIES] },
              preconditions: { type: 'string' },
              testData: { type: 'string' },
              steps: {
                type: 'array',
                maxItems: TEST_CASE_LIMITS.steps,
                items: object({ action: { type: 'string' }, expected: { type: 'string' } }, ['action', 'expected']),
              },
              sourceLinks: {
                type: 'array',
                maxItems: TEST_CASE_LIMITS.links,
                items: { type: 'string' },
                description: 'https links to the merge request, issue or commit the case comes from.',
              },
            },
            ['title', 'steps'],
          ),
        },
      },
      ['rtm', 'testCases'],
    ),
    readOnly: false,
    module: 'requirements',
    async run(args, ctx) {
      const matrix = await rtmOf(ctx, args.rtm)
      const cases = list(args.testCases)
      if (!cases.length) throw new ToolError('Give at least one test case.')
      if (cases.length > CREATE_CASES_MAX)
        throw new ToolError(`At most ${CREATE_CASES_MAX} test cases per call; send the rest in another call.`)
      const created: { id: string; code: string; title: string }[] = []
      const failed: { title: string; error: string }[] = []
      // One at a time, so each gets the next TC-number and one bad case does not stop the others.
      for (const input of cases) {
        const title = str(input?.title, TEST_CASE_LIMITS.title)
        try {
          const { testCase } = await call(ctx, 'POST', '/api/requirements/test-cases', {
            matrixId: matrix.id,
            testCase: {
              code: '',
              title,
              requirementIds: requirementIdsOf(matrix, input?.requirements),
              type: input?.type,
              priority: input?.priority,
              status: 'Draft',
              preconditions: typeof input?.preconditions === 'string' ? input.preconditions : '',
              testData: typeof input?.testData === 'string' ? input.testData : '',
              steps: list(input?.steps).map(step => ({
                action: typeof step?.action === 'string' ? step.action : '',
                expected: typeof step?.expected === 'string' ? step.expected : '',
              })),
              ownerId: '',
              sourceLinks: list(input?.sourceLinks),
            },
          })
          created.push({ id: testCase.id, code: testCase.code, title: testCase.title })
        } catch (error) {
          failed.push({ title: title || '(no title)', error: (error as Error).message })
        }
      }
      if (!created.length && failed.length) throw new ToolError(`No test case was added. ${failed[0].error}`)
      return {
        rtm: matrix.name,
        created,
        ...(failed.length ? { failed } : {}),
        note: 'Added as Draft. Review them in the app (Requirements & Traceability › Test cases) and mark them Ready.',
      }
    },
  },
  {
    name: 'list_test_runs',
    title: 'List test runs',
    description: 'An RTM’s releases and test runs, newest first, with each run’s progress.',
    inputSchema: object({ rtm: { type: 'string', description: 'RTM name or id.' } }, ['rtm']),
    readOnly: true,
    module: 'requirements',
    async run(args, ctx) {
      const matrix = await rtmOf(ctx, args.rtm)
      const result = await call(ctx, 'GET', `/api/requirements/test-runs?matrixId=${encodeURIComponent(matrix.id)}`)
      return {
        releases: list(result.releases).map(release => ({ id: release.id, name: release.name })),
        runs: list(result.runs).map(run => ({
          id: run.id,
          name: run.name,
          releaseId: run.releaseId || undefined,
          build: run.build || undefined,
          environment: run.environment || undefined,
          status: run.status,
          cases: list(run.caseIds).length,
          progress: run.progress,
        })),
      }
    },
  },
  {
    name: 'get_test_run',
    title: 'Get a test run',
    description:
      'One test run with each case’s result and step marks, and each result’s revision for record_test_result.',
    inputSchema: object({ runId: { type: 'string' } }, ['runId']),
    readOnly: true,
    module: 'requirements',
    async run(args, ctx) {
      const { run, results } = await call(
        ctx,
        'GET',
        `/api/requirements/test-runs/${encodeURIComponent(str(args.runId, 100))}`,
      )
      return {
        run: { id: run.id, name: run.name, status: run.status, build: run.build, caseIds: run.caseIds },
        results: list(results).map(result => ({
          caseId: result.caseId,
          status: result.status,
          revision: result.revision,
          steps: list(result.steps).map((step: any) => step?.mark || ''),
          note: result.note || undefined,
        })),
      }
    },
  },
  {
    name: 'record_test_result',
    title: 'Record a test result',
    description: `Records a test case’s result in an open run: a mark for every step (${STEP_MARKS.join(', ')}), or one mark for all steps, with what actually happened. A failing retest reopens its defects and a passing one closes them, as in the app.`,
    inputSchema: object(
      {
        runId: { type: 'string' },
        caseId: { type: 'string' },
        mark: { type: 'string', enum: [...STEP_MARKS], description: 'One mark for every step.' },
        steps: {
          type: 'array',
          description: 'Per step, in order (instead of mark).',
          items: object({ mark: { type: 'string', enum: [...STEP_MARKS, ''] }, actual: { type: 'string' } }),
        },
        actual: { type: 'string', description: 'What happened (with mark).' },
        note: { type: 'string' },
      },
      ['runId', 'caseId'],
    ),
    readOnly: false,
    module: 'requirements',
    async run(args, ctx) {
      const runId = encodeURIComponent(str(args.runId, 100))
      const caseId = str(args.caseId, 100)
      const { run, results } = await call(ctx, 'GET', `/api/requirements/test-runs/${runId}`)
      if (!list(run.caseIds).includes(caseId)) throw new ToolError('That test case is not in this run.')
      const current = list(results).find(result => result.caseId === caseId)
      let steps = list(args.steps).map(step => ({ mark: str(step?.mark, 20), actual: str(step?.actual, 5000) }))
      if (!steps.length) {
        if (!args.mark) throw new ToolError('Give a mark for every step, or one mark for all.')
        // As many marks as the case has steps: as it was run before, or as it is now.
        let caseSteps = list(current?.snapshot?.steps)
        if (!caseSteps.length) {
          const { testCases } = await call(
            ctx,
            'GET',
            `/api/requirements/test-cases?matrixId=${encodeURIComponent(run.matrixId)}`,
          )
          caseSteps = list(list(testCases).find(testCase => testCase.id === caseId)?.steps)
        }
        const count = Math.max(1, caseSteps.length)
        steps = Array.from({ length: count }, () => ({ mark: str(args.mark, 20), actual: str(args.actual, 5000) }))
      }
      const saved = await call(
        ctx,
        'PUT',
        `/api/requirements/test-runs/${runId}/results/${encodeURIComponent(caseId)}`,
        {
          steps,
          note: str(args.note, 5000) || current?.note || '',
          revision: Number(current?.revision) || 0,
        },
      )
      return {
        recorded: { caseId, status: saved.result?.status },
        defectsChanged: list(saved.defects).map(defect => ({ code: defect.code, status: defect.status })),
      }
    },
  },
  {
    name: 'list_defects',
    title: 'List defects',
    description: 'An RTM’s defects, most urgent first: code, title, severity, priority, status, assignee.',
    inputSchema: object(
      {
        rtm: { type: 'string', description: 'RTM name or id.' },
        status: { type: 'string', enum: [...DEFECT_STATUSES, 'open'], description: '"open": not Closed or Won’t fix.' },
      },
      ['rtm'],
    ),
    readOnly: true,
    module: 'requirements',
    async run(args, ctx) {
      const matrix = await rtmOf(ctx, args.rtm)
      const state = await ctx.state()
      const { defects } = await call(ctx, 'GET', `/api/requirements/defects?matrixId=${encodeURIComponent(matrix.id)}`)
      const wanted = str(args.status, 30)
      return {
        defects: list(defects)
          .filter(defect =>
            !wanted
              ? true
              : wanted === 'open'
                ? !['Closed', "Won't fix"].includes(defect.status)
                : defect.status === wanted,
          )
          .map(defect => ({
            id: defect.id,
            code: defect.code,
            title: defect.title,
            severity: defect.severity,
            priority: defect.priority,
            status: defect.status,
            assignee: list(state.accounts).find(account => account.id === defect.assigneeId)?.name,
            revision: defect.revision,
          })),
      }
    },
  },
  {
    name: 'create_defect',
    title: 'Raise a defect',
    description: `Raises a defect in an RTM. Severity: ${DEFECT_SEVERITIES.join(', ')}.`,
    inputSchema: object(
      {
        rtm: { type: 'string', description: 'RTM name or id.' },
        title: { type: 'string', maxLength: 300 },
        severity: { type: 'string', enum: [...DEFECT_SEVERITIES] },
        priority: { type: 'string', enum: [...TEST_CASE_PRIORITIES] },
        stepsToReproduce: { type: 'string' },
        expected: { type: 'string' },
        actual: { type: 'string' },
        build: { type: 'string' },
        assignee: { type: 'string', description: 'Team member name, username or id.' },
        requirementIds: { type: 'array', items: { type: 'string' } },
      },
      ['rtm', 'title', 'severity'],
    ),
    readOnly: false,
    module: 'requirements',
    async run(args, ctx) {
      const matrix = await rtmOf(ctx, args.rtm)
      const state = await ctx.state()
      const assigneeId = args.assignee
        ? pick(list(state.accounts), args.assignee, 'team member', account => String(account.username || '')).id
        : ''
      const { defect } = await call(ctx, 'POST', '/api/requirements/defects', {
        matrixId: matrix.id,
        raisedFrom: '',
        defect: {
          title: args.title,
          severity: args.severity,
          priority: args.priority || 'Medium',
          status: 'Open',
          stepsToReproduce: args.stepsToReproduce || '',
          expected: args.expected || '',
          actual: args.actual || '',
          environment: '',
          build: args.build || '',
          assigneeId,
          requirementIds: list(args.requirementIds).map(String),
          links: [],
        },
      })
      return { created: { id: defect.id, code: defect.code, title: defect.title } }
    },
  },
  {
    name: 'update_defect',
    title: 'Update a defect',
    description: `Changes a defect’s status (${DEFECT_STATUSES.join(', ')}), severity, priority or assignee. Other fields stay as they are.`,
    inputSchema: object(
      {
        rtm: { type: 'string', description: 'RTM name or id.' },
        defect: { type: 'string', description: 'Defect code (DEF-001) or id.' },
        status: { type: 'string', enum: [...DEFECT_STATUSES] },
        severity: { type: 'string', enum: [...DEFECT_SEVERITIES] },
        priority: { type: 'string', enum: [...TEST_CASE_PRIORITIES] },
        assignee: { type: 'string', description: 'Team member name, username or id.' },
      },
      ['rtm', 'defect'],
    ),
    readOnly: false,
    module: 'requirements',
    async run(args, ctx) {
      const matrix = await rtmOf(ctx, args.rtm)
      const state = await ctx.state()
      const { defects } = await call(ctx, 'GET', `/api/requirements/defects?matrixId=${encodeURIComponent(matrix.id)}`)
      const wanted = str(args.defect, 100)
      const defect = list(defects).find(
        entry => entry.id === wanted || String(entry.code).toLowerCase() === wanted.toLowerCase(),
      )
      if (!defect) throw new ToolError(`No defect ${wanted} in “${matrix.name}”.`)
      const fields = {
        title: defect.title,
        severity: args.severity || defect.severity,
        priority: args.priority || defect.priority,
        status: args.status || defect.status,
        stepsToReproduce: defect.stepsToReproduce,
        expected: defect.expected,
        actual: defect.actual,
        environment: defect.environment,
        build: defect.build,
        assigneeId: args.assignee
          ? pick(list(state.accounts), args.assignee, 'team member', account => String(account.username || '')).id
          : defect.assigneeId,
        requirementIds: defect.requirementIds,
        links: defect.links,
      }
      const saved = await call(ctx, 'PUT', `/api/requirements/defects/${encodeURIComponent(defect.id)}`, {
        defect: fields,
        revision: defect.revision,
      })
      return { updated: { code: saved.defect?.code, status: saved.defect?.status } }
    },
  },
  {
    name: 'release_readiness',
    title: 'Release readiness',
    description:
      'A release’s go / no-go picture: its runs, results per requirement, exit criteria and sign-offs. Get release ids from list_test_runs.',
    inputSchema: object({ releaseId: { type: 'string' } }, ['releaseId']),
    readOnly: true,
    module: 'requirements',
    async run(args, ctx) {
      return call(ctx, 'GET', `/api/requirements/releases/${encodeURIComponent(str(args.releaseId, 100))}`)
    },
  },
  {
    name: 'qa_dashboard',
    title: 'QA dashboard',
    description: 'Testing across the RTMs I can see: coverage, pass rates and open defects, as on the QA dashboard.',
    inputSchema: object({}),
    readOnly: true,
    module: 'requirements',
    async run(_args, ctx) {
      return call(ctx, 'GET', '/api/requirements/qa-dashboard')
    },
  },
]

// ---------- Reports ----------

const reportTools: McpTool[] = [
  {
    name: 'list_reports',
    title: 'List reports',
    description: 'The custom reports I can open: name, id, description and their widgets.',
    inputSchema: object({}),
    readOnly: true,
    module: 'reports',
    async run(_args, ctx) {
      const { items } = await call(ctx, 'GET', '/api/reports/custom')
      return {
        reports: list(items)
          .filter(item => item.kind !== 'folder' && !item.hidden)
          .map(item => ({
            id: item.id,
            name: item.name,
            kind: item.kind,
            description: item.description || undefined,
            widgets: list(item.definition?.widgets)
              .filter(widget => !['heading', 'note'].includes(widget.kind))
              .map(widget => widget.title || widget.kind),
          })),
      }
    },
  },
  {
    name: 'run_report',
    title: 'Run a report',
    description:
      'Works out a custom report’s numbers now, as the report page shows them: each widget as a small table. Saved SQL queries are not run here.',
    inputSchema: object({ report: { type: 'string', description: 'Report name or id.' } }, ['report']),
    readOnly: true,
    module: 'reports',
    async run(args, ctx) {
      const { items } = await call(ctx, 'GET', '/api/reports/custom')
      const report = pick(
        list(items).filter(item => item.kind !== 'folder'),
        args.report,
        'report',
      )
      const state = await ctx.state()
      const widgets = list(report.definition?.widgets)
      // Trackers the report's widgets read, loaded as the report page loads them.
      const trackers: ReportData['trackers'] = {}
      for (const trackerId of new Set(
        widgets.filter(w => w.source === 'tracker' && w.trackerId).map(w => w.trackerId),
      )) {
        const one = await ctx.session.api('GET', `/api/trackers/${encodeURIComponent(trackerId)}`)
        if (!one.ok) continue
        const rows: any[] = []
        for (let offset = 0; offset < 5000; offset += 500) {
          const page = await ctx.session.api(
            'GET',
            `/api/trackers/${encodeURIComponent(trackerId)}/rows?offset=${offset}&limit=500`,
          )
          if (!page.ok) break
          rows.push(...list(page.body.rows))
          if (rows.length >= Number(page.body.total) || !list(page.body.rows).length) break
        }
        trackers[trackerId] = { tracker: one.body.tracker, rows }
      }
      const data: ReportData = {
        clients: list(state.clients),
        projects: list(state.projects),
        items: list(state.items),
        planner: list(state.planner),
        workEvents: list(state.workEvents),
        accounts: list(state.accounts),
        taskSettings: state.taskSettings,
        today: ctx.today,
        currentUser:
          list(state.accounts).find(account => account.id === ctx.session.user.id) || (ctx.session.user as any),
        trackers,
        dateOf: iso => dateKeyInTimeZone(new Date(iso), followUpTimeZone),
      }
      const filters = report.definition?.filters || { range: 'all' }
      return {
        report: report.name,
        filters,
        widgets: widgets
          .filter(widget => !['heading', 'note', 'query'].includes(widget.kind))
          .map(widget => {
            if (widget.source === 'tracker' && !trackers[widget.trackerId])
              return { title: widget.title, problem: 'Its tracker could not be opened.' }
            const tracker = widget.trackerId ? trackers[widget.trackerId]?.tracker : undefined
            const fields = sourceFields(widget.source, tracker)
            const computed = computeWidget(
              widget,
              sourceRecords(widget.source, data, widget.trackerId),
              fields,
              filters,
              ctx.today,
            )
            const table = widgetCsv(widget, computed, fields)
            return { title: widget.title || widget.kind, kind: widget.kind, table: table.slice(0, 51) }
          }),
      }
    },
  },
]

/** Every tool, in the order clients list them. */
export function allTools(): McpTool[] {
  return describeAgentLookups([...agentLookups(), ...taskChanges, ...trackerTools, ...rtmTools, ...reportTools])
}

/** The tools this person can use: those of their modules (an Administrator has every module of the account). */
export function toolsFor(user: McpSession['user']) {
  return allTools().filter(tool => moduleAllowed(user, tool.module as any) && (tool.readOnly || user.role !== 'Viewer'))
}

/** The person's workspace, scoped to them, as Jarvis reads it. */
export async function scopedWorkspace(user: McpSession['user']) {
  const stored = (await ensureTenantFollowUpsCurrent(String(tenantIdForUser(user)))).data || emptyTenantData()
  return scopedState(stored, scopeFor(stored, user.id))
}

export const todayKey = () => dateKeyInTimeZone(new Date(), followUpTimeZone)
