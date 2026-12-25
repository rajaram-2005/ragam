import React, { useEffect, useMemo, useRef, useState } from 'react'
import { filterCommands, groupCommands, flattenCommands } from '../commands.js'
import { isDismissKey, moveSelection, shortcutList, currentPlatform } from '../shortcuts.js'

/**
 * Ctrl/Cmd+K. One box that reaches every area and every workspace action.
 *
 * The list is whatever `commands` contains, so this component never invents an
 * action and cannot offer one the workspace does not support. Keyboard-first by
 * design: type to filter, arrows to move, Enter to run, Escape to leave — and
 * the shortcut legend underneath so the keys are discoverable rather than
 * folklore.
 */
export default function CommandPalette({ commands, onClose, onRun }) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef(null)
  const listRef = useRef(null)
  const dialogRef = useRef(null)
  const restoreFocusTo = useRef(null)

  const groups = useMemo(() => groupCommands(filterCommands(commands, query)), [commands, query])
  const visible = useMemo(() => flattenCommands(groups), [groups])

  // Focus the box on open, and hand focus back where it came from on close, so
  // the palette is never a keyboard trap.
  useEffect(() => {
    restoreFocusTo.current = document.activeElement
    inputRef.current?.focus()
    return () => {
      const previous = restoreFocusTo.current
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus()
    }
  }, [])

  // A shrinking result list must never leave the selection past the end.
  useEffect(() => { setSelected(0) }, [query])
  useEffect(() => { if (selected > visible.length - 1) setSelected(0) }, [visible.length, selected])

  // Keep the highlighted row in view when the arrows walk past the fold.
  useEffect(() => {
    const node = listRef.current?.querySelector('[data-selected="true"]')
    node?.scrollIntoView?.({ block: 'nearest' })
  }, [selected, query])

  const run = (command) => {
    if (!command) return
    onClose?.()
    onRun?.(command)
    command.run?.()
  }

  const onKeyDown = (event) => {
    if (isDismissKey(event)) { event.preventDefault(); onClose?.(); return }
    if (event.key === 'Enter') { event.preventDefault(); run(visible[selected]); return }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      setSelected((index) => moveSelection(index, visible.length, event.key))
    }
  }

  const shortcuts = useMemo(() => shortcutList(currentPlatform()).slice(0, 2), [])

  return <div className="palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}>
    <div
      className="palette"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      ref={dialogRef}
      onKeyDown={onKeyDown}
    >
      <div className="palette-search">
        <span className="palette-search-mark" aria-hidden="true">⌘</span>
        <input
          ref={inputRef}
          className="palette-input"
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search commands…"
          aria-label="Search commands"
          aria-autocomplete="list"
          aria-controls="palette-list"
          autoComplete="off"
          spellCheck="false"
        />
        <kbd className="palette-esc">Esc</kbd>
      </div>

      <div className="palette-list" id="palette-list" role="listbox" aria-label="Commands" ref={listRef}>
        {visible.length === 0 ? <p className="palette-empty" role="status">No command matches “{query}”.</p> : null}
        {groups.map((group) => <div className="palette-group" key={group.name}>
          <p className="palette-group-name">{group.name}</p>
          {group.commands.map((command) => {
            const index = visible.indexOf(command)
            const isSelected = index === selected
            return <button
              key={command.id}
              type="button"
              role="option"
              aria-selected={isSelected}
              data-selected={isSelected ? 'true' : 'false'}
              className="palette-item"
              onMouseEnter={() => setSelected(index)}
              onClick={() => run(command)}
            >
              <span className="palette-item-label">{command.label}</span>
              {command.current ? <span className="palette-item-current">current</span> : null}
              {command.hint ? <span className="palette-item-hint">{command.hint}</span> : null}
            </button>
          })}
        </div>)}
      </div>

      <footer className="palette-footer">
        <span className="palette-count">{visible.length} command{visible.length === 1 ? '' : 's'}</span>
        <span className="palette-keys">
          <kbd>↑</kbd><kbd>↓</kbd> move <kbd>↵</kbd> run
          {shortcuts.map((shortcut) => <span key={shortcut.id} className="palette-key-hint">
            {shortcut.keys.map((key) => <kbd key={key}>{key}</kbd>)} {shortcut.label.toLowerCase()}
          </span>)}
        </span>
      </footer>
    </div>
  </div>
}

/** The shortcut legend on its own, opened by Ctrl/Cmd+/ or from the palette. */
export function ShortcutHelp({ onClose }) {
  const shortcuts = shortcutList(currentPlatform())
  const panelRef = useRef(null)
  useEffect(() => {
    panelRef.current?.focus()
  }, [])
  return <div className="palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.() }}>
    <div className="palette shortcut-help" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabIndex={-1} ref={panelRef}
      onKeyDown={(event) => { if (isDismissKey(event)) { event.preventDefault(); onClose?.() } }}>
      <div className="palette-search">
        <span className="palette-search-mark" aria-hidden="true">⌘</span>
        <strong className="palette-title">Keyboard shortcuts</strong>
        <kbd className="palette-esc">Esc</kbd>
      </div>
      <dl className="shortcut-list">
        {shortcuts.map((shortcut) => <div className="shortcut-row" key={shortcut.id}>
          <dt>{shortcut.keys.map((key) => <kbd key={key}>{key}</kbd>)}</dt>
          <dd>{shortcut.label}</dd>
        </div>)}
      </dl>
    </div>
  </div>
}
