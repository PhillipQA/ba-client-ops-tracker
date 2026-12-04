// Checks drafted by Jarvis for one ticket of a QA ticket queue (Test view › Draft with Jarvis). Jarvis is the account's
// BA Assistant; it gets the ticket's ID, title, type, description, build and environment, and the tester's note. Nothing
// is saved here: the tester reviews the checks in the browser. See src/features/trackers/qaChecklistAi.ts.
import type { Express } from 'express'
import {
  CHECKLIST_INSTRUCTIONS,
  checklistInput,
  cleanChecklistNote,
  cleanDraftedChecklist,
} from '../../src/features/trackers/qaChecklistAi'
import { cellText, qaColumns } from '../../src/features/trackers/qaTickets'
import { TrackerError } from '../../src/features/trackers/trackerModel'
import type { TrackerCore } from './tracker-core'

/**
 * Asks Jarvis: the account's BA Assistant with these instructions and input. null when the account has no BA
 * Assistant; throws when it doesn't answer.
 */
export type JarvisAsk = (tenantId: string, instructions: string, input: string) => Promise<string | null>

const PER_MINUTE = 6
const NO_JARVIS =
  'Jarvis isn’t available for this account. Internal Admin sets up the BA Assistant and turns it on for each account.'

function parseJson(answer: string) {
  const cleaned = answer
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
  try {
    return JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{'),
      end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start)
      try {
        return JSON.parse(cleaned.slice(start, end + 1))
      } catch {
        /* falls through */
      }
    throw new TrackerError('Jarvis sent back an answer that could not be read. Try again.', 502)
  }
}

export function trackerQaChecklistRoutes(app: Express, core: TrackerCore, ask?: JarvisAsk) {
  const { scope, route, who, idParam, trackerRow, oneRow, columnsOf, readOnly } = core
  const recent = new Map<string, number[]>()
  const allow = (key: string) => {
    const now = Date.now()
    const times = (recent.get(key) || []).filter(at => now - at < 60_000)
    if (times.length >= PER_MINUTE) return false
    recent.set(key, [...times, now])
    return true
  }

  app.post(
    '/api/trackers/:id/rows/:rowId/qa-checklist',
    ...scope,
    route(async (req, res) => {
      const user = who(req) as any,
        tenant = user.organizationId,
        id = idParam(req)
      // As for Jarvis elsewhere: the AI module, and a Viewer only when allowed to ask AI.
      if (!user.modules?.includes('ai') || (user.role === 'Viewer' && user.askAi !== true))
        throw new TrackerError('Your account cannot use Jarvis.', 403)
      if (readOnly(user)) throw new TrackerError('You can view this tracker but not test its tickets.', 403)
      const tracker = await trackerRow(tenant, id, user)
      const row = await oneRow(tenant, id, String(req.params.rowId))
      const note = cleanChecklistNote(req.body?.note)
      const qa = qaColumns(columnsOf(tracker))
      const cells = row.cells || {}
      const text = (key: keyof typeof qa) => cellText(qa[key], cells)
      const input = checklistInput(
        {
          ticket: text('ticket'),
          title: text('title'),
          type: text('type'),
          description: text('description'),
          build: String(req.body?.build ?? text('build')),
          environment: String(req.body?.environment ?? text('environment')),
        },
        note,
      )
      if (!ask) throw new TrackerError(NO_JARVIS, 503)
      if (!allow(`${tenant}:${user.id}`))
        throw new TrackerError('Too many checklist drafts in a minute. Wait a moment and try again.', 429)
      let answer: string | null
      try {
        answer = await ask(tenant, CHECKLIST_INSTRUCTIONS, input)
      } catch {
        // Never pass on the provider's own error: it can carry account details.
        throw new TrackerError('Jarvis did not answer. Try again in a moment, or pick a checklist.', 502)
      }
      if (answer === null) throw new TrackerError(NO_JARVIS, 503)
      res.json(cleanDraftedChecklist(parseJson(answer)))
    }),
  )
}
