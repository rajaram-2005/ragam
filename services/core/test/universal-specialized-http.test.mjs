// Specialized Chat cohort: production app/gateway over loopback fixtures only.
// Generated RSA/IAM credentials are synthetic and never leave these HTTP peers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { generateKeyPairSync, verify } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OnlineApp } from '../src/online/app.mjs'
import { PROVIDERS } from '../src/providers/catalog.mjs'
import { wireFor } from '../src/providers/wires/index.mjs'
import { normalizeWireError } from '../src/providers/errors.mjs'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' })
const API_KEY = 'synthetic-specialized-key', TOKEN = 'synthetic-vertex-access-token'
const AWS = { accessKeyId: 'AKIDEXAMPLE0000000000', secretAccessKey: 'synthetic-secret-access-key-000000000000', sessionToken: 'synthetic-session-token', region: 'us-east-1' }
const SPECS = [
  { id: 'anthropic', base: '/v1', model: 'claude-fixture', list: ['/v1/models'], chat: '/v1/messages', stream: '/v1/messages' },
  { id: 'gemini', base: '/v1beta', model: 'gemini-fixture', list: ['/v1beta/models'], chat: '/v1beta/models/gemini-fixture:generateContent', stream: '/v1beta/models/gemini-fixture:streamGenerateContent?alt=sse' },
  { id: 'cohere', base: '', model: 'command-fixture', list: ['/v1/models?page_size=100', '/v1/models?page_size=100&page_token=next-fixture'], chat: '/v2/chat', stream: '/v2/chat' },
  { id: 'azure-openai', base: '', model: 'azure-deployment-fixture', list: ['/openai/v1/models'], chat: '/openai/v1/chat/completions', stream: '/openai/v1/chat/completions' },
  { id: 'vertex', base: '', model: 'gemini-fixture', list: ['/v1beta1/publishers/google/models?pageSize=100'], chat: '/v1/projects/demo-project/locations/us-central1/publishers/google/models/gemini-fixture:generateContent', stream: '/v1/projects/demo-project/locations/us-central1/publishers/google/models/gemini-fixture:streamGenerateContent?alt=sse' },
  { id: 'bedrock', base: '', model: 'fixture.model-v1', list: ['/foundation-models', '/inference-profiles'], chat: '/model/fixture.model-v1/converse', stream: '/model/fixture.model-v1/converse' },
]
const answer = 'Specialized fixture answer.'
const listen = s => new Promise(resolve => s.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${s.address().port}`)))
const close = s => new Promise(resolve => { s.closeAllConnections(); s.close(resolve) })

async function fixture(t, spec) {
  const calls = [], dir = mkdtempSync(join(tmpdir(), 'ragam-specialized-universal-'))
  const f = { mode: 'ok' }
  const peer = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    const body = raw && req.headers['content-type']?.includes('json') ? JSON.parse(raw) : raw
    calls.push({ path: req.url, method: req.method, headers: req.headers, body, raw })
    const json = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
    if (spec.id === 'vertex' && req.url === '/oauth/token') return json({ access_token: TOKEN, expires_in: 3600 })
    if (req.method === 'GET' && spec.list.includes(req.url)) {
      if (spec.id === 'anthropic' || spec.id === 'azure-openai') return json({ data: [{ id: spec.model }] })
      if (spec.id === 'gemini') return json({ models: [{ name: `models/${spec.model}`, supportedGenerationMethods: ['generateContent'] }] })
      if (spec.id === 'cohere') return json({ models: [{ name: spec.model }], ...(req.url.includes('page_token') ? {} : { next_page_token: 'next-fixture' }) })
      if (spec.id === 'vertex') return json({ publisherModels: [{ name: `publishers/google/models/${spec.model}` }] })
      return json(req.url === '/foundation-models' ? { modelSummaries: [{ modelId: spec.model, outputModalities: ['TEXT'], inferenceTypesSupported: ['ON_DEMAND'] }] } : { inferenceProfileSummaries: [] })
    }
    if (req.method !== 'POST' || ![spec.chat, spec.stream].includes(req.url)) return json({ error: { code: 'unexpected_fixture_path' } }, 404)
    if (f.mode === 'hang') {
      res.writeHead(200, { 'content-type': 'application/json' }); res.flushHeaders()
      res.on('close', () => f.hangClosed?.())
      f.hangStarted?.()
      return
    }
    if (f.mode === 'quota') return json({ error: { code: 'insufficient_quota', message: 'private-vendor-error-echo' } }, 429)
    if (f.mode === 'auth') return json({ error: { message: 'private-vendor-error-echo' } }, 401)
    if (f.mode === 'rate') return json({ error: { type: 'rate_limit_error', message: 'private-vendor-error-echo' } }, 429)
    if (f.mode === 'invalid') return json({ unexpected: 'private-vendor-error-echo' })
    const isStream = body?.stream || req.url.includes('streamGenerateContent')
    if (isStream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const frame = value => res.write(`data: ${JSON.stringify(value)}\n\n`)
      if (spec.id === 'anthropic') {
        frame({ type: 'message_start', message: { model: spec.model, usage: { input_tokens: 2 } } })
        frame({ type: 'content_block_delta', delta: { type: 'text_delta', text: answer } })
        if (f.mode !== 'truncated') { frame({ type: 'message_delta', usage: { output_tokens: 3 } }); frame({ type: 'message_stop' }) }
      } else if (spec.id === 'cohere') {
        frame({ type: 'message-start', delta: { message: { model: spec.model } } })
        frame({ type: 'content-delta', delta: { message: { content: { text: answer } } } })
        if (f.mode !== 'truncated') frame({ type: 'message-end', delta: { usage: { tokens: { input_tokens: 2, output_tokens: 3 } } } })
      } else if (spec.id === 'azure-openai') {
        frame({ model: spec.model, choices: [{ delta: { content: answer } }] })
        if (f.mode !== 'truncated') { frame({ choices: [], usage: { prompt_tokens: 2, completion_tokens: 3 } }); res.write('data: [DONE]\n\n') }
      } else {
        frame({ modelVersion: spec.model, candidates: [{ content: { parts: [{ text: answer }] }, ...(f.mode !== 'truncated' ? { finishReason: 'STOP' } : {}) }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3 } })
      }
      return res.end()
    }
    if (spec.id === 'anthropic') return json({ model: spec.model, content: [{ type: 'text', text: answer }], usage: { input_tokens: 2, output_tokens: 3 } })
    if (spec.id === 'gemini' || spec.id === 'vertex') return json({ modelVersion: spec.model, candidates: [{ content: { parts: [{ text: answer }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3 } })
    if (spec.id === 'cohere') return json({ model: spec.model, message: { content: [{ type: 'text', text: answer }] }, usage: { tokens: { input_tokens: 2, output_tokens: 3 } } })
    if (spec.id === 'bedrock') return json({ output: { message: { content: [{ text: answer }] } }, usage: { inputTokens: 2, outputTokens: 3 }, stopReason: 'end_turn' })
    return json({ model: spec.model, choices: [{ message: { content: answer } }], usage: { prompt_tokens: 2, completion_tokens: 3 } })
  })
  const peerUrl = await listen(peer)
  const credential = spec.id === 'vertex' ? JSON.stringify({ type: 'service_account', project_id: 'demo-project', client_email: 'fixture@demo-project.iam.gserviceaccount.com', private_key: pem, token_uri: `${peerUrl}/oauth/token`, location: 'us-central1' }) : spec.id === 'bedrock' ? JSON.stringify(AWS) : API_KEY
  const app = new OnlineApp({ dataDir: dir, localSingleUser: true, trustedOrigins: [peerUrl], timeoutMs: 2000 })
  const server = app.server(), baseUrl = await listen(server)
  t.after(async () => { await close(server); await close(peer); app.close(); rmSync(dir, { recursive: true, force: true }) })
  const key = app.apiKeys.issue({ scopes: ['universal'], accountId: app.localAccountId }).secret
  const limited = app.apiKeys.issue({ scopes: ['model.read'], accountId: app.localAccountId }).secret
  const request = async (method, path, body, token = null, signal = undefined) => {
    const response = await fetch(baseUrl + path, { method, signal, headers: { 'x-aetheris-request': '1', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const raw = await response.text(); let data
    try { data = JSON.parse(raw) } catch { data = raw }
    return { status: response.status, data }
  }
  const saved = await request('PUT', `/api/providers/${spec.id}`, { baseUrl: peerUrl + spec.base, apiKey: credential })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.equal(calls.length, 0, 'saving does not contact the provider')
  assert.equal((await request('POST', `/api/providers/${spec.id}/test`, {})).status, 200)
  assert.deepEqual(calls.filter(c => c.method === 'GET').map(c => c.path), spec.list)
  assert.equal((await request('PUT', '/api/models/selection', { model: spec.model })).status, 200)
  const input = async () => ({ prompt: 'Say hello.', model: spec.model, localOnly: false, authorization: { confirmed: true, providerRevision: (await request('GET', '/api/providers')).data.revision } })
  return Object.assign(f, { calls, dir, peerUrl, credential, request, key, limited, input })
}

function assertAuthentication(spec, call) {
  if (spec.id === 'anthropic') { assert.equal(call.headers['x-api-key'], API_KEY); assert.equal(call.headers['anthropic-version'], '2023-06-01'); assert.equal(call.headers.authorization, undefined) }
  else if (spec.id === 'gemini') { assert.equal(call.headers['x-goog-api-key'], API_KEY); assert.equal(call.headers.authorization, undefined) }
  else if (spec.id === 'azure-openai') { assert.equal(call.headers['api-key'], API_KEY); assert.equal(call.headers.authorization, undefined) }
  else if (spec.id === 'vertex') { assert.equal(call.headers.authorization, `Bearer ${TOKEN}`); assert.equal(call.raw.includes('PRIVATE KEY'), false) }
  else if (spec.id === 'bedrock') {
    assert.match(call.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE0000000000\/\d{8}\/us-east-1\/bedrock\/aws4_request, SignedHeaders=.*Signature=[a-f0-9]{64}$/)
    assert.equal(call.headers['x-amz-security-token'], AWS.sessionToken)
    assert.equal(call.raw.includes(AWS.secretAccessKey), false)
  } else assert.equal(call.headers.authorization, `Bearer ${API_KEY}`)
}

// Guard the combined cohorts against catalogue drift, not just a hardcoded count.
test('specialized universal HTTP cohort is exactly the six native Chat wires', () => {
  const expected = PROVIDERS.filter(p => (wireFor(p.wire).modality ?? 'chat') === 'chat' && p.status === 'ready' && !['ollama', 'llamacpp'].includes(p.id)).map(p => p.id).sort()
  assert.deepEqual(SPECS.map(s => s.id).sort(), expected)
})

for (const spec of SPECS) {
  test(`specialized universal HTTP: ${spec.id} both namespaces, native auth, model, streaming and failures`, async t => {
    const f = await fixture(t, spec)
    const persisted = readFileSync(join(f.dir, 'provider.json'), 'utf8')
    for (const secret of [API_KEY, TOKEN, pem, AWS.secretAccessKey, AWS.sessionToken]) assert.equal(persisted.includes(secret), false)
    for (const call of f.calls.filter(c => c.method === 'GET')) assertAuthentication(spec, call)
    if (spec.id === 'vertex') {
      const exchange = f.calls.find(c => c.path === '/oauth/token')
      const form = new URLSearchParams(exchange.raw), jwt = form.get('assertion').split('.')
      assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer')
      assert.equal(verify('RSA-SHA256', Buffer.from(jwt.slice(0, 2).join('.')), publicKey, Buffer.from(jwt[2], 'base64url')), true)
      const claims = JSON.parse(Buffer.from(jwt[1], 'base64url'))
      assert.equal(claims.aud, `${f.peerUrl}/oauth/token`)
      assert.equal(claims.iss, 'fixture@demo-project.iam.gserviceaccount.com')
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/cloud-platform')
      assert.equal(claims.exp - claims.iat, 3600)
    }
    for (const prefix of ['/api/v1', '/api/aetheris/v1']) {
      const detail = await f.request('GET', `${prefix}/providers/${spec.id}`, null, f.key)
      assert.equal(detail.status, 200)
      assert.equal(detail.data.connection.model, spec.model)
      assert.equal(detail.data.adapterCapabilities.cancellation, true)
      assert.equal(detail.data.adapterCapabilities.streaming, spec.id !== 'bedrock', 'native SSE vs buffered Bedrock must be accurately advertised')
      for (const secret of [API_KEY, TOKEN, pem, AWS.secretAccessKey, AWS.sessionToken]) assert.equal(JSON.stringify(detail.data).includes(secret), false)
      const input = await f.input(), before = f.calls.length
      assert.equal((await f.request('POST', `${prefix}/chat`, input, f.limited)).status, 403)
      assert.equal((await f.request('POST', `${prefix}/chat`, { ...input, authorization: { confirmed: false } }, f.key)).status, 403)
      assert.equal(f.calls.length, before)
      const reply = await f.request('POST', `${prefix}/chat`, input, f.key)
      assert.equal(reply.status, 200, JSON.stringify(reply.data))
      assert.equal(reply.data.text, answer)
      assert.deepEqual(reply.data.usage, { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 })
      assert.equal(reply.data.providerModel, spec.model)
      assert.equal(f.calls.at(-1).path, spec.chat)
      assertAuthentication(spec, f.calls.at(-1))
      const body = f.calls.at(-1).body
      if (['gemini', 'vertex'].includes(spec.id)) { assert.ok(body.contents?.length); assert.equal(body.model, undefined) }
      else if (spec.id === 'bedrock') { assert.ok(body.inferenceConfig); assert.ok(body.messages[0].content[0].text) }
      else assert.equal(body.model, spec.model)
      const streamed = await f.request('POST', `${prefix}/chat/stream`, await f.input(), f.key)
      assert.equal(streamed.status, 200, JSON.stringify(streamed.data))
      assert.match(streamed.data, /Specialized fixture answer/)
      assert.match(streamed.data, /event: done/)
      const completed = JSON.parse(streamed.data.split('\n\n').find(frame => frame.startsWith('event: done\n')).split('\n').find(line => line.startsWith('data: ')).slice(6))
      assert.deepEqual(completed.usage, { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 })
      assert.equal(completed.providerModel, spec.model)
      assert.equal(f.calls.at(-1).path, spec.stream)
      if (spec.id === 'bedrock') { assert.doesNotMatch(streamed.data, /event: delta/); assert.equal(f.calls.at(-1).body.stream, undefined) }
      assertAuthentication(spec, f.calls.at(-1))
      if (spec.id !== 'bedrock') {
        f.mode = 'truncated'
        const interrupted = await f.request('POST', `${prefix}/chat/stream`, await f.input(), f.key)
        assert.equal(interrupted.status, 200)
        assert.match(interrupted.data, /event: error/)
        assert.match(interrupted.data, /provider_interrupted/)
        assert.doesNotMatch(interrupted.data, /event: done/)
        f.mode = 'ok'
      }
      for (const [mode, code] of [['auth', 'provider_auth_failed'], ['rate', 'provider_rate_limited'], ['quota', 'provider_quota_exhausted'], ['invalid', 'invalid_completion']]) {
        f.mode = mode
        const input = await f.input(), before = f.calls.length
        const failed = await f.request('POST', `${prefix}/chat`, input, f.key)
        assert.equal(failed.status, 502, JSON.stringify(failed.data))
        assert.equal(failed.data.error, code)
        assert.equal(JSON.stringify(failed.data).includes('private-vendor-error-echo'), false)
        assert.equal(f.calls.length, before + 1, 'no retry, model substitution or cross-provider fallback')
      }
      f.mode = 'ok'
    }
    f.mode = 'hang'
    const started = Promise.withResolvers(), closed = Promise.withResolvers()
    f.hangStarted = started.resolve; f.hangClosed = closed.resolve
    const controller = new AbortController(), input = await f.input(), before = f.calls.length
    const pending = f.request('POST', '/api/v1/chat', input, f.key, controller.signal)
    const cancelled = assert.rejects(pending, error => error.name === 'AbortError')
    await within(started.promise)
    controller.abort()
    await cancelled
    await within(closed.promise)
    assert.equal(f.calls.length, before + 1, 'client abort tears down the selected provider request without fallback')
    assert.equal(persisted.includes('-----BEGIN PRIVATE KEY-----'), false)
    if (spec.id === 'vertex') assert.equal(f.calls.filter(c => c.path === '/oauth/token').length, 1, 'short-lived token cache, not private-key transfer per inference')
  })
}

async function within(promise) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Fixture cancellation deadline exceeded.')), 3000) })]) }
  finally { clearTimeout(timer) }
}

test('native wire errors use explicit bounded types for exhausted quota, not ambiguous resource exhaustion or raw messages', () => {
  for (const payload of [
    { error: { code: 'insufficient_quota' } }, { error: { type: 'billing_hard_limit_reached' } },
    { __type: 'com.amazonaws.bedrock#ServiceQuotaExceededException' }, { code: 'quota_exceeded' },
  ]) assert.equal(normalizeWireError(429, payload).code, 'provider_quota_exhausted')
  for (const payload of [
    { error: { status: 'RESOURCE_EXHAUSTED' } }, { __type: 'ThrottlingException' },
    { error: { message: 'private credential echo and insufficient_quota' } },
    { error: { code: 'x'.repeat(300) + 'insufficient_quota' } }, null,
  ]) assert.equal(normalizeWireError(429, payload).code, 'provider_rate_limited')
  assert.equal(normalizeWireError(402, {}).code, 'provider_quota_exhausted')
  assert.equal(normalizeWireError(403, {}).code, 'provider_auth_failed')
})

test('all native HTTP normalizers emit only static error code/message fields, never vendor details', () => {
  for (const spec of SPECS) {
    const wire = wireFor(PROVIDERS.find(p => p.id === spec.id).wire)
    for (const status of [400, 401, 402, 403, 404, 408, 413, 429, 500, 503]) {
      const error = wire.normalizeError(status, { error: { message: API_KEY }, raw: TOKEN })
      assert.deepEqual(Object.keys(error).sort(), ['code', 'message'])
      assert.equal(JSON.stringify(error).includes(API_KEY), false)
      assert.equal(JSON.stringify(error).includes(TOKEN), false)
      assert.ok(error.code.startsWith('provider_'))
    }
  }
})
