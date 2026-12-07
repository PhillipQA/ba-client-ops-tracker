// Work Hub › message list pieces: the subject search box, one message in the list, and the page controls.
import type { Dispatch, SetStateAction } from 'react'
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react'
import { isUnread, type Message } from './workHubTypes'

/** Email tab: search emails by subject (the list asks the server after a short pause in typing). */
export function SubjectSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="communication-subject-search">
      <Search size={15} aria-hidden="true" />
      <input
        type="search"
        aria-label="Search emails by subject"
        placeholder="Search by subject…"
        maxLength={200}
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') onChange('')
        }}
      />
      {value && (
        <button
          type="button"
          className="communication-subject-clear"
          aria-label="Clear subject search"
          onClick={() => onChange('')}
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

export function MessageCard({ item, selected, onOpen }: { item: Message; selected: boolean; onOpen: () => void }) {
  return (
    <button
      className={`communication-card${isUnread(item) ? ' unread' : ''}`}
      aria-pressed={selected}
      aria-label={isUnread(item) ? `Unread: ${item.subject || 'Untitled communication'}` : undefined}
      onClick={onOpen}
    >
      <span className="communication-card-meta">
        <strong className="communication-source">
          {item.source === 'Gmail'
            ? item.source_labels?.includes('SENT')
              ? 'Sent email'
              : 'Email'
            : item.source === 'Manual'
              ? 'Manual Log'
              : item.source}
        </strong>
        <span className="communication-status">{item.status}</span>
        <time dateTime={item.received_at}>{new Date(item.received_at).toLocaleString()}</time>
      </span>
      <span className="communication-card-content">
        <span className="communication-subject">{item.subject || 'Untitled communication'}</span>
        <span className="communication-sender">{item.sender}</span>
        <span className="communication-preview">{item.body.slice(0, 180) || 'Open to review this message.'}</span>
      </span>
      <span className="communication-card-footer">
        {item.linked_task_id && <span className="communication-task-badge">Linked to a task</span>}
        <span className="communication-open">
          Open message <ChevronRight size={15} aria-hidden="true" />
        </span>
      </span>
    </button>
  )
}

export function Pagination({
  loading,
  failed,
  page,
  pages,
  total,
  pageSize,
  onPage,
}: {
  loading: boolean
  failed: boolean
  page: number
  pages: number
  total: number
  pageSize: number
  onPage: Dispatch<SetStateAction<number>>
}) {
  return (
    <div className="communication-pagination">
      <span role="status">
        {loading
          ? 'Loading…'
          : failed
            ? 'Unable to load messages'
            : total
              ? `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`
              : 'Showing 0 messages'}
      </span>
      <div className="communication-page-buttons">
        <button
          className="secondary"
          aria-label="Previous page"
          disabled={loading || failed || page <= 1}
          onClick={() => onPage(value => value - 1)}
        >
          <ChevronLeft size={16} aria-hidden="true" />
          Previous
        </button>
        <span>
          Page {page} of {pages}
        </span>
        <button
          className="secondary"
          aria-label="Next page"
          disabled={loading || failed || page >= pages}
          onClick={() => onPage(value => value + 1)}
        >
          Next
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
