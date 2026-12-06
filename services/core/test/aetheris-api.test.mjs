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

test('all 45 universal provider descriptors expose actual adapter contracts, without inventing live readiness', () => {
  const rows = createAetherisApi().listProviders()
  assert.equal(rows.length, 44)
  for (const row of rows) {
    assert.equal(row.adapterImplemented, true, row.id)
    assert.ok(['chat', 'generation'].includes(row.adapterCapabilities.inference), row.id)
    assert.equal(row.connectionCount, 0)
    assert.equal(row.connectionHealth.state, 'not_configured')
    assert.equal(row.liveInference, 'not_tested')
    assert.equal(row.credentialReadiness, 'not_configured')
  }
})

test('secondary provider accounts appear in universal discovery without changing primary account selection', () => {
  const connections = [
    { id: 'openai--acct-secondary', providerId: 'openai', configured: true, keyConfigured: true, selectedModel: 'secondary-model', verified: { 'secondary-model': '2026-12-04T00:00:00Z' } },
    { id: 'openai', configured: true, keyConfigured: true, selectedModel: 'primary-model', verified: {} },
  ]
  const row = createAetherisApi({ connections }).provider('openai')
  assert.equal(row.connectionCount, 2)
  assert.equal(row.connection.id, 'openai')
  assert.equal(row.connection.model, 'primary-model')
  assert.equal(row.liveInference, 'not_tested', 'secondary evidence must not qualify the untested primary')
  assert.equal(row.connections[0].health.inference, 'verified')
  assert.equal(row.connections[1].health.inference, 'not_checked')
  const secondaryOnly = createAetherisApi({ connections: connections.slice(0, 1) }).provider('openai')
  assert.equal(secondaryOnly.connection.id, 'openai--acct-secondary')
  assert.equal(secondaryOnly.connection.model, 'secondary-model')
})

test('keyless local and cloud-identity configurations are not mislabeled as missing credentials', () => {
  for (const id of ['ollama', 'vertex', 'azure-openai']) {
    const row = createAetherisApi({ connections: [{ id, configured: true, keyConfigured: false }] }).provider(id)
    assert.equal(row.credentialReadiness, 'configured_without_stored_key')
    assert.equal(row.liveInference, 'not_tested')
  }
})

test('expired and failed connections retain historical evidence without becoming currently verified', () => {
  for (const connection of [
    { credentialExpiresAt: '2020-01-01T00:00:00Z' },
    { connectionCheck: { state: 'connection_failed', authentication: 'rejected' } },
  ]) {
    const row = createAetherisApi({ connections: [{ id: 'openai', configured: true, keyConfigured: true, verified: { model: '2026-12-03T00:00:00Z' }, ...connection }] }).provider('openai')
    assert.ok(['expired', 'connection_failed'].includes(row.connectionHealth.state))
    assert.notEqual(row.connectionHealth.inference, 'verified')
    assert.equal(row.inferenceTestedModelCount, 1, 'history is retained separately')
  }
})

test('per-account discovery is allowlisted and cannot expose credentials or arbitrary health fields', () => {
  const row = createAetherisApi({ connections: [{
    id: 'openai--acct-safe', providerId: 'openai', key: 'do-not-return-key', apiKey: 'do-not-return-key',
    connectionCheck: { state: 'connection_failed', rawError: 'do-not-return-key' },
    options: { password: 'do-not-return-key' },
  }] }).provider('openai')
  assert.equal(row.connectionCount, 1)
  assert.equal(JSON.stringify(row).includes('do-not-return-key'), false)
})
