import { useEffect, useRef } from 'react'

export type MenuId =
  | 'file'
  | 'edit'
  | 'view'
  | 'insert'
  | 'format'
  | 'tools'
  | 'extensions'
  | 'help'

type MenuBarProps = {
  activeMenu: MenuId | null
  onOpenMenu: (id: MenuId | null) => void
  onMenuAction: (action: string) => void
  showRuler: boolean
  onToggleRuler: () => void
}

const MENUS: {
  id: MenuId
  label: string
  items: { action: string; label: string; shortcut?: string }[]
}[] = [
  {
    id: 'file',
    label: 'File',
    items: [
      { action: 'file.newDocument', label: 'New document', shortcut: '⌘N' },
      { action: 'file.open', label: 'Open…' },
      { action: 'file.save', label: 'Save…', shortcut: '⌘S' },
      { action: 'file.print', label: 'Print', shortcut: '⌘P' },
    ],
  },
  {
    id: 'edit',
    label: 'Edit',
    items: [
      { action: 'edit.undo', label: 'Undo', shortcut: '⌘Z' },
      { action: 'edit.redo', label: 'Redo', shortcut: '⌘⇧Z' },
      { action: 'edit.cut', label: 'Cut', shortcut: '⌘X' },
      { action: 'edit.copy', label: 'Copy', shortcut: '⌘C' },
      { action: 'edit.paste', label: 'Paste', shortcut: '⌘V' },
      { action: 'edit.pastePlain', label: 'Paste without formatting', shortcut: '⌘⇧V' },
      { action: 'edit.selectAll', label: 'Select all', shortcut: '⌘A' },
    ],
  },
  {
    id: 'view',
    label: 'View',
    items: [
      { action: 'view.showPrintLayout', label: 'Show print layout', shortcut: '' },
      { action: 'view.toggleRuler', label: 'Show ruler', shortcut: '' },
      { action: 'view.fullScreen', label: 'Full screen' },
    ],
  },
  {
    id: 'insert',
    label: 'Insert',
    items: [
      { action: 'insert.image', label: 'Image…' },
      { action: 'insert.table', label: 'Table (3×3)' },
      { action: 'insert.link', label: 'Link', shortcut: '⌘K' },
      { action: 'insert.tab', label: 'Tab', shortcut: '⇧F11' },
      { action: 'insert.horizontalRule', label: 'Horizontal line' },
      { action: 'insert.comment', label: 'Comment', shortcut: '⌘⌥M' },
    ],
  },
  {
    id: 'format',
    label: 'Format',
    items: [
      { action: 'format.bold', label: 'Bold', shortcut: '⌘B' },
      { action: 'format.italic', label: 'Italic', shortcut: '⌘I' },
      { action: 'format.underline', label: 'Underline', shortcut: '⌘U' },
      { action: 'format.clear', label: 'Clear formatting', shortcut: '⌘\\' },
    ],
  },
  {
    id: 'tools',
    label: 'Tools',
    items: [{ action: 'tools.wordCount', label: 'Word count', shortcut: '⌘⇧C' }],
  },
  {
    id: 'extensions',
    label: 'Extensions',
    items: [{ action: 'extensions.addons', label: 'Add-ons…' }],
  },
  {
    id: 'help',
    label: 'Help',
    items: [
      { action: 'help.shortcuts', label: 'Keyboard shortcuts', shortcut: '⌘/' },
    ],
  },
]

export function MenuBar({
  activeMenu,
  onOpenMenu,
  onMenuAction,
  showRuler,
  onToggleRuler,
}: MenuBarProps) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (activeMenu === null) return
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onOpenMenu(null)
      }
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [activeMenu, onOpenMenu])

  return (
    <div className="docs-menubar" ref={ref}>
      {MENUS.map((m) => (
        <div key={m.id} className="docs-menubar__item">
          <button
            type="button"
            className={`docs-menubar__trigger${activeMenu === m.id ? ' is-open' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onOpenMenu(activeMenu === m.id ? null : m.id)}
          >
            {m.label}
          </button>
          {activeMenu === m.id && (
            <ul className="docs-menubar__dropdown" role="menu">
              {m.items.map((item) => {
                const isRulerToggle = item.action === 'view.toggleRuler'
                const label =
                  isRulerToggle && showRuler ? 'Hide ruler' : item.label
                const disabled = item.action === 'view.showPrintLayout'
                return (
                  <li key={item.action} role="none">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={disabled}
                      className="docs-menubar__option"
                      onClick={() => {
                        if (isRulerToggle) onToggleRuler()
                        else onMenuAction(item.action)
                        onOpenMenu(null)
                      }}
                    >
                      <span>
                        {label}
                        {item.action === 'view.showPrintLayout' && (
                          <span className="docs-menubar__check"> ✓</span>
                        )}
                      </span>
                      {item.shortcut ? (
                        <kbd className="docs-menubar__kbd">{item.shortcut}</kbd>
                      ) : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      ))}
    </div>
  )
}
