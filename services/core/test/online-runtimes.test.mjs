// Ollama and llama.cpp reach the online entry through the shared provider transport.
//
// Every fixture here is synthetic: a loopback server that speaks the OpenAI-compatible
// `/v1/models` and `/v1/chat/completions` routes, which is what both runtimes expose. No
// real Ollama, llama.cpp or provider is contacted, and no completion is invented by the
// product -- the fixture returns a fixed string and says so.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OnlineApp, fixtureAccount } from './helpers/account-session.mjs'
import { OnlineStore } from '../src/online/store.mjs'
import { RUNTIMES, runtimeFor } from '../src/online/gateway.mjs'

const listen = (s) => new Promise((done) => s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${s.address().port}`)))
const close = (s) => new Promise((done) => { s.closeAllConnections(); s.close(done) })

/** A synthetic runtime. `calls` records what the product actually sent it. */
async function runtime(t, { models = ['local-a', 'local-b'] } = {}) {
  const f = { calls: [], stream: false }
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null
    f.calls.push({ path: req.url, method: req.method, body, authorization: req.headers.authorization ?? null })
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: models.map((id) => ({ id })) }))
    if (body?.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(`data: ${JSON.stringify({ model: body.model, choices: [{ delta: { content: 'Synthetic runtime reply.' } }] })}\n\n`)
      return res.end('data: [DONE]\n\n')
    }
    return res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: 'Synthetic runtime reply.' } }] }))
  })
  f.base = await listen(server)
  f.v1 = `${f.base}/v1`
  t.after(() => close(server))
  return f
}

async function fixture(t, { trustedOrigins = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-runtime-test-'))
  const f = {}
  f.app = new OnlineApp({ dataDir: dir, trustedOrigins, timeoutMs: 2000 })
  const server = f.app.server(); f.url = await listen(server)
  f.request = async (method, path, body, opts = {}) => {
    const response = await fetch(f.url + path, { method, headers: { cookie: opts.cookie ?? f.cookie ?? '', ...(body ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data, headers: response.headers }
  }
  f.login = async (email = 'owner@example.test') => {
    let r = await fixtureAccount(f.app, { email, password: 'a-long-owner-password' })

    f.cookie = r.headers.get('set-cookie').split(';')[0]; return r
  }
  f.dir = dir
  f.restart = () => { f.app.close(); f.app = new OnlineApp({ dataDir: dir, trustedOrigins, timeoutMs: 2000 }) }
  t.after(async () => { await close(server); f.app.close(); rmSync(dir, { recursive: true, force: true }) })
  return f
}

const chat = (f, extra = {}) => ({ prompt: 'ordinary question', model: 'local-a', authorization: { confirmed: true, providerRevision: f.app.store.state.revision }, ...extra })

test('the runtime family is closed: unknown ids and pending adapters are refused, not defaulted', () => {
  // The two built-in chat runtimes remain keyless by default. LiteLLM is no longer a runtime.
  assert.deepEqual(Object.keys(RUNTIMES).sort(), ['llamacpp', 'ollama'])
  assert.throws(() => runtimeFor('litellm'), (error) => error.code === 'invalid_runtime')
  assert.equal(runtimeFor('ollama').keyRequired, false)
  assert.equal(runtimeFor('llamacpp').keyRequired, false)

  // A catalogue provider whose wire this transport speaks is a connection, with the vendor's key
  // requirement.
  assert.equal(runtimeFor('openai').keyRequired, true)
  assert.equal(runtimeFor('vllm').keyRequired, false)
  assert.equal(runtimeFor('vllm').wire, 'vllm_chat')
  assert.equal(runtimeFor('custom-work').label, 'Custom OpenAI-compatible endpoint')

  // Native wires are connections too, and the wire travels with the runtime record.
  assert.equal(runtimeFor('anthropic').wire, 'anthropic_messages')
  assert.equal(runtimeFor('gemini').wire, 'gemini_generate')
  assert.equal(runtimeFor('anthropic').keyRequired, true)
  // The newer native wires travel with their credential kind, so the settings form and the
  // connector agree on what must be pasted.
  assert.equal(runtimeFor('cohere').wire, 'cohere_chat')
  assert.equal(runtimeFor('azure-openai').wire, 'azure_openai')
  assert.equal(runtimeFor('azure-openai').credential, 'api_key')
  assert.equal(runtimeFor('vertex').wire, 'gcp_vertex')
  assert.equal(runtimeFor('vertex').credential, 'service_account')
  assert.equal(runtimeFor('bedrock').wire, 'aws_bedrock')
  assert.equal(runtimeFor('bedrock').credential, 'aws_credentials')

  // Chat runtime selection remains a small, explicit runtime family. Image and Video adapters
  // are separate modality connections resolved from the same catalogue, not Chat runtimes.
  for (const id of ['comfyui', 'openai-images', 'gemini-images', 'fal', 'veo', 'runway', 'fal-video']) {
    const adapter = runtimeFor(id)
    assert.ok(adapter.wire, id)
  }
  assert.throws(() => runtimeFor('diffusers'), (error) => error.code === 'invalid_runtime')
  // And anything the catalogue does not know is still refused rather than defaulted.
  assert.throws(() => runtimeFor('not-a-provider'), (e) => e.code === 'invalid_runtime')
  assert.throws(() => runtimeFor('__proto__'), (e) => e.code === 'invalid_runtime')
  assert.throws(() => runtimeFor('Bad Id'), (e) => e.code === 'invalid_runtime')
})

test('an Ollama connection is saved with no key, lists its models and chats without sending credentials', async (t) => {
  const up = await runtime(t)
  const f = await fixture(t, { trustedOrigins: [up.base] }); await f.login()
  const saved = await f.request('PUT', '/api/providers/ollama', { baseUrl: up.v1 })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.equal(saved.data.kind, 'ollama'); assert.equal(saved.data.name, 'Ollama')
  assert.equal(saved.data.keyConfigured, false); assert.equal(saved.data.configured, true)
  assert.equal(saved.data.keyRequired, false)

  const probed = await f.request('POST', '/api/providers/ollama/test', {})
  assert.equal(probed.status, 200); assert.deepEqual(probed.data.models, ['local-a', 'local-b'])
  assert.equal(up.calls.at(-1).path, '/v1/models')
  assert.equal(up.calls.at(-1).authorization, null, 'no key stored means no Authorization header')

  const reply = await f.request('POST', '/api/chat', chat(f))
  assert.equal(reply.status, 200, JSON.stringify(reply.data))
  assert.equal(reply.data.provider, 'Ollama'); assert.equal(reply.data.sentExternally, true)
  assert.equal(up.calls.at(-1).path, '/v1/chat/completions')
  assert.equal(up.calls.at(-1).authorization, null)
})

test('a llama.cpp server with --api-key receives the stored key, which is encrypted and never returned', async (t) => {
  const up = await runtime(t)
  const f = await fixture(t, { trustedOrigins: [up.base] }); await f.login()
  const saved = await f.request('PUT', '/api/providers/llamacpp', { baseUrl: up.v1, apiKey: 'synthetic-llamacpp-key' })
  assert.equal(saved.status, 200); assert.equal(saved.data.name, 'llama.cpp server'); assert.equal(saved.data.keyConfigured, true)
  assert.ok(!JSON.stringify(saved.data).includes('synthetic-llamacpp-key'))
  assert.ok(!readFileSync(join(f.dir, 'provider.json'), 'utf8').includes('synthetic-llamacpp-key'))
  await f.request('POST', '/api/providers/llamacpp/test', {})
  assert.equal(up.calls.at(-1).authorization, 'Bearer synthetic-llamacpp-key')
})

test('a loopback runtime is refused without an exact trusted origin, and nothing is stored', async (t) => {
  const up = await runtime(t)
  for (const trustedOrigins of [[], ['http://localhost:11434']]) {
    const f = await fixture(t, { trustedOrigins }); await f.login()
    const refused = await f.request('PUT', '/api/providers/ollama', { baseUrl: up.v1 })
    assert.equal(refused.status, 400); assert.equal(refused.data.error, 'endpoint_blocked')
    assert.match(refused.data.message, /trusted origin/)
    const state = (await f.request('GET', '/api/providers')).data
    assert.equal(state.baseUrl, ''); assert.equal(state.configured, false)
    assert.equal(up.calls.length, 0, 'nothing was contacted')
  }
})

test('switching runtime or endpoint never forwards the stored key to the new destination', async (t) => {
  const up = await runtime(t)
  const other = await runtime(t)
  const f = await fixture(t, { trustedOrigins: [up.base, other.base] }); await f.login()
  await f.request('PUT', '/api/providers/llamacpp', { baseUrl: up.v1, apiKey: 'synthetic-llamacpp-key' })

  // Same runtime and endpoint, no key supplied: the key is kept, because it is the same recipient.
  const same = await f.request('PUT', '/api/providers/llamacpp', { baseUrl: up.v1 })
  assert.equal(same.status, 200); assert.equal(same.data.keyConfigured, true)

  // Same endpoint, different runtime: the key is not carried, and an Ollama connection needs none.
  const switched = await f.request('PUT', '/api/providers/ollama', { baseUrl: up.v1 })
  assert.equal(switched.status, 200); assert.equal(switched.data.keyConfigured, false)
  await f.request('POST', '/api/providers/ollama/test', {})
  assert.equal(up.calls.at(-1).authorization, null, 'the llama.cpp key did not follow the connection')

  // A different endpoint for the same runtime is a new recipient too.
  await f.request('PUT', '/api/providers/llamacpp', { baseUrl: up.v1, apiKey: 'synthetic-llamacpp-key' })
  const moved = await f.request('PUT', '/api/providers/llamacpp', { baseUrl: other.v1 })
  assert.equal(moved.status, 200); assert.equal(moved.data.keyConfigured, false)
  assert.equal(other.calls.length, 0)
})

test('LiteLLM is rejected and an unsaved provider route cannot act on another connection', async (t) => {
  const up = await runtime(t)
  const f = await fixture(t, { trustedOrigins: [up.base] }); await f.login()
  const removed = await f.request('PUT', '/api/providers/litellm', { baseUrl: up.v1, apiKey: 'synthetic-removed-key' })
  assert.equal(removed.status, 400); assert.equal(removed.data.error, 'invalid_runtime')
  await f.request('PUT', '/api/providers/ollama', { baseUrl: up.v1 })
  const missing = await f.request('POST', '/api/providers/openai/test', {})
  assert.equal(missing.status, 404); assert.equal(missing.data.error, 'provider_not_found')
  assert.equal(up.calls.filter((c) => c.path.endsWith('/models')).length, 0, 'an unsaved connection contacts nothing')
  const removeMissing = await f.request('DELETE', '/api/providers/llamacpp', {})
  assert.equal(removeMissing.status, 404); assert.equal(f.app.store.state.baseUrl, up.v1)
})

test('an unknown runtime path is not a route, and members cannot change the connection', async (t) => {
  const up = await runtime(t)
  const f = await fixture(t, { trustedOrigins: [up.base] }); await f.login()
  // A catalogue id is a route; an invented one is not, and says which rule it broke.
  const invented = await f.request('PUT', '/api/providers/not-a-provider', { baseUrl: up.v1 })
  assert.equal(invented.status, 400); assert.equal(invented.data.error, 'invalid_runtime')
  assert.equal(f.app.store.connections.length, 0)
  await f.request('PUT', '/api/providers/ollama', { baseUrl: up.v1 })
  await f.request('POST', '/api/auth/logout', {})
  await f.login('member@example.test')
  assert.equal((await f.request('PUT', '/api/providers/llamacpp', { baseUrl: up.v1, apiKey: 'x' })).status, 403)
  assert.equal((await f.request('DELETE', '/api/providers/ollama', {})).status, 403)
  assert.equal(f.app.store.kind(), 'ollama')
})

test('the active runtime survives restart and legacy LiteLLM state is discarded', async (t) => {
  const up = await runtime(t)
  const f = await fixture(t, { trustedOrigins: [up.base] }); await f.login()
  await f.request('PUT', '/api/providers/ollama', { baseUrl: up.v1 })
  f.restart()
  assert.equal(f.app.store.public().kind, 'ollama'); assert.equal(f.app.store.public().configured, true)

  // A legacy LiteLLM record is intentionally discarded during the schema migration.
  const { writeFileSync } = await import('node:fs')
  writeFileSync(join(f.dir, 'provider.json'), JSON.stringify({
    kind: 'litellm', baseUrl: 'https://old-gateway.example/v1', key: 'sealed-old-key', models: ['old'], selectedModel: 'old', verified: {}, revision: 3,
  }))
  f.restart()
  assert.equal(f.app.store.kind(), null); assert.equal(f.app.store.public().configured, false)
  assert.throws(() => f.app.store.config(), (e) => e.code === 'provider_not_configured')
  const migratedFile = readFileSync(join(f.dir, 'provider.json'), 'utf8')
  assert.doesNotMatch(migratedFile, /litellm|old-gateway|sealed-old-key/)
})

test('schema 5 migration preserves modality-specific media connections and selections', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'provider-store-media-migration-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const seed = new OnlineStore(dir)
  const chatKey = seed.seal('synthetic-chat-secret')
  const imageKey = seed.seal('synthetic-image-secret')
  const videoKey = seed.seal('synthetic-video-secret')
  seed.close()
  writeFileSync(join(dir, 'provider.json'), JSON.stringify({
    schema: 4, revision: 9, active: 'openai',
    activeByModality: { image: 'openai-images', video: 'runway' },
    connections: {
      openai: { baseUrl: 'https://api.openai.com/v1', key: chatKey, models: ['gpt-4.1'] },
      'openai-images': { baseUrl: 'https://api.openai.com/v1', key: imageKey, models: ['gpt-image-1'] },
      runway: { baseUrl: 'https://api.runwayml.com', key: videoKey, models: ['gen4.5'] },
    },
  }))
  const restored = new OnlineStore(dir)
  assert.equal(restored.active, 'openai')
  assert.deepEqual(restored.public().activeByModality, { image: 'openai-images', video: 'runway' })
  assert.deepEqual(restored.public().connections.map((connection) => connection.id).sort(), ['openai', 'openai-images', 'runway'])
  assert.equal(restored.config('openai-images').apiKey, 'synthetic-image-secret')
  assert.equal(restored.config('runway').apiKey, 'synthetic-video-secret')
  assert.equal(restored.config('openai').apiKey, 'synthetic-chat-secret')
  restored.close()
})

test('readiness and model listings name the active runtime and stay unverified until inference is observed', async (t) => {
  const up = await runtime(t)
  const f = await fixture(t, { trustedOrigins: [up.base] }); await f.login()
  await f.request('PUT', '/api/providers/ollama', { baseUrl: up.v1 })
  await f.request('POST', '/api/providers/ollama/test', {})
  const ready = f.app.readiness()
  assert.equal(ready.provider.kind, 'ollama'); assert.equal(ready.provider.name, 'Ollama')
  assert.equal(ready.provider.location, 'local')
  assert.equal(ready.provider.execution, 'on_device_model_runtime')
  assert.equal(ready.status, 'configured'); assert.equal(ready.capabilities.chat, true)
  const models = (await f.request('GET', '/api/models')).data.models
  assert.ok(models.every((m) => m.provider === 'ollama' && m.location === 'local' && m.execution === 'on_device_model_runtime' && m.availability === 'listed_unverified'))
  await f.request('PUT', '/api/models/selection', { model: 'local-a' })
  await f.request('POST', '/api/chat', chat(f))
  assert.equal(f.app.store.state.verified['local-a'] !== undefined, true)
})

test('streaming works through a local runtime with the same completion requirement', async (t) => {
  const up = await runtime(t)
  const f = await fixture(t, { trustedOrigins: [up.base] }); await f.login()
  await f.request('PUT', '/api/providers/ollama', { baseUrl: up.v1 })
  assert.equal((await f.request('POST', '/api/providers/ollama/test', {})).status, 200)
  const r = await f.request('POST', '/api/chat/stream', chat(f))
  assert.equal(r.status, 200); assert.match(r.data, /event: delta/); assert.match(r.data, /event: done/)
  assert.equal(up.calls.at(-1).body.stream, true)
})
