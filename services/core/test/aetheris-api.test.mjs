import test from 'node:test'
import assert from 'node:assert/strict'
import { createAetherisApi, AetherisApiError, AETHERIS_API_VERSION } from '../src/online/aetheris-api.mjs'
import { PROVIDERS } from '../src/providers/catalog.mjs'
import { AuditLedger } from '../src/audit/ledger.mjs'
import { ApiKeyStore } from '../src/online/api-keys.mjs'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('Aetheris API exposes a versioned provider catalogue without credentials', () => {
  const api = createAetherisApi()
  const result = api.dispatch({ method: 'GET', path: 'providers', session: { accountId: 'acct-test' } })
  assert.equal(result.api, 'aetheris')
  assert.equal(result.version, AETHERIS_API_VERSION)
  assert.equal(result.providers.length, PROVIDERS.length)
  assert.ok(result.providers.every((item) => !Object.hasOwn(item, 'apiKey') && !Object.hasOwn(item, 'secret')))
})

test('provider detail reports adapter and live qualification independently', () => {
  const api = createAetherisApi()
  const openai = api.dispatch({ method: 'GET', path: 'providers/openai', session: { accountId: 'acct-test' } })
  assert.equal(openai.id, 'openai')
  assert.equal(openai.adapterImplemented, true)
  assert.equal(openai.qualification, 'pending')
})

test('pending provider wire is refused rather than silently substituted', () => {
  const api = createAetherisApi()
  assert.throws(() => api.inspectWire('diffusers'), (error) =>
    error instanceof AetherisApiError && error.code === 'provider_not_found' && error.status === 404)
})

test('authentication, methods and unknown endpoints fail closed', () => {
  const api = createAetherisApi()
  assert.throws(() => api.dispatch({ path: 'providers' }), (error) => error.status === 401)
  assert.throws(() => api.dispatch({ method: 'POST', path: 'providers', session: {} }), (error) => error.status === 405)
  assert.throws(() => api.dispatch({ path: 'unknown', session: {} }), (error) => error.status === 404)
})

test('provider filters operate over the existing catalogue', () => {
  const api = createAetherisApi()
  assert.ok(api.listProviders({ category: 'media' }).every((item) => item.category === 'media'))
  assert.ok(api.listProviders({ search: 'anthropic' }).some((item) => item.id === 'anthropic'))
})

test('Aetheris API reads are audited', () => {
  const ledger = new AuditLedger(':memory:')
  const api = createAetherisApi({ ledger })
  api.dispatch({ path: 'providers', session: { accountId: 'acct-test' } })
  assert.ok(ledger.query({ category: 'aetheris_api' }).some((event) => event.action === 'providers_list'))
  ledger.close()
})

test('HTTP mounts Aetheris provider discovery behind the existing authenticated session', async (t) => {
  const { OnlineApp, fixtureAccount } = await import('./helpers/account-session.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-universal-api-'))
  const app = new OnlineApp({ dataDir: dir, ownerEmail: 'owner@example.test', registrationEnabled: true, timeoutMs: 2000 })
  const server = app.server()
  const url = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
  t.after(() => { server.closeAllConnections(); server.close(() => {}); app.ledger.close() })
  const issued = app.apiKeys.issue({ scopes: ['universal'], accountId: 'acct-owner' })
  const restricted = app.apiKeys.issue({ scopes: ['chat'], accountId: 'acct-owner' })
  const denied = await fetch(url + '/api/aetheris/v1/models', { headers: { 'x-aetheris-request': '1', authorization: `Bearer ${restricted.secret}` } })
  assert.equal(denied.status, 403)
  const response = await fetch(url + '/api/aetheris/v1/providers', {
    headers: { 'x-aetheris-request': '1', authorization: `Bearer ${issued.secret}` },
  })
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.api, 'ragam')
  assert.equal(payload.brand, 'aetheris')
  assert.ok(payload.providers.length > 0)
  const models = await fetch(url + '/api/aetheris/v1/models', { headers: { 'x-aetheris-request': '1', authorization: `Bearer ${issued.secret}` } })
  assert.equal(models.status, 200)
  assert.ok(Array.isArray((await models.json()).models))
})


test('universal Ragam API key grants supported Aetheris-compatible scopes', () => {
  const store = new ApiKeyStore()
  const issued = store.issue({ scopes: ['universal'] })
  const record = store.verify(issued.secret)
  for (const scope of ['chat', 'image', 'video', 'audio', 'usage.read', 'provider.read', 'model.read']) {
    assert.equal(store.allows(record, scope), true, `universal scope should grant ${scope}`)
  }
})
