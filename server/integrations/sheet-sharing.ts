// Who can edit the tracker Sheets the app makes in the account Drive: besides the person who made one, everyone at the
// company's email domains (SHEET_EDITOR_DOMAINS, comma-separated; default iripple.com and iripple.net). Set it to an
// empty value to share with the maker only, as before.

export const DEFAULT_SHEET_EDITOR_DOMAINS = 'iripple.com,iripple.net'
const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/

/** The email domains whose people may edit new tracker Sheets: lower case, without "@", each once. */
export function sheetEditorDomains(value: string | undefined = process.env.SHEET_EDITOR_DOMAINS) {
  const raw = value === undefined ? DEFAULT_SHEET_EDITOR_DOMAINS : value
  const domains = raw
    .split(/[\s,;]+/)
    .map(domain => domain.trim().toLowerCase().replace(/^@/, ''))
    .filter(domain => DOMAIN.test(domain))
  return [...new Set(domains)]
}

/** The Drive permission that lets everyone at `domain` edit a file with its link, without listing it in their search. */
export const domainEditPermission = (domain: string) => ({
  role: 'writer',
  type: 'domain',
  domain,
  allowFileDiscovery: false,
})

/**
 * Lets everyone at each domain edit the Sheet, with its link (it is not listed in their Drive search). A domain Google
 * refuses (not a Google Workspace domain, or sharing outside the Drive's organisation is blocked) is skipped and
 * logged: the Sheet is still made, and its maker can share it by hand.
 */
export async function shareSheetWithDomains(
  drive: { shareWithDomain(id: string, domain: string): Promise<unknown> },
  id: string,
  domains: string[],
  warn: (message: string) => void = message => console.warn(message),
) {
  const shared: string[] = []
  const skipped: string[] = []
  for (const domain of domains) {
    try {
      await drive.shareWithDomain(id, domain)
      shared.push(domain)
    } catch (error) {
      skipped.push(domain)
      warn(`[tracker sheet] Could not let ${domain} edit the new Sheet: ${(error as Error)?.message || error}`)
    }
  }
  return { shared, skipped }
}
