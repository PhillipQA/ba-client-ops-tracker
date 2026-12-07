import { http } from './http'

const FALLBACK = 'Could not start the Google permission step.'

/**
 * The Google page that asks this person for an extra permission (sending email, Sheets, Drive…).
 * `query` picks the permission, e.g. 'send=1' or 'sheets=write'. Throws when the server gives no page to go to.
 */
export async function googlePermissionUrl(query: string): Promise<string> {
  const result = await http.get<{ url?: string }>(`/api/communications/gmail/connect?${query}`, {
    bare: true,
    fallback: FALLBACK,
  })
  if (!result.url) throw new Error(FALLBACK)
  return String(result.url)
}
