// Connecting an AI app (see server/mcp): its sign-in page sends people who are not signed in here with
// ?mcp_return=/oauth/authorize?…, and once they are signed in they go straight back to finish connecting.

const KEY = 'mcp:return'

/** Only the app's own authorize page, never another site. */
export const isMcpReturn = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('/oauth/authorize?') && !value.includes('//') && value.length < 4000

/** The page to go back to, from the address (kept for this tab, in case signing in reloads the page). */
export function pendingMcpReturn(): string {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('mcp_return')
    if (isMcpReturn(fromUrl)) {
      window.sessionStorage.setItem(KEY, fromUrl)
      return fromUrl
    }
    const kept = window.sessionStorage.getItem(KEY)
    return isMcpReturn(kept) ? kept : ''
  } catch {
    return ''
  }
}

/** Signed in to a workspace: back to the AI app's connection page, if one was waiting. True when leaving. */
export function returnToMcp(user: { accountType?: string } | null): boolean {
  if (!user || user.accountType === 'platform') return false
  const target = pendingMcpReturn()
  if (!target) return false
  try {
    window.sessionStorage.removeItem(KEY)
  } catch {
    // Storage blocked: the address alone is enough.
  }
  window.location.assign(target)
  return true
}

// Kept as the app starts, before its routing rewrites the address.
if (typeof window !== 'undefined') pendingMcpReturn()
