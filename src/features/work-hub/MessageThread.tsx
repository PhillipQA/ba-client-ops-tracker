// Work Hub › an opened message: the whole email thread (newest first, with older pages on request) or the one message.
import AttachmentList from './AttachmentList'
import EmailBody from './EmailBody'
import type { DriveOptions, Message } from './workHubTypes'

export default function MessageThread({
  message,
  thread,
  total,
  loading,
  error,
  drive,
  onRetry,
  onLoadOlder,
}: {
  message: Message
  thread: Message[]
  total: number
  loading: boolean
  error: string
  drive: DriveOptions
  onRetry: () => void
  onLoadOlder: () => void
}) {
  return (
    <div className="communication-body">
      {loading && !thread.length ? (
        <p role="status">Loading thread…</p>
      ) : error && !thread.length ? (
        <p role="alert">
          {error}{' '}
          <button className="secondary" onClick={() => onRetry()}>
            Retry thread
          </button>
        </p>
      ) : thread.length > 1 ? (
        <>
          <p className="communication-thread-order">
            {thread.length < total ? `${total} messages` : `${thread.length} messages`} · newest first
          </p>
          {thread.map((entry, index) => (
            <article
              key={entry.id}
              className={`communication-thread-message${index === 0 ? ' communication-thread-latest' : ''}`}
            >
              <strong>
                {index === 0 ? 'Latest · ' : ''}
                {entry.sender} · {new Date(entry.received_at).toLocaleString()}
                {entry.source_labels?.includes('SENT') ? ' · Sent from the tracker' : ''}
              </strong>
              <EmailBody body={entry.body} />
              <AttachmentList message={entry} drive={drive} />
            </article>
          ))}
        </>
      ) : (
        <>
          <EmailBody body={message.body} />
          <AttachmentList message={message} drive={drive} />
        </>
      )}
      {error && thread.length > 0 && (
        <p role="alert">
          {error}{' '}
          <button className="secondary" onClick={() => onRetry()}>
            Retry thread
          </button>
        </p>
      )}
      {!error && thread.length > 0 && thread.length < total && (
        <button className="secondary" disabled={loading} onClick={() => onLoadOlder()}>
          {loading ? 'Loading…' : `Load older messages (${thread.length} of ${total})`}
        </button>
      )}
    </div>
  )
}
