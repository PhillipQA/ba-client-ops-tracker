// Custom reports: the New report, Save as template and name dialogs.
import { useState, type FormEvent } from 'react'
import { Dialog, Notice } from '../../../shared/ui'
import { emptyDefinition, newId, type ReportDefinition, type ReportItem } from './reportModel'

export function NewReportDialog({
  folders,
  templates,
  initial,
  busy,
  error,
  onClose,
  onCreate,
}: {
  folders: ReportItem[]
  templates: ReportItem[]
  /** The template chosen to start with. */
  initial?: string
  busy: boolean
  /** Why the last attempt failed. Shown here: the page behind the dialog is covered. */
  error?: string
  onClose: () => void
  onCreate: (
    body: { name: string; description: string; folderId: string; shared: boolean },
    template: ReportDefinition,
  ) => void
}) {
  const [chosenId, setChosenId] = useState(initial && templates.some(item => item.id === initial) ? initial : '')
  const [name, setName] = useState('')
  const [folderId, setFolderId] = useState('')
  const [shared, setShared] = useState(false)
  const chosen = templates.find(item => item.id === chosenId) || null
  const submit = (event: FormEvent) => {
    event.preventDefault()
    const title = name.trim() || chosen?.name || 'Untitled report'
    // The report gets its own copy, with new widget ids, so changing the template later leaves it alone.
    const definition: ReportDefinition = chosen ? JSON.parse(JSON.stringify(chosen.definition)) : emptyDefinition()
    definition.widgets = definition.widgets.map(widget => ({ ...widget, id: newId() }))
    onCreate({ name: title, description: chosen?.description || '', folderId, shared }, definition)
  }
  const option = (item: ReportItem | null) => (
    <button
      type="button"
      key={item?.id || 'blank'}
      className={(item?.id || '') === chosenId ? 'on' : ''}
      aria-pressed={(item?.id || '') === chosenId}
      onClick={() => setChosenId(item?.id || '')}
    >
      <strong>{item ? item.name : 'Blank page'}</strong>
      <span>
        {item
          ? item.description || `${item.definition.widgets.length} widgets`
          : 'An empty page. Drag widgets onto it.'}
      </span>
    </button>
  )
  return (
    <Dialog title="New report" onClose={onClose} busy={busy} size="medium">
      <form className="crp-dialog-body" onSubmit={submit}>
        {error && <Notice kind="error">{error}</Notice>}
        <p className="crp-tree-label">Start from</p>
        <div className="crp-templates">
          {option(null)}
          {templates.filter(item => item.shared).map(option)}
        </div>
        {templates.some(item => !item.shared) && (
          <>
            <p className="crp-tree-label">Your templates</p>
            <div className="crp-templates">{templates.filter(item => !item.shared).map(option)}</div>
          </>
        )}
        <label className="crp-form-row">
          <span>Name</span>
          <input
            value={name}
            maxLength={120}
            placeholder={chosen?.name || 'Untitled report'}
            onChange={event => setName(event.target.value)}
          />
        </label>
        <label className="crp-form-row">
          <span>Folder</span>
          <select value={folderId} onChange={event => setFolderId(event.target.value)}>
            <option value="">Not in a folder</option>
            {folders.map(folder => (
              <option key={folder.id} value={folder.id}>
                {folder.name}
              </option>
            ))}
          </select>
        </label>
        <label className="crp-check">
          <input type="checkbox" checked={shared} onChange={event => setShared(event.target.checked)} />
          Share with everyone on the account (they see it with their own data access)
        </label>
        <div className="k-dialog-actions">
          <span className="crp-spacer" />
          <button type="button" className="crp-btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="crp-btn primary" disabled={busy}>
            {busy ? 'Creating…' : 'Create report'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
export function SaveTemplateDialog({
  item,
  isAdmin,
  busy,
  error,
  onClose,
  onSave,
}: {
  item: ReportItem
  isAdmin: boolean
  busy: boolean
  error?: string
  onClose: () => void
  onSave: (name: string, description: string, shared: boolean) => void
}) {
  const [name, setName] = useState(item.name)
  const [description, setDescription] = useState(item.description)
  const [shared, setShared] = useState(false)
  return (
    <Dialog title="Save as a template" onClose={onClose} busy={busy}>
      <form
        className="crp-dialog-body"
        onSubmit={event => {
          event.preventDefault()
          if (name.trim()) onSave(name.trim(), description.trim(), isAdmin && shared)
        }}
      >
        {error && <Notice kind="error">{error}</Notice>}
        <p className="crp-muted">
          The template keeps this report&apos;s widgets and filters. Reports started from it get their own copy.
        </p>
        <label className="crp-form-row">
          <span>Template name</span>
          <input value={name} maxLength={120} required onChange={event => setName(event.target.value)} />
        </label>
        <label className="crp-form-row">
          <span>What it is for</span>
          <textarea
            rows={3}
            maxLength={500}
            value={description}
            onChange={event => setDescription(event.target.value)}
          />
        </label>
        {isAdmin ? (
          <label className="crp-check">
            <input type="checkbox" checked={shared} onChange={event => setShared(event.target.checked)} />A template for
            everyone on the account (otherwise only you see it)
          </label>
        ) : (
          <p className="crp-muted">Only you see this template. An Administrator can add templates for everyone.</p>
        )}
        <div className="k-dialog-actions">
          <span className="crp-spacer" />
          <button type="button" className="crp-btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="crp-btn primary" disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : 'Save template'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
export function NameDialog({
  item,
  busy,
  error,
  onClose,
  onSave,
}: {
  /** The report or folder to rename; none for a new folder. */
  item: ReportItem | null
  busy: boolean
  error?: string
  onClose: () => void
  onSave: (name: string, description: string, shared: boolean) => void
}) {
  const [name, setName] = useState(item?.name || '')
  const [description, setDescription] = useState(item?.description || '')
  const [shared, setShared] = useState(false)
  const isReport = Boolean(item && item.kind !== 'folder')
  return (
    <Dialog title={item ? `Rename ${item.kind}` : 'New folder'} onClose={onClose} busy={busy}>
      <form
        className="crp-dialog-body"
        onSubmit={event => {
          event.preventDefault()
          if (name.trim()) onSave(name.trim(), description.trim(), shared)
        }}
      >
        {error && <Notice kind="error">{error}</Notice>}
        <label className="crp-form-row">
          <span>Name</span>
          <input value={name} maxLength={120} autoFocus required onChange={event => setName(event.target.value)} />
        </label>
        {isReport && (
          <label className="crp-form-row">
            <span>Description</span>
            <textarea
              rows={3}
              maxLength={500}
              value={description}
              onChange={event => setDescription(event.target.value)}
            />
          </label>
        )}
        {!item && (
          <label className="crp-check">
            <input type="checkbox" checked={shared} onChange={event => setShared(event.target.checked)} />
            Share the folder with everyone (each report in it is still shared on its own)
          </label>
        )}
        <div className="k-dialog-actions">
          <span className="crp-spacer" />
          <button type="button" className="crp-btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="crp-btn primary" disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : item ? 'Save' : 'Create folder'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
