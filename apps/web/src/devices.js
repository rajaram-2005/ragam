// Owner + connected-device identity for the personal self-host workspace.
//
// The web UI is a personal self-host workspace: `account` (from /api/status) is
// the owner, and there is no account-login API. This module derives a stable
// owner identity and a per-installation device identity, and anchors the owner
// to the Universal API key (identification ONLY — never the secret, never
// billing) so ChatArea can present "the owner and their connected devices" as
// chat peers.
//
// No network calls, no new endpoints, and no credentials are handled here.

const DEVICE_ID_KEY = 'ragam.device-id.v1'
const UNIVERSAL_SCOPE = 'universal'

function browserStorage() {
  try { return globalThis.localStorage ?? null } catch { return null }
}

function fallbackUuid() {
  // RFC4122 v4 without crypto.randomUUID.
  let s = ''
  for (let i = 0; i < 16; i++) s += Math.floor(Math.random() * 256).toString(16).padStart(2, '0')
  const variant = ((parseInt(s[16], 16) & 0x3) | 0x8).toString(16)
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-${variant}${s.slice(17, 20)}-${s.slice(20, 32)}`
}

function newDeviceId() {
  const c = globalThis.crypto
  const uuid = c && typeof c.randomUUID === 'function' ? c.randomUUID() : fallbackUuid()
  return `device-${uuid}`
}

/** Stable per-installation device id, persisted in local storage. */
export function getDeviceId(storage = browserStorage()) {
  const store = storage ?? browserStorage()
  if (!store) return null
  try {
    const existing = store.getItem(DEVICE_ID_KEY)
    if (existing && typeof existing === 'string' && existing.length > 0) return existing
    const id = newDeviceId()
    store.setItem(DEVICE_ID_KEY, id)
    return id
  } catch {
    return null
  }
}

/** Normalize the workspace account into a stable owner identity, or null. */
export function deriveOwner(account) {
  if (!account || typeof account !== 'object') return null
  const id = typeof account.id === 'string' ? account.id : ''
  if (!id) return null
  return {
    id,
    role: typeof account.role === 'string' && account.role ? account.role : 'owner',
    mode: typeof account.mode === 'string' && account.mode ? account.mode : 'local',
    label: typeof account.label === 'string' && account.label ? account.label : 'Owner',
  }
}

/** The owner's Universal API key (identification only); returns {id,prefix,label} or null. */
export function findUniversalKey(apiKeys) {
  if (!Array.isArray(apiKeys)) return null
  const key = apiKeys.find(
    (k) => k && Array.isArray(k.scopes) && k.scopes.includes(UNIVERSAL_SCOPE) && !k.revokedAt,
  )
  if (!key) return null
  return {
    id: typeof key.id === 'string' ? key.id : '',
    prefix: typeof key.prefix === 'string' ? key.prefix : '',
    label: typeof key.label === 'string' ? key.label : '',
  }
}

/**
 * Build the owner presence used by ChatArea: the owner, this device, the
 * Universal API key (identification), and the list of chat peers (owner + the
 * connected devices known to this installation). Live cross-device transport is
 * out of scope here (no new endpoints); this is the local-first identity scaffold.
 */
export function buildOwnerPresence({ account, apiKeys, storage } = {}) {
  const owner = deriveOwner(account)
  if (!owner) return null
  const deviceId = getDeviceId(storage)
  const universalKey = findUniversalKey(apiKeys)
  const ownerPeer = {
    id: `owner:${owner.id}`,
    kind: 'owner',
    label: owner.label || 'Owner',
    subtitle: `${owner.role} · ${owner.mode}`,
    isSelf: false,
  }
  const devicePeer = deviceId
    ? { id: `device:${deviceId}`, kind: 'device', label: 'This device', subtitle: deviceId, isSelf: true }
    : null
  const peers = [ownerPeer, ...(devicePeer ? [devicePeer] : [])]
  return { owner, device: devicePeer, universalKey, peers }
}
