export function normaliseContactPhone(value) {
  if (typeof value !== 'string' || !/^\+?[1-9][0-9]{7,14}$/.test(value.trim())) throw new Error('Enter an international number with country code: 8–15 digits, optionally prefixed by +.')
  return value.trim().replace(/^\+/, '')
}
export function safeWhatsAppContact(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.origin === 'https://wa.me' && url.href === value && /^\/[1-9][0-9]{7,14}$/.test(url.pathname) && !url.username && !url.password && !url.search && !url.hash ? value : null
  } catch { return null }
}
