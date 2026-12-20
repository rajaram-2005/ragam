// Owner-scoped local chat transcript between the owner and their connected
// devices. Stored only in the browser's local storage, text-only (binary
// attachments are never persisted, matching chat-draft.js policy). This is the
// local-first foundation; live cross-device transport would ride the existing
// local-network/remote-server mechanism and is NOT added here (no new endpoints).

import { getDeviceId } from './devices.js'

const STORAGE_PREFIX = 'ragam.owner-chat.v1'
const MAX_MESSAGES = 500
const MAX_TEXT = 4000

function browserStorage() {
  try { return globalThis.localStorage ?? null } catch { return null }
}

function normalizeId(value) {
  return String(value ?? '').replace(/[^a-zA-Z0-9._@:-]/g, '_').slice(0, 80)
}

function storageKey(ownerId, peerId) {
  return `${STORAGE_PREFIX}:${normalizeId(ownerId)}:${normalizeId(peerId)}`
}

function isValidMessage(m) {
  return m && typeof m === 'object' && typeof m.id === 'string' && typeof m.text === 'string' && typeof m.ts === 'number'
}

function readRaw(ownerId, peerId, storage) {
  const store = storage ?? browserStorage()
  if (!store || !ownerId || !peerId) return []
  try {
    const raw = store.getItem(storageKey(ownerId, peerId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isValidMessage) : []
  } catch {
    return []
  }
}

/** Read the full owner-scoped thread for a peer. Returns [] when empty/unavailable. */
export function readThread({ ownerId, peerId, storage } = {}) {
  return readRaw(ownerId, peerId, storage)
}

function newMessageId() {
  const c = globalThis.crypto
  const rand = c && typeof c.randomUUID === 'function' ? c.randomUUID() : String(Math.random()).slice(2)
  return `m_${Date.now().toString(36)}_${rand}`
}

/**
 * Append a text message to the owner-scoped thread. Text-only; attachments are
 * intentionally NOT accepted. Returns the stored message, or null when it could
 * not be stored (missing ids, empty text, or storage blocked).
 */
export function appendMessage({ ownerId, peerId, text, storage, deviceId, fromLabel } = {}) {
  const store = storage ?? browserStorage()
  if (!store || !ownerId || !peerId) return null
  const trimmed = typeof text === 'string' ? text.trim().slice(0, MAX_TEXT) : ''
  if (!trimmed) return null
  const did = deviceId ?? getDeviceId(storage) ?? 'unknown'
  const message = {
    id: newMessageId(),
    fromDeviceId: did,
    fromLabel: typeof fromLabel === 'string' && fromLabel ? fromLabel.slice(0, 80) : did,
    text: trimmed,
    ts: Date.now(),
  }
  const thread = readRaw(ownerId, peerId, storage)
  thread.push(message)
  const bounded = thread.slice(-MAX_MESSAGES)
  try {
    store.setItem(storageKey(ownerId, peerId), JSON.stringify(bounded))
    return message
  } catch {
    return null
  }
}

/** Remove the owner-scoped thread for a peer. Safe when missing/blocked. */
export function clearThread({ ownerId, peerId, storage } = {}) {
  const store = storage ?? browserStorage()
  if (!store || !ownerId || !peerId) return false
  try {
    store.removeItem(storageKey(ownerId, peerId))
    return true
  } catch {
    return false
  }
}
