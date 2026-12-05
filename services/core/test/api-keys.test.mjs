// Developer API key store tests (Directive §14, Phase 9).
//
// API keys authenticate programmatic access. These tests assert that keys are
// issued once and stored only as a hash (the plaintext is never persisted or
// returned again), that verification is exact and fail-closed, that scopes
// gate actions, that revocation works, and that every action is audited.

import test from 'node:test'
import assert from 'node:assert/strict'

import { ApiKeyStore, ApiKeyError, API_KEY_SCOPES } from '../src/online/api-keys.mjs'
import { AuditLedger } from '../src/audit/ledger.mjs'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

function makeStore(options = {}) {
  const ledger = new AuditLedger(':memory:')
  return { ledger, store: new ApiKeyStore({ ledger, ...options }) }
}

test('issue returns a secret once and stores only a hash', () => {
  const { store } = makeStore()
  const issued = store.issue({ label: 'CI', scopes: [API_KEY_SCOPES.CHAT] })
  assert.match(issued.secret, /^ragam_[0-9a-f]{48}$/)
  assert.equal(issued.label, 'CI')

  // The plaintext secret is not stored anywhere reachable.
  const listed = store.list()[0]
  assert.doesNotMatch(JSON.stringify(listed), /ragam_[0-9a-f]{48}/)
  assert.ok(listed.prefix)
  assert.equal(listed.scopes.includes(API_KEY_SCOPES.CHAT), true)
})

test('verify matches the issued secret and rejects others', () => {
  const { store } = makeStore()
  const issued = store.issue({ scopes: [API_KEY_SCOPES.IMAGE] })
  const record = store.verify(issued.secret)
  assert.ok(record)
  assert.equal(record.id, issued.id)

  assert.equal(store.verify('ragam_' + '0'.repeat(48)), null)
  assert.equal(store.verify(''), null)
  assert.equal(store.verify(null), null)
  assert.equal(store.verify(undefined), null)
})

test('scopes gate actions', () => {
  const { store } = makeStore()
  const chatKey = store.issue({ scopes: [API_KEY_SCOPES.CHAT] }).secret
  const imageKey = store.issue({ scopes: [API_KEY_SCOPES.IMAGE] }).secret

  const chatRecord = store.verify(chatKey)
  const imageRecord = store.verify(imageKey)
  assert.equal(store.allows(chatRecord, API_KEY_SCOPES.CHAT), true)
  assert.equal(store.allows(chatRecord, API_KEY_SCOPES.IMAGE), false)
  assert.equal(store.allows(imageRecord, API_KEY_SCOPES.IMAGE), true)
  assert.equal(store.allows(null, API_KEY_SCOPES.CHAT), false)
})

test('revocation makes a key unusable', () => {
  const { store } = makeStore()
  const issued = store.issue({ scopes: [API_KEY_SCOPES.CHAT] })
  assert.equal(store.verify(issued.secret) !== null, true)
  assert.equal(store.revoke(issued.id), true)
  assert.equal(store.verify(issued.secret), null, 'a revoked key no longer verifies')
  assert.equal(store.revoke(issued.id), false, 'revoking twice is a no-op')
  assert.equal(store.revoke('unknown-id'), false)
})

test('unknown scopes are rejected at issue time', () => {
  const { store } = makeStore()
  assert.throws(() => store.issue({ scopes: ['bogus.scope'] }), ApiKeyError)
  // Default scopes apply when none are given.
  const issued = store.issue({ label: 'default' })
  assert.ok(issued.scopes.length >= 1)
})

test('issue, verify and revoke are recorded in the audit ledger', () => {
  const { ledger, store } = makeStore()
  const issued = store.issue({ label: 'audited', scopes: [API_KEY_SCOPES.CHAT] })
  store.verify(issued.secret)
  store.verify('ragam_' + '1'.repeat(48))
  store.revoke(issued.id)

  const events = ledger.query({ category: 'api_key' })
  const actions = events.map((e) => e.action).sort()
  assert.ok(actions.includes('api_key_issue'))
  assert.ok(actions.includes('api_key_verify'))
  assert.ok(actions.includes('api_key_revoke'))
  // A failed verify is audited as failure.
  assert.ok(events.some((e) => e.action === 'api_key_verify' && e.outcome === 'failure'))
})

test('keys are scoped to an account and isolated per store', () => {
  const a = makeStore()
  const b = makeStore()
  const issued = a.store.issue({ accountId: 'acct-1', scopes: [API_KEY_SCOPES.CHAT] })
  assert.equal(a.store.verify(issued.secret)?.accountId, 'acct-1')
  // A different store does not know the key.
  assert.equal(b.store.verify(issued.secret), null)
})

test('API keys are issued, listed and revoked over HTTP as owner', async (t) => {
  const { createServer } = await import('node:http')
  const { mkdtempSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { OnlineApp } = await import('../src/online/app.mjs')

  const dir = mkdtempSync(join(tmpdir(), 'ragam-api-key-routes-'))
  const app = new OnlineApp({ dataDir: dir, ownerEmail: 'owner@example.test', registrationEnabled: true, timeoutMs: 2000 })
  const server = app.server()
  const url = await new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)))
  t.after(() => { server.closeAllConnections(); server.close(() => {}); app.ledger.close() })

  const request = async (method, path, body, { cookie = '', auth = '' } = {}) => {
    const headers = { cookie, 'x-aetheris-request': '1' }
    if (auth) headers.authorization = auth
    if (body) headers['content-type'] = 'application/json'
    const response = await fetch(url + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })
    const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data, headers: response.headers }
  }
  const cookieOf = (response) => response.headers.get('set-cookie').split(';')[0]

  // Owner signs in, then issues a key.
  const reg = await request('POST', '/api/auth/register', { email: 'owner@example.test', password: 'a-long-owner-password' })
  const ownerCookie = cookieOf(reg)
  assert.equal(reg.status, 201)

  const created = await request('POST', '/api/api-keys', { label: 'CI', scopes: ['chat', 'usage.read'] }, { cookie: ownerCookie })
  assert.equal(created.status, 201)
  assert.match(created.data.secret, /^ragam_/)
  const keyId = created.data.id

  // Listing returns the key record but never the secret.
  const listed = await request('GET', '/api/api-keys', null, { cookie: ownerCookie })
  assert.equal(listed.status, 200)
  assert.equal(listed.data.keys.length, 1)
  assert.equal(listed.data.keys[0].id, keyId)
  assert.doesNotMatch(JSON.stringify(listed.data), /ragam_[0-9a-f]{48}/)

  // A member cannot manage keys.
  const memberReg = await request('POST', '/api/auth/register', { email: 'member@example.test', password: 'a-long-member-password' })
  const memberCookie = cookieOf(memberReg)
  const refused = await request('GET', '/api/api-keys', null, { cookie: memberCookie })
  assert.equal(refused.status, 403)

  // The issued key authenticates a request as its owner.
  const viaKey = await request('GET', '/api/api-keys', null, { auth: `Bearer ${created.data.secret}` })
  assert.equal(viaKey.status, 403, 'an API key cannot mint or inspect other credentials')

  // An unknown bearer key is refused.
  const badKey = await request('GET', '/api/usage', null, { auth: 'Bearer ragam_' + '0'.repeat(48) })
  assert.equal(badKey.status, 401)

  // Revoke the key; it stops authenticating.
  const revoked = await request('DELETE', `/api/api-keys/${keyId}`, null, { cookie: ownerCookie })
  assert.equal(revoked.status, 200)
  const afterRevoke = await request('GET', '/api/api-keys', null, { auth: `Bearer ${created.data.secret}` })
  assert.equal(afterRevoke.status, 401)
})


test('hashed API keys survive store restart and revocation is persisted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-api-key-persistence-'))
  const filePath = join(dir, 'api-keys.json')
  const first = new ApiKeyStore({ filePath })
  const issued = first.issue({ label: 'universal integration', scopes: ['universal'], accountId: 'acct-1' })
  const restarted = new ApiKeyStore({ filePath })
  const record = restarted.verify(issued.secret)
  assert.equal(record?.accountId, 'acct-1')
  assert.equal(restarted.allows(record, API_KEY_SCOPES.CHAT), true)
  assert.equal(restarted.revoke(issued.id), true)
  const afterRevoke = new ApiKeyStore({ filePath })
  assert.equal(afterRevoke.verify(issued.secret), null)
})
