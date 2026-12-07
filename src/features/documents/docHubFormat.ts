// DocHub: small display helpers shared by the DocHub views.
import { type DocHubDocument } from './dochub'

export const updated = () => window.dispatchEvent(new Event('dochub-updated'))
/** Removing only takes the document off the tracker, so say whether it is still in DocHub. */
export const confirmRemove = (doc: DocHubDocument) =>
  window.confirm(
    doc.status === 'MISSING'
      ? `Remove “${doc.title}” from the tracker? It was already deleted in DocHub.`
      : `Remove “${doc.title}” from the tracker?${doc.documentId ? ' Nothing is changed in DocHub; delete it there too if you no longer need it.' : ''}`,
  )
export const dateTime = (value?: string) => (value ? new Date(value).toLocaleString() : 'Pending')
