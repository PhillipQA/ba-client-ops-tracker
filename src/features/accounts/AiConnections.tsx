// My profile › Connected AI apps: the address to add this app to Claude (or another MCP client), and the person's
// connections, each of which they can end. The connection itself is made from the AI app (see server/mcp).
import { useEffect, useState } from 'react'
import { http } from '../../shared/http'

type Connection = { id: string; app: string; connectedAt: string; lastUsedAt: string | null }

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'not yet'

export function AiConnections() {
  const [connections, setConnections] = useState<Connection[] | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [copied, setCopied] = useState(false)
  const address = `${window.location.origin}/mcp`

  useEffect(() => {
    const controller = new AbortController()
    http
      .get<{ connections: Connection[]; available: boolean; error?: string }>('/api/me/ai-connections', {
        bare: true,
        signal: controller.signal,
        fallback: 'Connections could not be loaded.',
      })
      .then(result => {
        setConnections(result.connections || [])
        if (!result.available) setNote(result.error || 'AI connections are not set up on this server yet.')
      })
      .catch(error => {
        if (!controller.signal.aborted)
          setNote(error instanceof Error ? error.message : 'Connections could not be loaded.')
      })
    return () => controller.abort()
  }, [])

  const disconnect = async (connection: Connection) => {
    if (busy) return
    setBusy(connection.id)
    setNote('')
    try {
      await http.delete(`/api/me/ai-connections/${encodeURIComponent(connection.id)}`, {
        bare: true,
        fallback: 'The connection could not be ended.',
      })
      setConnections(current => (current || []).filter(entry => entry.id !== connection.id))
      setNote(`${connection.app} is disconnected. It can no longer use your account.`)
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'The connection could not be ended.')
    } finally {
      setBusy('')
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section className="ai-connections" aria-label="Connected AI apps">
      <h3>Connected AI apps</h3>
      <p>
        Let Claude (or another app that supports MCP) work with your tasks, trackers, RTMs and reports. In Claude, add a
        custom connector with this address, then sign in here when it asks:
      </p>
      <div className="ai-connections-address">
        <code>{address}</code>
        <button type="button" className="secondary" onClick={() => void copy()}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p className="muted">
        A connected app sees only what you can see, and can make safe changes as you: create and update tasks, log time,
        comment, edit tracker rows, record test results and raise defects. It can’t delete, close or reassign work.
      </p>
      {connections === null && !note && <p className="muted">Loading…</p>}
      {connections && connections.length > 0 && (
        <ul className="ai-connections-list">
          {connections.map(connection => (
            <li key={connection.id}>
              <div>
                <strong>{connection.app}</strong>
                <span className="muted">
                  Connected {when(connection.connectedAt)} · last used {when(connection.lastUsedAt)}
                </span>
              </div>
              <button
                type="button"
                className="secondary danger-button"
                disabled={Boolean(busy)}
                onClick={() => void disconnect(connection)}
              >
                {busy === connection.id ? 'Disconnecting…' : 'Disconnect'}
              </button>
            </li>
          ))}
        </ul>
      )}
      {connections && connections.length === 0 && !note && <p className="muted">No AI apps are connected.</p>}
      {note && <div className="settings-message">{note}</div>}
    </section>
  )
}
