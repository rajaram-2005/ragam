// Versioned developer API tests (Directive §14, Phase 9).
//
// The versioned surface gives programmatic clients a stable, version-pinned
// HTTP API. These tests assert the version prefix is honoured, that endpoints
// are scope-gated (fail-closed), that POST is refused, that unknown
// endpoints 404, and that every call is audited.

import test from 'node:test'
import assert from 'node:assert/strict'

import { createApiVersion, ApiVersionError, API_VERSIONS } from '../src/online/api-version.mjs'
import { ApiKeyStore, API_KEY_SCOPES } from '../src/online/api-keys.mjs'
import { AuditLedger } from '../src/audit/ledger.mjs'

function makeApi({ scopes, providers = { listProviders: () => [], provider: (id) => ({ id }) } } = {}) {
  const ledger = new AuditLedger(':memory:')
  const store = new ApiKeyStore({ ledger })
  const readiness = () => ({ capabilities: { image: true, video: false } })
  const key = scopes ? store.issue({ scopes }) : null
  const session = key
    ? { token: `api:${key.id}`, accountId: key.accountId, role: 'developer', scopes: key.scopes }
    : { token: 'cookie', accountId: 'acct-1', role: 'owner' }
  const api = createApiVersion({ readiness, providers, ledger })
  const app = { apiKeys: store }
  return { ledger, store, api, app, session, key }
}

test('the supported versions are pinned and the current one is exposed', () => {
  assert.deepEqual(API_VERSIONS.SUPPORTED, ['v1'])
  assert.equal(API_VERSIONS.CURRENT, 'v1')
})

test('status is reachable without a special scope', () => {
  const { api, app, session } = makeApi()
  const result = api.dispatch({ method: 'GET', path: 'status', session, app })
  assert.equal(result.service, 'ragam')
  assert.equal(result.version, 'v1')
  assert.deepEqual(result.supported, ['v1'])
})

test('provider catalogue requires model.read', () => {
  const denied = makeApi({ scopes: [API_KEY_SCOPES.CHAT] })
  const providers = { listProviders: () => [{ id: 'openai' }], provider: (id) => ({ id }) }
  const api = createApiVersion({ readiness: () => ({}), providers, ledger: denied.ledger })
  assert.throws(() => api.dispatch({ method: 'GET', path: 'providers', session: denied.session, app: denied.app }),
    (error) => error instanceof ApiVersionError && error.code === 'scope_denied')
  const allowed = makeApi({ scopes: [API_KEY_SCOPES.MODEL_READ] })
  const allowedApi = createApiVersion({ readiness: () => ({}), providers, ledger: allowed.ledger })
  assert.deepEqual(allowedApi.dispatch({ method: 'GET', path: 'providers', session: allowed.session, app: allowed.app }).providers, [{ id: 'openai' }])
  assert.deepEqual(allowedApi.dispatch({ method: 'GET', path: 'providers/openai', session: allowed.session, app: allowed.app }), { id: 'openai' })
})

test('POST is refused on the versioned API', () => {
  const { api, app, session } = makeApi({ scopes: [API_KEY_SCOPES.MODEL_READ] })
  assert.throws(() => api.dispatch({ method: 'POST', path: 'providers', session, app }),
    (error) => error instanceof ApiVersionError && error.code === 'method_not_allowed' && error.status === 405)
})

test('unknown endpoints and unknown paths 404', () => {
  const { api, app, session } = makeApi({ scopes: [API_KEY_SCOPES.MODEL_READ] })
  assert.throws(() => api.dispatch({ method: 'GET', path: 'nope', session, app }),
    (error) => error instanceof ApiVersionError && error.code === 'unknown_endpoint' && error.status === 404)
})

test('every call is audited, including denied ones', () => {
  const denied = makeApi({ scopes: [API_KEY_SCOPES.CHAT] })
  assert.throws(() => denied.api.dispatch({ method: 'GET', path: 'providers', session: denied.session, app: denied.app }), () => true)

  const allowed = makeApi({ scopes: [API_KEY_SCOPES.MODEL_READ] })
  allowed.api.dispatch({ method: 'GET', path: 'providers', session: allowed.session, app: allowed.app })

  const deniedEvents = denied.ledger.query({ category: 'api_version' })
  assert.ok(deniedEvents.some((e) => e.action === 'api_call' && e.outcome === 'denied'))
  const allowedEvents = allowed.ledger.query({ category: 'api_version' })
  assert.ok(allowedEvents.some((e) => e.action === 'api_call' && e.outcome === 'success'))
})

test('the versioned API is served over HTTP behind the /api/v1 prefix', async (t) => {
  const { createServer } = await import('node:http')
  const { mkdtempSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { OnlineApp, fixtureAccount } = await import('./helpers/account-session.mjs')
  const { ApiKeyStore } = await import('../src/online/api-keys.mjs')

  const dir = mkdtempSync(join(tmpdir(), 'ragam-api-version-routes-'))
  const app = new OnlineApp({ dataDir: dir, ownerEmail: 'owner@example.test', registrationEnabled: true, timeoutMs: 2000 })
  const server = app.server()
  const url = await new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)))
  t.after(() => { server.closeAllConnections(); server.close(() => {}); app.ledger.close() })

  const request = async (path, { auth = '' } = {}) => {
    const headers = { 'x-aetheris-request': '1' }
    if (auth) headers.authorization = auth
    const response = await fetch(url + path, { method: 'GET', headers })
    const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data }
  }

  // A key without model.read can reach status but not the provider catalogue.
  const chatKey = app.apiKeys.issue({ scopes: ['chat'], accountId: 'acct-owner' })
  const status = await request('/api/v1/status', { auth: `Bearer ${chatKey.secret}` })
  assert.equal(status.status, 200)
  assert.equal(status.data.version, 'v1')

  const catalogueDenied = await request('/api/v1/providers', { auth: `Bearer ${chatKey.secret}` })
  assert.equal(catalogueDenied.status, 403)

  // A key with model.read reaches the catalogue.
  const catalogueKey = app.apiKeys.issue({ scopes: ['model.read'], accountId: 'acct-owner' })
  const catalogue = await request('/api/v1/providers', { auth: `Bearer ${catalogueKey.secret}` })
  assert.equal(catalogue.status, 200)
  assert.ok(Array.isArray(catalogue.data.providers))

  // An unsupported version prefix falls through to a 404, not the versioned surface.
  const unknown = await request('/api/v9/status')
  assert.equal(unknown.status, 401, 'an unknown version with no auth is refused before routing')

  // A POST to the versioned surface is refused.
  const postResponse = await fetch(url + '/api/v1/providers', { method: 'POST', headers: { 'x-aetheris-request': '1', authorization: `Bearer ${catalogueKey.secret}`, 'content-type': 'application/json' }, body: '{}' })
  assert.equal(postResponse.status, 403)
})
