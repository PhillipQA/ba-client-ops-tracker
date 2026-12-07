import { requestJson, type HttpMethod } from '../../shared/http'

/** A JSON request to the settings API (kept apart from the Settings page so callers don't download the page). */
export function settingsRequest(url: string, method = 'GET', data?: unknown) {
  return requestJson(url, { method: method as HttpMethod, body: data, fallback: 'Settings request failed.' })
}
