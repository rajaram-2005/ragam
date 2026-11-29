// Theme system — light / dark / system, plus a customizable accent.
//
// Pure logic lives here (not in a .jsx) so the test suite can exercise it:
// the choice of resolved theme and the derivation of accent tokens are real
// behaviour, and getting them wrong would silently mislabel the interface.
//
// The three preferences are:
//   - 'system'  follow the OS preference (prefers-color-scheme)
//   - 'light'   always light
//   - 'dark'    always dark (the default surface the design system was built on)
//
// The accent is a single user-chosen colour. It is expanded into the four
// derived tokens the stylesheet consumes, so the rest of the design system
// never hard-codes a hue.

/** Theme preferences a user can pick. */
export const THEME_MODES = Object.freeze(['system', 'light', 'dark'])

/** The default mode. The design system's native surface is dark. */
export const DEFAULT_THEME_MODE = 'system'

/**
 * Accent presets. Each entry carries a human label and the three colour
 * stops used to build the accent's strong / dim / glow variants. The first
 * is the product default (mint), matching the upstream identity.
 */
export const ACCENT_PRESETS = Object.freeze([
  { id: 'mint', label: 'Mint', base: '#73dfb4', strong: '#4fd0a4', dim: 'rgba(115, 223, 180, 0.14)' },
  { id: 'violet', label: 'Violet', base: '#9484ff', strong: '#7c68ff', dim: 'rgba(148, 132, 255, 0.14)' },
  { id: 'blue', label: 'Blue', base: '#62bde8', strong: '#3aa6da', dim: 'rgba(98, 189, 232, 0.14)' },
  { id: 'gold', label: 'Gold', base: '#c9a756', strong: '#b08f3f', dim: 'rgba(201, 167, 86, 0.14)' },
  { id: 'coral', label: 'Coral', base: '#e98066', strong: '#d96a52', dim: 'rgba(233, 128, 102, 0.14)' },
  { id: 'rose', label: 'Rose', base: '#f06292', strong: '#e04a7c', dim: 'rgba(240, 98, 146, 0.14)' },
])

/** The default accent preset id. */
export const DEFAULT_ACCENT_ID = 'mint'

const THEME_KEY = 'ragam.theme.mode.v1'
const ACCENT_KEY = 'ragam.theme.accent.v1'

/** True when a value is a valid theme mode. */
export function isThemeMode(value) {
  return THEME_MODES.includes(value)
}

/**
 * Resolve a theme preference to the concrete theme the interface should use,
 * given the system's current dark-mode preference.
 *
 * @param {string} preference one of THEME_MODES
 * @param {boolean} systemDark whether the OS prefers dark
 * @returns {'light'|'dark'}
 */
export function resolveTheme(preference, systemDark) {
  if (preference === 'light') return 'light'
  if (preference === 'dark') return 'dark'
  return systemDark ? 'dark' : 'light'
}

/** Read the OS dark-mode preference, safely (absent in non-browser contexts). */
export function systemPrefersDark() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

/** Look up a preset by id, falling back to the default. */
export function accentPreset(id) {
  return ACCENT_PRESETS.find((preset) => preset.id === id) ?? ACCENT_PRESETS[0]
}

/**
 * Expand an accent (a preset id or a raw hex colour) into the four CSS
 * custom properties the stylesheet consumes. A raw hex is used as the base
 * and the strong variant is darkened, the dim variant derived from it.
 *
 * @param {string} accent a preset id or a hex colour
 * @returns {{base, strong, dim, glow}}
 */
export function expandAccent(accent) {
  const preset = ACCENT_PRESETS.find((entry) => entry.id === accent)
  if (preset) return { base: preset.base, strong: preset.strong, dim: preset.dim, glow: preset.dim }
  // A custom hex: derive the strong variant by darkening ~12%, dim by 14% alpha.
  const hex = String(accent ?? '').trim()
  if (/^#([0-9a-f]{6})$/i.test(hex)) {
    const [r, g, b] = hexToRgb(hex)
    const strong = rgbToHex(Math.round(r * 0.82), Math.round(g * 0.82), Math.round(b * 0.82))
    return { base: hex, strong, dim: `rgba(${r}, ${g}, ${b}, 0.14)`, glow: `rgba(${r}, ${g}, ${b}, 0.08)` }
  }
  return expandAccent(DEFAULT_ACCENT_ID)
}

/** Convert a #rrggbb hex to an [r,g,b] triple. */
export function hexToRgb(hex) {
  const value = String(hex).replace('#', '')
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ]
}

/** Convert an [r,g,b] triple to #rrggbb. */
export function rgbToHex(r, g, b) {
  const to = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0')
  return `#${to(r)}${to(g)}${to(b)}`
}

// --- persistence (browser) --------------------------------------------------

/** Safe access to browser storage, or null when unavailable. */
function browserStorage() {
  try { return globalThis.localStorage ?? null } catch { return null }
}

/** Read the persisted theme mode, falling back to the default. */
export function readThemeMode() {
  const storage = browserStorage()
  if (!storage) return DEFAULT_THEME_MODE
  const value = storage.getItem(THEME_KEY)
  return isThemeMode(value) ? value : DEFAULT_THEME_MODE
}

/** Persist a theme mode. */
export function writeThemeMode(mode) {
  if (!isThemeMode(mode)) return
  try { browserStorage()?.setItem(THEME_KEY, mode) } catch { /* storage is optional */ }
}

/** Read the persisted accent (a preset id or a hex). */
export function readAccent() {
  const storage = browserStorage()
  if (!storage) return DEFAULT_ACCENT_ID
  const value = storage.getItem(ACCENT_KEY)
  return value || DEFAULT_ACCENT_ID
}

/** Persist an accent. */
export function writeAccent(accent) {
  if (!accent) return
  try { browserStorage()?.setItem(ACCENT_KEY, accent) } catch { /* storage is optional */ }
}

/**
 * Apply a resolved theme and accent to the document root by setting
 * `data-theme` and the accent custom properties. The accent is written both
 * to the canonical `--accent*` tokens and to the `--mint*` aliases the
 * existing stylesheet consumes, so every rule that used the brand accent
 * follows the user's choice without a rewrite. Pure with respect to its
 * inputs so it is safe to call on every change.
 *
 * @param {'light'|'dark'} theme
 * @param {string} accent a preset id or hex
 * @param {HTMLElement} [root] the element to style (defaults to documentElement)
 */
export function applyTheme(theme, accent, root) {
  const el = root ?? (typeof document !== 'undefined' ? document.documentElement : null)
  if (!el) return
  el.setAttribute('data-theme', theme)
  const tokens = expandAccent(accent)
  el.style.setProperty('--accent', tokens.base)
  el.style.setProperty('--accent-strong', tokens.strong)
  el.style.setProperty('--accent-dim', tokens.dim)
  el.style.setProperty('--accent-glow', tokens.glow)
  // Aliases: the stylesheet's primary/ok accents read --mint*; point them at
  // the chosen accent so a custom colour flows through every rule.
  el.style.setProperty('--mint', tokens.base)
  el.style.setProperty('--mint-strong', tokens.strong)
  el.style.setProperty('--mint-dim', tokens.dim)
  el.style.setProperty('--mint-glow', tokens.glow)
}
