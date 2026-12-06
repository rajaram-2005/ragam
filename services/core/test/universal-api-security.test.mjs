import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ApiKeyStore } from '../src/online/api-keys.mjs'
import { OnlineApp } from '../src/online/app.mjs'
import { apiKeyScopesFor } from '../src/online/api-key-policy.mjs'
import { CAPABILITY_MANIFEST, CAPABILITY_MANIFEST_VERSION, capabilityReport, getCapability, listCapabilities } from '../src/online/capability-manifest.mjs'

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-universal-security-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function fixture(t) {
  const app = new OnlineApp({ dataDir: temporary(t), localSingleUser: true })
  const server = app.server()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); app.close() })
  const request = async (path, key, body, method = body === undefined ? 'GET' : 'POST') => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, 'x-aetheris-request': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    return { status: response.status, data: await response.json() }
  }
  const issue = (scopes) => app.apiKeys.issue({ accountId: app.localAccountId, scopes }).secret
  return { app, request, issue }
}

test('persistent keys are hash-only, account-scoped and roll back failed writes', (t) => {
  const dir = temporary(t), filePath = join(dir, 'api-keys.json')
  const store = new ApiKeyStore({ filePath })
  const issued = store.issue({ scopes: ['universal'], accountId: 'owner' })
  assert.equal(statSync(filePath).mode & 0o777, 0o600)
  assert.equal(readFileSync(filePath, 'utf8').includes(issued.secret), false)
  assert.equal(store.get(issued.id, 'other'), null)
  assert.equal(Object.hasOwn(store.get(issued.id, 'owner'), 'hash'), false)
  store.list()[0].scopes.push('not-a-scope')
  assert.deepEqual(store.get(issued.id, 'owner').scopes, ['universal'])
  assert.equal(store.allows(store.verify(issued.secret), 'not-a-scope'), false)
  const blocked = join(dir, 'blocked')
  writeFileSync(blocked, 'not a directory')
  store.filePath = join(blocked, 'keys.json')
  assert.throws(() => store.revoke(issued.id))
  assert.ok(store.verify(issued.secret), 'failed revocation is not reported as durable')
  assert.throws(() => store.issue({ scopes: ['chat'] }))
  assert.equal(store.count(), 1)
  const restarted = new ApiKeyStore({ filePath })
  assert.ok(restarted.verify(issued.secret))
  restarted.revoke(issued.id)
  assert.equal(new ApiKeyStore({ filePath }).verify(issued.secret), null)
})

test('malformed persisted key records fail closed without resetting the store', (t) => {
  const filePath = join(temporary(t), 'keys.json')
  const store = new ApiKeyStore({ filePath })
  store.issue({ accountId: 'owner' })
  const valid = JSON.parse(readFileSync(filePath, 'utf8'))
  for (const patch of [{ label: {} }, { accountId: {} }, { createdAt: -1 }, { scopes: ['unknown'] }, { prefix: 'unsafe' }]) {
    const payload = JSON.stringify({ ...valid, keys: [{ ...valid.keys[0], ...patch }] })
    writeFileSync(filePath, payload)
    assert.throws(() => new ApiKeyStore({ filePath }), { code: 'api_key_store_invalid' })
    assert.equal(readFileSync(filePath, 'utf8'), payload)
  }
  assert.throws(() => store.issue({ scopes: 'universal' }), { code: 'invalid_scope' })
})

test('capability manifest scope declarations agree with the central route authorization policy', () => {
  const paired = CAPABILITY_MANIFEST.filter((item) => item.path.startsWith('/api/') && !item.ownerOnly && item.scope && item.scope.includes('|') === false && item.method !== 'ANY')
  for (const item of paired) {
    // The policy is evaluated on the native operation route. Null is reserved
    // for explicitly public readiness or routes dispatched by the versioned API.
    const expected = apiKeyScopesFor(item.method, item.path)
    if (expected !== null && expected.length > 0) {
      assert.ok(expected.includes(item.scope) || (item.scope === 'chat.write' && expected.includes('chat.write')), item.id)
    }
  }
  for (const item of CAPABILITY_MANIFEST.filter((entry) => entry.ownerOnly)) {
    assert.deepEqual(apiKeyScopesFor(item.method, item.path.replace(/\{[^}]+\}|\{\.\.\.\}/g, '')), [], item.id)
  }
})

test('scope policy denies unknown and administrative routes even to universal bearers', () => {
  for (const path of ['/api/api-keys', '/api/auth/password', '/api/provider-auth/catalog', '/api/unknown']) {
    assert.deepEqual(apiKeyScopesFor('GET', path), [])
  }
  assert.deepEqual(apiKeyScopesFor('PUT', '/api/providers/openai'), [])
  assert.deepEqual(apiKeyScopesFor('POST', '/api/knowledge/search'), ['knowledge.read'])
  assert.deepEqual(apiKeyScopesFor('POST', '/api/knowledge/ingest'), ['knowledge.write'])
})

test('canonical and compatibility APIs share scope checks without local-owner fallback', async (t) => {
  const f = await fixture(t), models = f.issue(['model.read']), chat = f.issue(['chat.write']), universal = f.issue(['universal'])
  for (const prefix of ['/api/v1', '/api/aetheris/v1']) {
    assert.equal((await f.request(`${prefix}/providers`, models)).status, 200)
    assert.equal((await f.request(`${prefix}/providers/openai/wire`, models)).status, 200)
    assert.equal((await f.request(`${prefix}/providers`, chat)).status, 403)
    assert.equal((await f.request(`${prefix}/usage`, chat)).status, 403)
    assert.equal((await f.request(`${prefix}/status`, chat)).data.version, 'v1')
    assert.equal((await f.request(`${prefix}/usage/extra`, universal)).status, 403)
  }
  assert.equal((await f.request('/api/usage', 'invalid')).status, 401)
  const unbound = f.app.apiKeys.issue({ scopes: ['universal'] }).secret
  assert.equal((await f.request('/api/usage', unbound)).status, 401)
  for (const path of ['/api/api-keys', '/api/api-keys/', '/api/%61pi-keys', '/api/provider-auth/catalog']) {
    assert.equal((await f.request(path, universal)).status, 403, path)
  }
  assert.equal((await f.request('/api/providers/active', universal, { id: 'openai' }, 'PUT')).status, 403)
  assert.equal((await f.request('/api/knowledge/documents', chat)).status, 403)
  assert.equal((await f.request('/api/memory', chat)).status, 403)
  assert.equal((await f.request('/api/image/generate', chat, { prompt: 'a tree' })).status, 403)
})

test('media bearer keys cannot cross modality boundaries using another route prefix', async (t) => {
  const f = await fixture(t), universal = f.issue(['universal']), image = f.issue(['image.write'])
  const video = await f.request('/api/v1/video/generate', universal, { prompt: 'a red house', model: 'klyvaron-lite-video', frames: 2, fps: 2 })
  assert.equal(video.status, 202, JSON.stringify(video.data))
  assert.equal((await f.request(`/api/image/jobs/${video.data.id}`, image)).status, 404)
  assert.equal((await f.request(`/api/media/jobs/${video.data.id}`, image)).status, 403)
  assert.equal((await f.request(`/api/aetheris/v1/video/jobs/${video.data.id}`, universal)).status, 200)
})


test('capability manifest is versioned, unique and documents real guarded operations', () => {
  assert.equal(CAPABILITY_MANIFEST_VERSION, '1.0.0')
  const ids = CAPABILITY_MANIFEST.map((item) => item.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const item of CAPABILITY_MANIFEST) {
    assert.ok(item.id && item.method && item.path && item.modality)
    assert.ok(['implemented', 'implemented_owner_only', 'unsupported', 'experimental'].includes(item.availability))
    if (item.ownerOnly) {
      assert.equal(item.auth, 'interactive_owner')
      assert.equal(item.scope, null)
    } else if (item.scope) {
      assert.ok(item.scope.split('|').every((scope) => scope.length > 0))
    }
  }
  assert.equal(getCapability('not.real'), null)
  assert.equal(getCapability('provider.oauth').ownerOnly, true)
  assert.equal(getCapability('providers.connection.configure').ownerOnly, true)
  assert.equal(getCapability('providers.connection.remove').ownerOnly, true)
  assert.equal(getCapability('providers.connection.read').ownerOnly, false)
  assert.equal(listCapabilities({ includeOwnerOnly: false }).some((item) => item.ownerOnly), false)
  const report = capabilityReport()
  const byAvailability = Object.fromEntries(
    ['implemented', 'implemented_owner_only', 'experimental', 'unsupported'].map((status) => [
      status, CAPABILITY_MANIFEST.filter((item) => item.availability === status).length,
    ]),
  )
  assert.equal(report.count, CAPABILITY_MANIFEST.length)
  assert.deepEqual(report.byAvailability, byAvailability)
  assert.equal(report.publiclyCallable, byAvailability.implemented)
  assert.equal(report.ownerOnly, CAPABILITY_MANIFEST.filter((item) => item.ownerOnly).length)
  assert.equal(report.implemented, byAvailability.implemented + byAvailability.implemented_owner_only)
  assert.equal(report.experimental, byAvailability.experimental)
  assert.equal(report.unsupported, byAvailability.unsupported)
  assert.equal(report.count, report.implemented + report.experimental + report.unsupported)
})

test('capability discovery is identical through canonical and Aetheris compatibility prefixes', async (t) => {
  const f = await fixture(t), universal = f.issue(['universal']), chat = f.issue(['chat.write'])
  const canonical = await f.request('/api/v1/capabilities', universal)
  const compatibility = await f.request('/api/aetheris/v1/capabilities', universal)
  assert.equal(canonical.status, 200)
  assert.equal(compatibility.status, 200)
  assert.deepEqual(compatibility.data, canonical.data)
  assert.equal(canonical.data.manifestVersion, CAPABILITY_MANIFEST_VERSION)
  assert.ok(canonical.data.capabilities.some((item) => item.id === 'chat.stream' && item.streaming))
  assert.ok(canonical.data.capabilities.some((item) => item.id === 'video.generate' && item.job))
  assert.ok(canonical.data.capabilities.some((item) => item.id === 'api-keys.manage' && item.ownerOnly))
  assert.equal((await f.request('/api/v1/capabilities', chat)).status, 200)
  assert.equal((await f.request('/api/v1/capabilities', 'invalid')).status, 401)
})
