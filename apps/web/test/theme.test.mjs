// Theme system tests — light/dark/system resolution and accent derivation.
//
// These live in a plain .mjs test because the theme logic is pure: the test
// suite can exercise the resolved theme and the derived accent tokens directly
// without a browser, which is exactly the behaviour worth pinning (a theme
// or accent that resolves wrong would mislabel the whole interface).

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  THEME_MODES,
  DEFAULT_THEME_MODE,
  DEFAULT_ACCENT_ID,
  ACCENT_PRESETS,
  isThemeMode,
  resolveTheme,
  accentPreset,
  expandAccent,
  hexToRgb,
  rgbToHex,
  applyTheme,
} from '../src/theme.js'

// --- resolution -------------------------------------------------------------

test('THEME_MODES is exactly system, light and dark', () => {
  assert.deepEqual([...THEME_MODES], ['system', 'light', 'dark'])
  assert.equal(DEFAULT_THEME_MODE, 'system')
})

test('isThemeMode accepts only the three modes', () => {
  assert.ok(isThemeMode('light'))
  assert.ok(isThemeMode('dark'))
  assert.ok(isThemeMode('system'))
  assert.ok(!isThemeMode('midnight'))
  assert.ok(!isThemeMode(''))
  assert.ok(!isThemeMode(null))
})

test('resolveTheme honours explicit light and dark', () => {
  assert.equal(resolveTheme('light', true), 'light', 'light wins even when the OS is dark')
  assert.equal(resolveTheme('dark', false), 'dark', 'dark wins even when the OS is light')
})

test('resolveTheme follows the system preference for system mode', () => {
  assert.equal(resolveTheme('system', true), 'dark')
  assert.equal(resolveTheme('system', false), 'light')
})

// --- accents ---------------------------------------------------------------

test('ACCENT_PRESETS includes the mint default and at least six presets', () => {
  assert.ok(ACCENT_PRESETS.length >= 6)
  assert.equal(DEFAULT_ACCENT_ID, 'mint')
  assert.equal(ACCENT_PRESETS[0].id, 'mint')
  for (const preset of ACCENT_PRESETS) {
    assert.ok(preset.label && preset.label.length > 0)
    assert.match(preset.base, /^#[0-9a-f]{6}$/i)
    assert.match(preset.strong, /^#[0-9a-f]{6}$/i)
  }
})

test('accentPreset falls back to mint for an unknown id', () => {
  assert.equal(accentPreset('mint').id, 'mint')
  assert.equal(accentPreset('nope').id, 'mint')
  assert.equal(accentPreset(undefined).id, 'mint')
})

test('expandAccent returns the four tokens for a preset', () => {
  const tokens = expandAccent('violet')
  assert.equal(tokens.base, '#9484ff')
  assert.equal(tokens.strong, '#7c68ff')
  assert.match(tokens.dim, /^rgba\(/)
  assert.match(tokens.glow, /^rgba\(/)
})

test('expandAccent derives tokens from a custom hex', () => {
  const tokens = expandAccent('#ff0000')
  assert.equal(tokens.base, '#ff0000')
  assert.equal(tokens.strong, '#d10000', 'strong is the base darkened ~12%')
  assert.match(tokens.dim, /rgba\(255, 0, 0, 0\.14\)/)
})

test('expandAccent falls back to mint for invalid input', () => {
  assert.equal(expandAccent('not-a-colour').base, '#73dfb4')
  assert.equal(expandAccent('').base, '#73dfb4')
})

// --- colour conversion -----------------------------------------------------

test('hexToRgb and rgbToHex round-trip', () => {
  assert.deepEqual(hexToRgb('#73dfb4'), [115, 223, 180])
  assert.equal(rgbToHex(115, 223, 180), '#73dfb4')
  assert.equal(rgbToHex(0, 0, 0), '#000000')
  assert.equal(rgbToHex(255, 255, 255), '#ffffff')
})

// --- applyTheme ------------------------------------------------------------

test('applyTheme sets data-theme and the accent tokens on the root', () => {
  const style = {}
  const root = {
    setAttribute: (name, value) => { root[name] = value },
    style: {
      setProperty: (name, value) => { style[name] = value },
    },
  }
  applyTheme('light', 'gold', root)
  assert.equal(root['data-theme'], 'light')
  assert.equal(style['--accent'], '#c9a756')
  assert.equal(style['--accent-strong'], '#b08f3f')
  // The --mint* aliases are pointed at the chosen accent so existing rules follow.
  assert.equal(style['--mint'], '#c9a756')
  assert.equal(style['--mint-strong'], '#b08f3f')
  assert.ok(style['--accent-dim'])
  assert.ok(style['--accent-glow'])
})

test('applyTheme with a custom hex accent flows through the aliases', () => {
  const style = {}
  const root = {
    setAttribute: () => {},
    style: { setProperty: (name, value) => { style[name] = value } },
  }
  applyTheme('dark', '#123456', root)
  assert.equal(style['--accent'], '#123456')
  assert.equal(style['--mint'], '#123456')
})

test('applyTheme is a no-op without a root element', () => {
  assert.doesNotThrow(() => applyTheme('dark', 'mint', null))
})
