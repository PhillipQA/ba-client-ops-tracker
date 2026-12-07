// Custom reports: the More menus of a report or template and of a folder.
import { useRef, useState } from 'react'
import {
  Folder,
  Lock,
  MoreHorizontal,
  Trash2,
  Users,
  Eye,
  EyeOff,
  LayoutTemplate,
  RotateCcw,
  Pencil,
} from 'lucide-react'
import { Popover } from '../../../shared/ui'
import { type ReportItem } from './reportModel'

/** The More menu of a report or a template. */
export function ItemMenu({
  item,
  isAdmin,
  folders,
  onClose,
  onRename,
  onShare,
  onHide,
  onMove,
  onSaveTemplate,
  onDelete,
}: {
  item: ReportItem
  isAdmin: boolean
  folders: ReportItem[]
  onClose: () => void
  onRename: () => void
  onShare: (shared: boolean) => void
  onHide: (hidden: boolean) => void
  onMove: (folderId: string) => void
  onSaveTemplate: () => void
  onDelete: () => void
}) {
  const run = (action: () => void) => () => {
    onClose()
    action()
  }
  const template = item.kind === 'template'
  const folderIds = new Set(folders.map(folder => folder.id))
  return (
    <div className="crp-menu">
      {item.canEdit && (
        <button type="button" onClick={run(onRename)}>
          <Pencil size={14} /> Rename and describe
        </button>
      )}
      {!template && (
        <button type="button" onClick={run(onSaveTemplate)}>
          <LayoutTemplate size={14} /> Save as a template
        </button>
      )}
      {!template && item.canEdit && (
        <button type="button" onClick={run(() => onShare(!item.shared))}>
          {item.shared ? <Lock size={14} /> : <Users size={14} />}
          {item.shared ? 'Make private' : 'Share with everyone'}
        </button>
      )}
      {template && isAdmin && item.canEdit && !item.shared && (
        <button type="button" onClick={run(() => onShare(true))}>
          <Users size={14} /> Make it a template for everyone
        </button>
      )}
      {template && isAdmin && item.shared && !item.templateKey && (
        <button type="button" onClick={run(() => onShare(false))}>
          <Lock size={14} /> Keep it as my own template
        </button>
      )}
      {template && isAdmin && item.shared && (
        <button type="button" onClick={run(() => onHide(!item.hidden))}>
          {item.hidden ? <Eye size={14} /> : <EyeOff size={14} />}
          {item.hidden ? 'Show to everyone again' : 'Hide from everyone'}
        </button>
      )}
      {!template && item.canEdit && (
        <label className="crp-menu-field">
          <span>
            <Folder size={14} /> Folder
          </span>
          <select
            value={folderIds.has(item.folderId) ? item.folderId : ''}
            onChange={event => {
              onClose()
              onMove(event.target.value)
            }}
          >
            <option value="">Not in a folder</option>
            {folders
              .filter(folder => folder.canEdit || folder.shared)
              .map(folder => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {item.canEdit && !item.builtIn && (
        <button type="button" className="danger" onClick={run(onDelete)}>
          {template && item.templateKey ? <RotateCcw size={14} /> : <Trash2 size={14} />}
          {template ? (item.templateKey ? 'Reset to the suggested version' : 'Delete template') : 'Delete report'}
        </button>
      )}
    </div>
  )
}
export function FolderMenu({
  folder,
  onRename,
  onShare,
  onDelete,
}: {
  folder: ReportItem
  onRename: () => void
  onShare: () => void
  onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  return (
    <>
      <button
        type="button"
        ref={anchor}
        className="crp-icon small"
        aria-label={`${folder.name} options`}
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        <MoreHorizontal size={14} />
      </button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} label="Folder" minWidth={210}>
          <div className="crp-menu">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onRename()
              }}
            >
              <Pencil size={14} /> Rename
            </button>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onShare()
              }}
            >
              {folder.shared ? <Lock size={14} /> : <Users size={14} />}
              {folder.shared ? 'Make private' : 'Share folder with everyone'}
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => {
                setOpen(false)
                onDelete()
              }}
            >
              <Trash2 size={14} /> Delete folder
            </button>
          </div>
        </Popover>
      )}
    </>
  )
}
