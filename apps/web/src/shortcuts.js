// Keyboard shortcuts, as plain functions over a keyboard event.
//
// Pulled out of the components so the rules — which key, with which modifier,
// and crucially which ones must NOT fire while the user is typing — can be
// tested without a browser.

/** True when the keystroke came from somewhere text is being entered. */
export function isTypingTarget(target) {
  if (!target) return false
  const tag = String(target.tagName ?? '').toLowerCase()
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
  return target.isContentEditable === true
}

/** Ctrl on Windows/Linux, Cmd on macOS. Either is accepted everywhere. */
export function hasCommandModifier(event) {
  return Boolean(event && (event.metaKey || event.ctrlKey))
}

/**
 * The palette toggle: Ctrl/Cmd+K.
 *
 * This one deliberately fires even while typing — it is the shortcut people
 * reach for from inside the composer, and every other application with a
 * command palette behaves this way.
 */
export function isPaletteShortcut(event) {
  return hasCommandModifier(event)
    && !event.altKey
    && String(event.key ?? '').toLowerCase() === 'k'
}

/**
 * The shortcut an event maps to, or null.
 *
 * `palette` is exempt from the typing guard; the others are not, so typing a
 * slash or pressing Escape in a text field never navigates.
 */
export function commandForEvent(event) {
  if (!event) return null
  if (isPaletteShortcut(event)) return 'palette'
  if (isTypingTarget(event.target)) return null
  if (hasCommandModifier(event) && event.key === '/') return 'shortcuts'
  if (hasCommandModifier(event) && !event.shiftKey && String(event.key ?? '').toLowerCase() === 'b') return 'sidebar'
  return null
}

/** True for Escape, which closes whatever overlay is open. */
export function isDismissKey(event) {
  return Boolean(event && event.key === 'Escape')
}

/** Move a selection index with the arrow keys, clamped rather than wrapped. */
export function moveSelection(index, count, key) {
  if (count <= 0) return 0
  if (key === 'ArrowDown') return Math.min(count - 1, index + 1)
  if (key === 'ArrowUp') return Math.max(0, index - 1)
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return index
}

/**
 * What to show the user, with the right modifier named for their platform.
 * Rendered in the palette footer and in the shortcuts list, so there is one
 * source of truth for both.
 */
export function shortcutList(platform = '') {
  const isMac = /mac|iphone|ipad/i.test(platform)
  const mod = isMac ? '⌘' : 'Ctrl'
  return [
    { id: 'palette', keys: [mod, 'K'], label: 'Open the command palette' },
    { id: 'send', keys: [mod, 'Enter'], label: 'Send the message you typed' },
    { id: 'sidebar', keys: [mod, 'B'], label: 'Show or hide the sidebar' },
    { id: 'shortcuts', keys: [mod, '/'], label: 'Show keyboard shortcuts' },
    { id: 'dismiss', keys: ['Esc'], label: 'Close the open panel' },
  ]
}

/** Platform string, read defensively so this is safe to call during render. */
export function currentPlatform() {
  return globalThis.navigator?.platform ?? globalThis.navigator?.userAgent ?? ''
}
