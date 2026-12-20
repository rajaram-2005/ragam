import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getDeviceId,
  deriveOwner,
  findUniversalKey,
  buildOwnerPresence,
} from '../src/devices.js'

function fakeStorage(map = new Map()) {
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

const OWNER_ACCOUNT = { id: 'acct-owner-1', role: 'owner', mode: 'local', label: 'Local workspace' }
const UNIVERSAL_KEY = { id: 'k1', label: 'u', scopes: ['universal'], prefix: 'ragam_ab12cd34', revokedAt: null }

test('deriveOwner normalizes a workspace account', () => {
  const owner = deriveOwner(OWNER_ACCOUNT)
  assert.equal(owner.id, 'acct-owner-1')
  assert.equal(owner.role, 'owner')
  assert.equal(owner.mode, 'local')
  assert.equal(owner.label, 'Local workspace')
})

test('deriveOwner falls back and rejects missing id', () => {
  assert.equal(deriveOwner(null), null)
  assert.equal(deriveOwner({}), null)
  assert.deepEqual(deriveOwner({ id: 'x' }), { id: 'x', role: 'owner', mode: 'local', label: 'Owner' })
})

test('findUniversalKey returns the unrevoked universal key only', () => {
  assert.deepEqual(findUniversalKey([{ id: 'a', scopes: ['chat'], prefix: 'ragam_11111111', revokedAt: null }]), null)
  assert.deepEqual(findUniversalKey([{ ...UNIVERSAL_KEY, revokedAt: Date.now() }]), null)
  const found = findUniversalKey([{ id: 'other', scopes: ['chat'], prefix: 'ragam_00000000', revokedAt: null }, UNIVERSAL_KEY])
  assert.equal(found.prefix, 'ragam_ab12cd34')
})

test('getDeviceId is stable per storage and persists', () => {
  const storage = fakeStorage()
  const a = getDeviceId(storage)
  assert.match(a, /^device-/)
  const b = getDeviceId(storage)
  assert.equal(a, b)
  // A fresh storage object backed by the same map keeps the id.
  const c = getDeviceId(fakeStorage(new Map([['ragam.device-id.v1', a]])))
  assert.equal(c, a)
})

test('getDeviceId returns null when storage is unavailable', () => {
  assert.equal(getDeviceId(null), null)
})

test('buildOwnerPresence lists owner and this device as peers', () => {
  const storage = fakeStorage()
  const presence = buildOwnerPresence({ account: OWNER_ACCOUNT, apiKeys: [UNIVERSAL_KEY], storage })
  assert.ok(presence)
  assert.equal(presence.owner.id, 'acct-owner-1')
  assert.equal(presence.universalKey.prefix, 'ragam_ab12cd34')
  assert.equal(presence.peers.length, 2)
  const kinds = presence.peers.map((p) => p.kind).sort()
  assert.deepEqual(kinds, ['device', 'owner'])
  assert.equal(presence.device.isSelf, true)
  assert.equal(presence.peers[0].isSelf, false) // owner peer is not self
})

test('buildOwnerPresence tolerates no universal key and no device', () => {
  const presence = buildOwnerPresence({ account: OWNER_ACCOUNT, apiKeys: [] })
  assert.equal(presence.universalKey, null)
  // device is null only when storage is unavailable (here localStorage absent in node)
  const peerKinds = presence.peers.map((p) => p.kind)
  assert.ok(peerKinds.includes('owner'))
})

test('buildOwnerPresence returns null without an account', () => {
  assert.equal(buildOwnerPresence({ account: null }), null)
})
