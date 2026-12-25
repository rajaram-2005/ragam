/**
 * The command palette and the keyboard shortcuts behind it.
 *
 * The ranking and the shortcut rules are plain functions, so they are tested
 * here directly rather than through a rendered dialog: what matters is that a
 * query finds the right command, and that a keystroke never fires while the
 * user is typing.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildCommands, filterCommands, groupCommands, flattenCommands,
} from '../src/commands.js'
import {
  commandForEvent, isPaletteShortcut, isTypingTarget, hasCommandModifier,
  isDismissKey, moveSelection, shortcutList,
} from '../src/shortcuts.js'
import { AREAS } from '../src/areas.js'

const noop = () => {}
const handlers = {
  areas: AREAS,
  onSelect: noop, onSettings: noop, onProfile: noop,
  onToggleTheme: noop, onToggleSidebar: noop, onShortcuts: noop,
  onIndustryModeChange: noop,
}

const event = (overrides = {}) => ({ key: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, target: null, ...overrides })

test('the palette offers every area and every workspace action', () => {
  const commands = buildCommands(handlers)
  const ids = commands.map((command) => command.id)
  for (const area of AREAS) assert.ok(ids.includes(`go-${area.id}`), `${area.label} must be reachable from the palette`)
  for (const id of ['provider-settings', 'profile', 'theme', 'sidebar', 'industry', 'shortcuts']) {
    assert.ok(ids.includes(id), `${id} must be offered`)
  }
})

test('a command with no handler is never offered', () => {
  // The palette must not list something the workspace cannot actually run.
  const ids = buildCommands({ areas: AREAS, onSelect: noop }).map((command) => command.id)
  assert.deepEqual(ids, AREAS.map((area) => `go-${area.id}`))
  assert.ok(!ids.includes('provider-settings'))
  assert.ok(!ids.includes('theme'))
})

test('every offered command can actually run', () => {
  const ran = []
  const commands = buildCommands({ ...handlers, onSelect: (id) => ran.push(id) })
  const chat = commands.find((command) => command.id === 'go-chat')
  chat.run()
  assert.deepEqual(ran, ['chat'])
  for (const command of commands) assert.equal(typeof command.run, 'function')
})

test('the area already open is marked current rather than hidden', () => {
  const commands = buildCommands({ ...handlers, activeArea: 'video' })
  assert.equal(commands.find((command) => command.id === 'go-video').current, true)
  assert.equal(commands.find((command) => command.id === 'go-chat').current, false)
})

test('search finds a command by label, by keyword and by several terms', () => {
  const commands = buildCommands(handlers)
  assert.equal(filterCommands(commands, 'video')[0].id, 'go-video')
  assert.equal(filterCommands(commands, 'api key')[0].id, 'provider-settings', 'keywords are searchable')
  assert.equal(filterCommands(commands, 'set pro')[0].id, 'provider-settings', 'every term must match')
  assert.equal(filterCommands(commands, '').length, commands.length, 'an empty query shows everything')
  assert.equal(filterCommands(commands, '   ').length, commands.length)
  assert.deepEqual(filterCommands(commands, 'zzzznothing'), [], 'no match means no match, not everything')
})

test('a label that starts with the query outranks one that merely contains it', () => {
  // Asserted on the rule itself rather than on whatever the real labels happen
  // to be, so adding a command later cannot quietly change what is being tested.
  const sample = [
    { id: 'contains', label: 'Open the settings panel', group: 'Workspace' },
    { id: 'starts', label: 'Settings', group: 'Workspace' },
    { id: 'keyword', label: 'Appearance', hint: 'theme', keywords: ['settings'], group: 'Workspace' },
  ]
  assert.deepEqual(filterCommands(sample, 'settings').map((c) => c.id), ['starts', 'contains', 'keyword'],
    'starts-with beats contains beats keyword-only')

  // And the same rule holds against the real registry.
  const commands = buildCommands(handlers)
  assert.equal(filterCommands(commands, 'provider')[0].id, 'provider-settings')
})

test('grouping keeps order and flattens back into it', () => {
  const commands = buildCommands(handlers)
  const groups = groupCommands(commands)
  assert.deepEqual(groups.map((group) => group.name), ['Go to', 'Workspace', 'Help'])
  assert.deepEqual(flattenCommands(groups).map((command) => command.id), commands.map((command) => command.id),
    'the arrow keys must walk exactly the order that is drawn')
})

test('manufacturing mode offers the action that matches its current state', () => {
  assert.match(buildCommands({ ...handlers, industryMode: false }).find((c) => c.id === 'industry').label, /on$/)
  assert.match(buildCommands({ ...handlers, industryMode: true }).find((c) => c.id === 'industry').label, /off$/)
})

test('Ctrl+K and Cmd+K both open the palette', () => {
  assert.equal(isPaletteShortcut(event({ key: 'k', ctrlKey: true })), true)
  assert.equal(isPaletteShortcut(event({ key: 'k', metaKey: true })), true)
  assert.equal(isPaletteShortcut(event({ key: 'K', metaKey: true })), true, 'caps lock must not break it')
  assert.equal(isPaletteShortcut(event({ key: 'k' })), false, 'a bare K is just a letter')
  assert.equal(isPaletteShortcut(event({ key: 'k', ctrlKey: true, altKey: true })), false)
})

test('the palette opens while typing, but nothing else does', () => {
  const input = { tagName: 'INPUT' }
  assert.equal(isTypingTarget(input), true)
  assert.equal(isTypingTarget({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(isTypingTarget({ tagName: 'BUTTON' }), false)

  assert.equal(commandForEvent(event({ key: 'k', metaKey: true, target: input })), 'palette',
    'Ctrl/Cmd+K is reached for from inside the composer')
  assert.equal(commandForEvent(event({ key: '/', metaKey: true, target: input })), null,
    'other shortcuts must stand down while typing')
  assert.equal(commandForEvent(event({ key: 'b', metaKey: true, target: input })), null)
  assert.equal(commandForEvent(event({ key: '/', metaKey: true, target: { tagName: 'BODY' } })), 'shortcuts')
  assert.equal(commandForEvent(event({ key: 'b', ctrlKey: true, target: { tagName: 'BODY' } })), 'sidebar')
})

test('a plain keystroke never navigates', () => {
  for (const key of ['b', '/', 'k', 'Enter', 'ArrowDown']) {
    assert.equal(commandForEvent(event({ key, target: { tagName: 'BODY' } })), null, `${key} alone must do nothing`)
  }
  assert.equal(commandForEvent(null), null)
  assert.equal(hasCommandModifier(event({ ctrlKey: true })), true)
  assert.equal(hasCommandModifier(event({})), false)
})

test('Escape dismisses, and arrow keys clamp instead of wrapping', () => {
  assert.equal(isDismissKey(event({ key: 'Escape' })), true)
  assert.equal(isDismissKey(event({ key: 'Enter' })), false)
  assert.equal(moveSelection(0, 3, 'ArrowDown'), 1)
  assert.equal(moveSelection(2, 3, 'ArrowDown'), 2, 'clamped at the end')
  assert.equal(moveSelection(0, 3, 'ArrowUp'), 0, 'clamped at the start')
  assert.equal(moveSelection(2, 3, 'ArrowUp'), 1)
  assert.equal(moveSelection(1, 3, 'Home'), 0)
  assert.equal(moveSelection(0, 3, 'End'), 2)
  assert.equal(moveSelection(0, 0, 'ArrowDown'), 0, 'an empty list cannot be walked')
  assert.equal(moveSelection(1, 3, 'x'), 1, 'an unrelated key leaves the selection alone')
})

test('the shortcut legend names the right modifier for the platform', () => {
  const mac = shortcutList('MacIntel')
  assert.equal(mac[0].keys[0], '⌘')
  const pc = shortcutList('Win32')
  assert.equal(pc[0].keys[0], 'Ctrl')
  assert.ok(mac.every((entry) => entry.keys.length > 0 && entry.label.length > 0))
  assert.ok(mac.some((entry) => entry.id === 'palette'))
  assert.ok(mac.some((entry) => entry.id === 'dismiss'))
})
