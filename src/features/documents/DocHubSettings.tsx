// DocHub: the DocHub connection settings.
import { useEffect, useState } from 'react'
import { dochubRequest } from './dochub'

export function DocHubSettings() {
  const [data, setData] = useState<any>(null),
    [key, setKey] = useState(''),
    [secret, setSecret] = useState(''),
    [enabled, setEnabled] = useState(true),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('')
  const load = async () => {
    const value = await dochubRequest('/api/account/dochub')
    setData(value)
    setEnabled(value.configured ? value.enabled : true)
  }
  useEffect(() => {
    void load().catch(e => setMessage(e.message))
  }, [])
  const act = async (action: 'save' | 'test' | 'webhook') => {
    setBusy(true)
    setMessage('')
    try {
      const result =
        action === 'save'
          ? await dochubRequest('/api/account/dochub', 'PUT', { apiKey: key, webhookSecret: secret, enabled })
          : await dochubRequest(`/api/account/dochub/${action}`, 'POST')
      setKey('')
      setSecret('')
      await load()
      if (action === 'save') window.dispatchEvent(new Event('dochub-settings-changed'))
      setMessage(
        result.message ||
          (action === 'webhook' ? 'Live completion updates connected.' : 'DocHub settings saved for this account.'),
      )
    } catch (e) {
      setMessage((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel dochub-settings">
      <div className="panel-heading">
        <div>
          <h2>DocHub integration</h2>
          <p>Only this account uses the API key. Tenant Administrators manage the connection.</p>
        </div>
        <span className="role-badge">
          {data?.enabled ? 'Enabled' : data?.configured ? 'Disabled' : 'Not configured'}
        </span>
      </div>
      <p>
        Create a key in{' '}
        <a href="https://dev.dochub.com/settings/api-keys" target="_blank" rel="noopener noreferrer">
          DocHub API settings
        </a>{' '}
        with document, recipient-role, formfield-read and sign-request access.
      </p>
      <div className="integration-form">
        <label>
          {data?.configured ? 'Replace API key (leave blank to keep it)' : 'DocHub API key'}
          <input
            type="password"
            autoComplete="new-password"
            value={key}
            disabled={busy}
            onChange={e => setKey(e.target.value)}
          />
          <small>{data?.maskedKey}</small>
        </label>
        <label className="dochub-check">
          <input type="checkbox" checked={enabled} disabled={busy} onChange={e => setEnabled(e.target.checked)} />{' '}
          Enable for this account
        </label>
      </div>
      <details>
        <summary>Live completion notifications</summary>
        <p>
          Register a webhook for prompt updates. Pending documents are checked while Documents or their linked task is
          open.
        </p>
        <label>
          Webhook URL
          <input readOnly value={data?.webhookUrl || 'Set APP_BASE_URL on the server to show the callback URL.'} />
        </label>
        <button
          type="button"
          className="secondary"
          disabled={busy || !data?.enabled || !data?.webhookUrl || data?.webhookRegistered}
          onClick={() => void act('webhook')}
        >
          {data?.webhookRegistered ? 'Webhook registered' : 'Register DocHub webhook'}
        </button>
        <label>
          Webhook signing secret (manual setup or rotation)
          <input type="password" autoComplete="new-password" value={secret} onChange={e => setSecret(e.target.value)} />
          <small>
            {data?.webhookConfigured
              ? 'A signing secret is saved.'
              : 'Optional when checking statuses from an open document tab.'}
          </small>
        </label>
        <p>
          For manual setup, subscribe to document.status_changed, sign_request.created, sign_request.voided,
          signer.finalized and signer.rejected.
        </p>
      </details>
      <div className="dochub-actions">
        <button
          type="button"
          className="primary"
          disabled={busy || data?.encryptionReady === false}
          onClick={() => void act('save')}
        >
          {busy ? 'Working…' : 'Save DocHub settings'}
        </button>
        <button type="button" className="secondary" disabled={busy || !data?.enabled} onClick={() => void act('test')}>
          Test connection
        </button>
      </div>
      {data?.encryptionReady === false && (
        <p role="alert">Internal Admin must configure integration encryption on the server.</p>
      )}
      {message && <p role="status">{message}</p>}
      <small>
        Keys are encrypted on the server and never returned to the browser after saving. Draft preparation does not send
        signing invitations.
      </small>
    </section>
  )
}
