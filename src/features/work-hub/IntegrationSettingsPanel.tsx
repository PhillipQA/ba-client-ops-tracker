import type { Label, Settings } from './workHubTypes'

/** Work Hub › Integrations: this person's own Gmail and Discord settings. */
export default function IntegrationSettingsPanel({
  settings,
  setSettings,
  labels,
  labelsLoading,
  busy,
  sendStatus,
  gmailSyncing,
  onRefreshLabels,
  onAllowSending,
  onSync,
  onDisconnect,
  onConnectGmail,
  onOpenGitSettings,
  onSave,
}: {
  settings: Settings
  setSettings: (settings: Settings) => void
  labels: Label[]
  labelsLoading: boolean
  busy: boolean
  sendStatus: { canSend: boolean } | null
  gmailSyncing: boolean
  onRefreshLabels: () => void
  onAllowSending: () => void
  onSync: () => void
  onDisconnect: () => void
  onConnectGmail: () => void
  onOpenGitSettings: () => void
  onSave: () => void
}) {
  return (
    <div className="panel communication-settings">
      <div className="panel-heading">
        <h2>My integration settings</h2>
      </div>
      <div className="communication-settings-grid">
        <div>
          <h3>Gmail</h3>
          <p>
            {settings.gmailConnected
              ? `Connected: ${settings.gmailEmail}`
              : 'Connect your own Google account to import messages from selected Gmail labels.'}
          </p>
          {settings.gmailAvailable ? (
            settings.gmailConnected ? (
              <>
                <small>
                  Selected labels sync messages from the latest 10 days once at sign-in or when you click Refresh now or
                  Sync Gmail. Previously imported messages remain in your Hub.
                </small>
                <button className="secondary" disabled={busy || labelsLoading} onClick={onRefreshLabels}>
                  Refresh Gmail labels
                </button>
                {sendStatus &&
                  (sendStatus.canSend ? (
                    <small>Sending email from the tracker is allowed.</small>
                  ) : (
                    <button
                      className="secondary"
                      disabled={busy}
                      title="Opens Google to approve sending email as you. Needed once."
                      onClick={onAllowSending}
                    >
                      Allow sending email
                    </button>
                  ))}
                <button className="secondary" disabled={busy || gmailSyncing} onClick={onSync}>
                  {gmailSyncing ? 'Syncing Gmail…' : 'Sync Gmail'}
                </button>
                <button
                  className="secondary danger-button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm('Disconnect your Gmail account? Imported private messages remain in your Hub.'))
                      onDisconnect()
                  }}
                >
                  Disconnect
                </button>
              </>
            ) : (
              <button className="primary" disabled={busy} onClick={onConnectGmail}>
                {settings.gmailReconnectRequired ? 'Reconnect Gmail' : 'Connect Gmail'}
              </button>
            )
          ) : (
            <small>
              {settings.gmailPlatformEnabled
                ? 'Ask your account administrator to configure Gmail in Settings → Integrations.'
                : 'Internal Admin must enable Gmail for this account first.'}
            </small>
          )}
          {labels.length > 0 && (
            <div className="communication-labels">
              {labels.map(label => (
                <label key={label.id}>
                  <input
                    type="checkbox"
                    checked={settings.gmailLabels.includes(label.id)}
                    onChange={e =>
                      setSettings({
                        ...settings,
                        gmailLabels: e.target.checked
                          ? [...settings.gmailLabels, label.id]
                          : settings.gmailLabels.filter(id => id !== label.id),
                      })
                    }
                  />
                  {label.name}
                </label>
              ))}
            </div>
          )}
          {settings.gmailLabels.length > 0 && !labels.length && (
            <p>
              Monitoring {settings.gmailLabels.length} saved label{settings.gmailLabels.length === 1 ? '' : 's'}.
              Refresh labels to change them.
            </p>
          )}
        </div>
        <div>
          <h3>Discord</h3>
          <p>
            Link your personal Discord user ID. The existing workspace bot captures mentions of you and your DMs to the
            bot. Your Hub loads those saved messages once at sign-in or when you sync Discord.
          </p>
          <label>
            My Discord user ID
            <input
              value={settings.discordUserId}
              onChange={e => setSettings({ ...settings, discordUserId: e.target.value })}
              placeholder="Numeric Discord user ID"
            />
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={settings.captureMentions}
              onChange={e => setSettings({ ...settings, captureMentions: e.target.checked })}
            />
            Capture mentions of me
          </label>
          <small>
            Personal person-to-person DMs cannot be captured by the bot. The bot needs access to the server channel and
            message content.
          </small>
        </div>
      </div>
      <p>
        GitHub and GitLab use your own personal tokens.{' '}
        <button className="secondary" disabled={busy} onClick={onOpenGitSettings}>
          Open Git ticket settings
        </button>
      </p>
      <button className="primary" disabled={busy} onClick={onSave}>
        Save my settings
      </button>
    </div>
  )
}
