import { requestJson, type HttpMethod } from '../../shared/http'

export type CalendarConnection = {
  enabled: boolean
  connected: boolean
  hasConnection: boolean
  email: string
  selectedCalendarIds: string[]
  reconnectRequired: boolean
}
export type CalendarChoice = { id: string; name: string; primary: boolean; timeZone: string }
export type CalendarEvent = {
  id: string
  calendarId: string
  title: string
  date: string
  endDate: string
  startTime: string
  endTime: string
  allDay: boolean
  notes: string
  location: string
  calendarLink?: string
}

export async function calendarRequest<T = any>(
  url: string,
  method = 'GET',
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  return requestJson<T>(url, {
    method: method as HttpMethod,
    body: data,
    signal,
    noStore: true,
    fallback: 'Calendar request failed. Please retry.',
  })
}
export function scheduleRange(mode: 'today' | 'week', today = new Date()) {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  if (mode === 'week') start.setDate(start.getDate() - start.getDay())
  const end = new Date(start)
  end.setDate(end.getDate() + (mode === 'week' ? 7 : 1))
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Manila',
  }
}
