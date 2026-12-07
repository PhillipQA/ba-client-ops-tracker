// Requirements & Traceability: the shared dialog frame, its actions row and the status chip.
import { useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useModalDialog } from '../../shared/ui/useModalDialog'

const statusClass = (value: string) => value.toLowerCase().replace(/[^a-z]+/g, '-')
export function Status({ value }: { value: string }) {
  return <span className={`rtm-status rtm-status-${statusClass(value)}`}>{value}</span>
}
export function Dialog({
  title,
  children,
  onClose,
  busy = false,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useModalDialog(ref)
  return (
    <dialog
      ref={ref}
      className="rtm-dialog"
      aria-label={title}
      onCancel={e => {
        e.preventDefault()
        if (!busy) onClose()
      }}
    >
      <header>
        <h2>{title}</h2>
        <button className="icon-button" type="button" disabled={busy} onClick={onClose} aria-label="Close">
          <X size={21} />
        </button>
      </header>
      {children}
    </dialog>
  )
}
export function Actions({
  busy,
  onClose,
  label = 'Save changes',
}: {
  busy: boolean
  onClose: () => void
  label?: string
}) {
  return (
    <footer className="rtm-dialog-actions">
      <button type="button" className="secondary" disabled={busy} onClick={onClose}>
        Cancel
      </button>
      <button className="primary" disabled={busy}>
        {busy ? 'Saving…' : label}
      </button>
    </footer>
  )
}
