// Public contact address and UI preferences only. Never store a bot token here.
const KEY = 'ragam.private-workspace-options.v1'
export const DEFAULT_OWNER_TELEGRAM_USERNAME = 'ramkpraja05'
export function telegramUsername(value) {
  if (typeof value !== 'string') throw Error('Enter a public Telegram username, not a URL or bot token.')
  const username = value.trim().replace(/^@/, '')
  if (!username) return ''
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username)) throw Error('Use a public Telegram username: 5–32 letters, digits or underscores, starting with a letter. Do not enter bot tokens.')
  return username
}
export function telegramContactHref(value) {
  try { const username = telegramUsername(value); return username ? `https://t.me/${username}` : null } catch { return null }
}
export function normalizeWorkspaceOptions(value = {}) {
  return { telegram: telegramUsername(value?.telegram ?? ''), companyEnabled: value?.companyEnabled === true }
}
export function readWorkspaceOptions(storage, publicUsername = import.meta.env?.VITE_RAGAM_OWNER_TELEGRAM_USERNAME ?? DEFAULT_OWNER_TELEGRAM_USERNAME) {
  const fallback = { telegram: '', companyEnabled: false }
  try { fallback.telegram = telegramUsername(publicUsername) } catch { /* Invalid build setting fails closed. */ }
  try {
    const saved = (storage ?? globalThis.localStorage)?.getItem(KEY)
    return saved === null || saved === undefined ? fallback : normalizeWorkspaceOptions(JSON.parse(saved))
  } catch { return fallback }
}
export function writeWorkspaceOptions(value, storage = globalThis.localStorage) {
  const next = normalizeWorkspaceOptions(value)
  if (!storage) throw Error('Browser storage is unavailable. Workspace preferences were not saved.')
  storage.setItem(KEY, JSON.stringify(next))
  return next
}
