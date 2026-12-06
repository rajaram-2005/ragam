// Host validation for the private personal workspace listener. No networking patches.
import { isIP } from 'node:net'

export function isLoopback(host) {
  const value = String(host ?? '').toLowerCase().replace(/^\[|\]$/g, '')
  return value === 'localhost' || value === '::1' || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(value) && isIP(value) === 4
}
