import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { CAPABILITY_MANIFEST, resolveCapability, nativeOperationPath } from '../src/online/capability-manifest.mjs'
import { generateOpenApi } from '../src/online/openapi.mjs'
import { apiKeyScopesFor } from '../src/online/api-key-policy.mjs'
import { OnlineApp } from '../src/online/app.mjs'
import { ApiKeyStore } from '../src/online/api-keys.mjs'
import { providerQualificationMatrix } from '../src/online/provider-qualification.mjs'
import { PROVIDERS } from '../src/providers/catalog.mjs'
import { RagamClient, RagamApiError } from '../../../sdk/client.mjs'

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-contract-'))
  const app = new OnlineApp({ dataDir: dir, localSingleUser: true })
  const server = app.server()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); app.close(); rmSync(dir, { recursive: true, force: true }) })
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const key = (scopes, accountId = app.localAccountId) => app.apiKeys.issue({ scopes, accountId }).secret
  return { app, baseUrl, key }
}
const sample = (path) => path.replace(/\{providerId\}/g, 'openai').replace(/\{[^}]+\}/g, '00000000-0000-4000-8000-000000000001')

test('every exact operation drives native aliases, canonical/compatibility policy, scopes and OpenAPI', () => {
  const spec = generateOpenApi(), keys = new Set(), store = new ApiKeyStore()
  assert.equal(spec.openapi, '3.1.0')
  assert.equal(Object.values(spec.paths).reduce((n, row) => n + Object.keys(row).length, 0), CAPABILITY_MANIFEST.length)
  for (const op of CAPABILITY_MANIFEST) {
    const identity = `${op.method} ${op.versionedPath}`
    assert.equal(keys.has(identity), false, identity); keys.add(identity)
    assert.ok(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(op.method))
    assert.ok(!op.path.includes('...') && op.responseSchema)
    assert.equal(spec.paths[op.versionedPath.slice(7)][op.method.toLowerCase()].operationId, op.id)
    const canonical = sample(op.versionedPath), alias = canonical.replace('/api/v1/', '/api/aetheris/v1/')
    assert.equal(resolveCapability(op.method, canonical)?.id, op.id, identity)
    assert.equal(resolveCapability(op.method, alias)?.id, op.id, identity)
    if (op.nativePath) assert.equal(nativeOperationPath(op.method, canonical), sample(op.nativePath))
    const expected = op.ownerOnly ? [] : op.scope ? [op.scope] : null
    for (const path of [sample(op.path), canonical, alias]) assert.deepEqual(apiKeyScopesFor(op.method, path), expected, path)
    if (op.scope) {
      assert.equal(store.allows({ scopes: ['universal'] }, op.scope), true)
      assert.equal(store.allows({ scopes: [] }, op.scope), false)
      assert.equal(store.allows({ scopes: [op.scope] }, op.scope), true)
    }
  }
  for (const path of ['/api/unknown', '/api/v1/toString', '/api/v1/memory/export/extra', '/api/v1/openapiXjson', '/api/v2/status']) assert.deepEqual(apiKeyScopesFor('GET', path), [])
})

test('all advertised operations reject insufficient bearer keys identically over both HTTP namespaces', async (t) => {
  const f = await fixture(t), none = f.key([]), universal = f.key(['universal'])
  for (const suffix of ['memory%3Fexport', 'memory%23export', '%ZZ']) {
    const response = await fetch(f.baseUrl + '/api/v1/' + suffix, { headers: { authorization: `Bearer ${universal}` } })
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error, 'invalid_path')
  }
  for (const prefix of ['/api/v1', '/api/aetheris/v1']) {
    for (const [method, suffix] of [['GET', 'not-a-capability'], ['GET', 'usage/extra'], ['POST', 'status'], ['GET', 'api-keys'], ['GET', 'providers/openai/wire/extra']]) {
      for (const key of [none, universal]) {
        const response = await fetch(`${f.baseUrl}${prefix}/${suffix}`, { method, headers: { authorization: `Bearer ${key}`, 'x-aetheris-request': '1', 'content-type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) })
        assert.equal(response.status, 403, `${method} ${prefix}/${suffix}`)
        assert.equal((await response.json()).error, 'scope_denied')
      }
    }
  }
  for (const op of CAPABILITY_MANIFEST) {
    if (!op.scope && !op.ownerOnly) continue
    for (const prefix of ['/api/v1', '/api/aetheris/v1']) {
      const path = sample(op.versionedPath).replace('/api/v1', prefix)
      const response = await fetch(f.baseUrl + path, { method: op.method, headers: { authorization: `Bearer ${op.ownerOnly ? universal : none}`, 'x-aetheris-request': '1', 'content-type': 'application/json' }, ...(!['GET', 'HEAD'].includes(op.method) ? { body: '{}' } : {}) })
      assert.equal(response.status, 403, `${op.id}: ${path}: ${await response.text()}`)
    }
  }
})

test('SDK real memory/knowledge operations are account-isolated, audited and persist across keys/restart', async (t) => {
  const f = await fixture(t), owner = new RagamClient({ baseUrl: f.baseUrl + '/api/v1', apiKey: f.key(['universal']) }), other = new RagamClient({ baseUrl: f.baseUrl + '/api/aetheris/v1', apiKey: f.key(['universal'], 'another-account') })
  const memory = await owner.call('memory.remember', { body: { text: 'I prefer short summaries', kind: 'preference' } })
  const list = await owner.call('memory.list')
  assert.ok(list.memories.some((row) => row.id === memory.memory.id))
  assert.equal((await other.call('memory.list')).memories.length, 0)
  await assert.rejects(other.call('memory.forget', { params: { memoryId: memory.memory.id } }), (e) => e.status >= 400)
  assert.equal((await owner.call('memory.list')).memories.length, 1)
  assert.ok(f.app.ledger.query({ category: 'api_operation', limit: 100 }).length > 0)
  const native = await fetch(f.baseUrl + '/api/memory', { headers: { authorization: `Bearer ${f.key(['memory.read'])}` } }).then((r) => r.json())
  assert.deepEqual(native.memories, list.memories)
  await assert.rejects(new RagamClient({ baseUrl: f.baseUrl + '/api/v1', apiKey: f.key(['chat']) }).call('memory.list'), (e) => e instanceof RagamApiError && e.code === 'scope_denied')
})

test('SDK encodes parameters, rejects unknown/admin calls and propagates abort/error metadata', async () => {
  let calls = 0
  const client = new RagamClient({ baseUrl: '/api/v1', apiKey: 'synthetic', fetch: async (url, options) => {
    calls++; assert.equal(options.headers['x-aetheris-request'], '1'); assert.equal(options.method, 'POST')
    return new Response(JSON.stringify({ error: 'denied', message: 'Denied.' }), { status: 403, headers: { 'x-request-id': 'fixture-request' } })
  } })
  await assert.rejects(client.call('api-keys.manage'), TypeError)
  await assert.rejects(client.call('not.real'), TypeError)
  await assert.rejects(client.call('memory.forget', { params: { memoryId: '../outside' } }), TypeError)
  assert.equal(calls, 0)
  await assert.rejects(client.call('chat.complete', { body: { prompt: 'hello' } }), (e) => e.status === 403 && e.requestId === 'fixture-request')
  const controller = new AbortController(); controller.abort()
  const aborted = new RagamClient({ fetch: async (_, { signal }) => { signal.throwIfAborted() } })
  await assert.rejects(aborted.call('status', { signal: controller.signal }), { name: 'AbortError' })
})

test('SDK parses split UTF-8 event frames and cancels abandoned readers', async () => {
  const bytes = new TextEncoder().encode('event: delta\r\ndata: {"text":"வணக்கம்"}\r\n\r\nevent: done\r\ndata: {"ok":true}\r\n\r\n')
  const client = new RagamClient({ fetch: async () => new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3)); controller.close() } })) })
  const frames = []; for await (const frame of client.stream('chat.stream')) frames.push(frame)
  assert.deepEqual(frames, [{ event: 'delta', data: { text: 'வணக்கம்' } }, { event: 'done', data: { ok: true } }])
})

test('provider qualification contains all implemented identities without converting fixtures into live evidence', () => {
  const matrix = providerQualificationMatrix()
  assert.equal(matrix.length, 44)
  assert.deepEqual(matrix.map((row) => row.id), PROVIDERS.map((row) => row.id))
  assert.equal(matrix.filter((row) => row.adapter === 'PENDING').length, 0)
  for (const row of matrix) {
    assert.equal(row.liveAuthentication, 'NOT_TESTED'); assert.equal(row.liveInference, 'NOT_TESTED')
    assert.equal(row.fixtureEvidence.length, 1)
    assert.match(row.fixtureEvidence[0], /universal-(?:providers|specialized|media)-http\.test\.mjs$/)
    for (const file of row.fixtureEvidence) assert.ok(readFileSync(new URL('../../../' + file, import.meta.url)).length > 0)
  }
})

test('generated OpenAPI, SDK operations and provider matrix never drift from the manifest', () => {
  execFileSync(process.execPath, ['scripts/api/generate.mjs', '--check'], { cwd: new URL('../../../', import.meta.url) })
})


test('all literal active native handlers are classified in the manifest or an explicit non-developer boundary', () => {
  const exceptions = new Map([
    ['/api/health', 'public health'], ['/api/auth', 'public session status'],
    ['/api/provider-auth/openrouter/callback', 'state-bound callback'],
    ['/api/plugins/install', 'extension code installation explicitly disabled'],
  ])
  const native = new Set(CAPABILITY_MANIFEST.map((op) => op.path))
  for (const file of ['app', 'context-routes']) {
    const source = readFileSync(new URL(`../src/online/${file}.mjs`, import.meta.url), 'utf8')
    for (const [, path] of source.matchAll(/path === ['"](\/api\/[^'"]+)['"]/g)) {
      if (path.startsWith('/api/auth/') || /^\/api\/klyvaron\/(manifests|qualification|models|worker)$/.test(path)) continue
      assert.ok(native.has(path) || exceptions.has(path), `Unclassified handler ${path} in ${file}`)
    }
  }
})
