// Universal media matrix: real app/gateway HTTP, synthetic provider + delivery peers.
// No external requests. Firefly IMS is redirected ONLY by a test gateway wrapper;
// production endpoints/validation are unchanged. Fixtures are encoded PNG/MJPEG-MP4.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OnlineApp } from '../src/online/app.mjs'
import { CAPABILITY_MANIFEST } from '../src/online/capability-manifest.mjs'
import { PROVIDERS } from '../src/providers/catalog.mjs'
import { wireFor } from '../src/providers/wires/index.mjs'
import { encodePng } from '../src/klyvaron/hsg/png.mjs'
import { encodeJpeg } from '../src/klyvaron/hsg/jpeg.mjs'
import { encodeMp4 } from '../src/klyvaron/hsg/mp4.mjs'
import { normalisedState } from '../src/providers/wires/media-common.mjs'

const KEY = 'synthetic-media-key', ECHO = 'private-provider-error-echo'
const SPECS = [
  ['openai-images', 'image', 'gpt-image-1', '/v1', '/v1/images/generations'],
  ['gemini-images', 'image', 'gemini-fixture-image', '/v1beta', '/v1beta/models/gemini-fixture-image:generateContent'],
  ['stability', 'image', 'core', '', '/v2beta/stable-image/generate/core'],
  ['recraft', 'image', 'recraftv4_1', '', '/images/generations'],
  ['ideogram', 'image', 'ideogram-4-5', '', '/v2/image/generate/ideogram-4-5'],
  ['black-forest-labs', 'image', 'flux-2-pro', '', '/v1/flux-2-pro'],
  ['fal', 'image', 'fal-ai/flux/schnell', '', '/fal-ai/flux/schnell'],
  ['replicate', 'image', 'black-forest-labs/flux-schnell', '/v1', '/v1/models/black-forest-labs/flux-schnell/predictions'],
  ['firefly', 'image', 'image3', '', '/v3/images/generate'],
  ['comfyui', 'image', 'fixture.safetensors', '', '/prompt'],
  ['veo', 'video', 'veo-fixture', '/v1beta', '/v1beta/models/veo-fixture:predictLongRunning'],
  ['runway', 'video', 'gen4.5', '', '/v1/text_to_video'],
  ['luma', 'video', 'ray-2', '', '/generations'],
  ['fal-video', 'video', 'fal-ai/veo3', '', '/fal-ai/veo3'],
  ['replicate-video', 'video', 'google/veo-3', '/v1', '/v1/models/google/veo-3/predictions'],
].map(([id, kind, model, base, submit]) => ({ id, kind, model, base, submit }))
const pixels = seed => Uint8Array.from({ length: 96 * 96 * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * 73 + (i >> 7) * 19 + seed * (i % 97)) % 256)
const PNG = encodePng(pixels(1), 96, 96)
const MP4 = encodeMp4([1, 2, 3, 4].map(seed => encodeJpeg(pixels(seed), 96, 96)), 4, 96, 96)
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) })
const downloadIds = new Set(['ideogram', 'black-forest-labs', 'fal', 'replicate', 'firefly', 'veo', 'runway', 'luma', 'fal-video', 'replicate-video'])
const operationIds = new Set(['ideogram', 'replicate', 'replicate-video', 'runway', 'luma'])

async function fixture(t, spec) {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-universal-media-')), calls = [], deliveries = []
  const f = { mode: 'ok' }
  const bytes = spec.kind === 'image' ? PNG : MP4
  const delivery = createServer((req, res) => {
    deliveries.push({ path: req.url, headers: req.headers })
    if (f.mode === 'redirect') { res.writeHead(302, { location: 'https://untrusted.invalid/media' }); return res.end() }
    const output = f.mode === 'bad_bytes' ? (spec.kind === 'video' ? PNG : Buffer.from('{"error":"not media"}')) : bytes
    res.writeHead(200, { 'content-type': f.mode === 'bad_bytes' ? spec.kind === 'video' ? 'image/png' : 'application/json' : `${spec.kind}/${spec.kind === 'image' ? 'png' : 'mp4'}` })
    res.end(output)
  })
  const deliveryUrl = await listen(delivery)
  let peerUrl
  const peer = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    let body = null; try { body = JSON.parse(raw) } catch { body = raw }
    calls.push({ path: req.url, method: req.method, headers: req.headers, body, raw })
    const json = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
    const file = `${deliveryUrl}/artifact`
    if (req.url === '/ims/token/v3') return json({ access_token: 'synthetic-firefly-token', expires_in: 3600 })
    if (req.method === 'GET') {
      if (req.url === '/v1/models') return json({ data: [{ id: spec.model }] })
      if (req.url === '/v1beta/models?pageSize=1000') return json({ models: [{ name: `models/${spec.model}`, supportedGenerationMethods: [spec.kind === 'video' ? 'predictLongRunning' : 'generateContent'] }] })
      if (req.url === '/object_info/CheckpointLoaderSimple') return json({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [[spec.model]] } } } })
      if (req.url.startsWith('/view?')) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(f.mode === 'bad_bytes' ? Buffer.from('bad') : PNG) }
    }
    if (req.url === spec.submit && req.method === 'POST') {
      if (f.mode === 'quota') return json({ error: { code: 'insufficient_quota', message: ECHO } }, 429)
      if (f.mode === 'auth') return json({ error: { message: ECHO } }, 401)
      if (f.mode === 'invalid') return json({ promptFeedback: { blockReason: ECHO } })
      if (f.mode === 'hang') {
        res.writeHead(200, { 'content-type': 'application/json' }); res.flushHeaders()
        res.on('close', () => f.hangClosed?.()); f.hangStarted?.(); return
      }
      if (spec.id === 'openai-images' || spec.id === 'recraft') return json({ data: [{ b64_json: (f.mode === 'bad_bytes' ? Buffer.from('bad') : PNG).toString('base64') }] })
      if (spec.id === 'gemini-images') return json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: (f.mode === 'bad_bytes' ? Buffer.from('bad') : PNG).toString('base64') } }] } }] })
      if (spec.id === 'stability') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(f.mode === 'bad_bytes' ? Buffer.from('bad') : PNG) }
      if (spec.id === 'ideogram') return json({ generation_id: 'fixture' })
      if (spec.id === 'black-forest-labs') return json({ id: 'fixture', polling_url: `${f.mode === 'foreign_poll' ? deliveryUrl : peerUrl}/bfl-poll` })
      if (spec.id.startsWith('fal')) return json({ request_id: 'fixture', status_url: `${f.mode === 'foreign_poll' ? deliveryUrl : peerUrl}/fal-status`, response_url: `${peerUrl}/fal-result`, cancel_url: `${peerUrl}/fal-cancel` })
      if (spec.id.startsWith('replicate')) return json({ status: 'starting', urls: { get: `${f.mode === 'foreign_poll' ? deliveryUrl : peerUrl}/v1/predictions/fixture`, cancel: `${peerUrl}/v1/predictions/fixture/cancel` } })
      if (spec.id === 'firefly') return json({ outputs: [{ image: { url: file } }] })
      if (spec.id === 'comfyui') return json({ prompt_id: 'fixture' })
      if (spec.id === 'veo') return json({ name: 'operations/fixture' })
      return json({ id: 'fixture' })
    }
    if (['/v1/predictions/fixture/cancel', '/fal-cancel'].includes(req.url) || req.method === 'DELETE') { f.cancelObserved?.({ method: req.method, path: req.url }); return json({}) }
    if (req.method === 'GET' && ['/fal-status', '/v1/predictions/fixture', '/v1/tasks/fixture', '/generations/fixture'].includes(req.url)) f.pollObserved?.()
    if (req.url === '/bfl-poll') return json({ status: 'Ready', result: { sample: file } })
    if (req.url === '/v2/generations/fixture') return json(f.mode === 'operation_error' ? { status: 'failed', failure_reason: ECHO } : { status: 'completed', data: [{ url: file }] })
    if (req.url === '/fal-status') return json({ status: f.mode === 'pending' ? 'IN_PROGRESS' : 'COMPLETED' })
    if (req.url === '/fal-result') return json(spec.kind === 'image' ? { images: [{ url: file }] } : { video: { url: file } })
    if (req.url === '/v1/predictions/fixture') return json(f.mode === 'operation_error' ? { status: 'failed', error: ECHO } : { status: f.mode === 'pending' ? 'processing' : 'succeeded', output: file, model: spec.model })
    if (req.url === '/history/fixture') return json({ fixture: { outputs: { '9': { images: [{ filename: 'fixture.png', subfolder: '', type: 'output' }] } } } })
    if (req.url === '/v1beta/operations/fixture') return json({ done: true, response: { generatedVideos: [{ video: { uri: file } }] } })
    if (req.url === '/v1/tasks/fixture') return json(f.mode === 'operation_error' ? { status: 'FAILED', failure: ECHO } : { status: f.mode === 'pending' ? 'RUNNING' : 'SUCCEEDED', output: [file] })
    if (req.url === '/generations/fixture') return json(f.mode === 'operation_error' ? { state: 'failed', failure_reason: ECHO } : { state: f.mode === 'pending' ? 'dreaming' : 'completed', assets: { video: file }, model: spec.model })
    return json({ error: { code: 'unexpected_fixture_path' } }, 404)
  })
  peerUrl = await listen(peer)
  const app = new OnlineApp({ dataDir: dir, localSingleUser: true, trustedOrigins: [peerUrl, deliveryUrl], timeoutMs: 2000 })
  app.mediaPoll = { initialMs: 1, factor: 1, maxMs: 1, attempts: 200 }
  if (spec.id === 'firefly') {
    // Route only the hard-pinned IMS host to our HTTP peer. Real transport still
    // handles form encoding, headers, sockets, parsing, timeouts and response limits.
    const request = app.gateway.request.bind(app.gateway)
    app.gateway.request = (config, path, options) => request(config.baseUrl === 'https://ims-na1.adobelogin.com' ? { ...config, baseUrl: peerUrl } : config, path, options)
  }
  const server = app.server(), baseUrl = await listen(server)
  t.after(async () => { await close(server); await close(peer); await close(delivery); app.close(); rmSync(dir, { recursive: true, force: true }) })
  const key = app.apiKeys.issue({ scopes: ['universal'], accountId: app.localAccountId }).secret
  const limited = app.apiKeys.issue({ scopes: ['model.read'], accountId: app.localAccountId }).secret
  const other = app.apiKeys.issue({ scopes: ['universal'], accountId: 'another-fixture-account' }).secret
  const request = async (method, path, body, token = null, binary = false) => {
    const response = await fetch(baseUrl + path, { method, headers: { 'x-aetheris-request': '1', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: response.status, data: binary ? Buffer.from(await response.arrayBuffer()) : await response.json() }
  }
  const saved = await request('PUT', `/api/providers/${spec.id}`, { baseUrl: peerUrl + spec.base, ...(spec.id === 'comfyui' ? {} : { apiKey: spec.id === 'firefly' ? JSON.stringify({ clientId: 'fixture-client', clientSecret: 'synthetic-firefly-secret' }) : KEY }) })
  assert.equal(saved.status, 200, JSON.stringify(saved.data)); assert.equal(calls.length, 0)
  const tested = await request('POST', `/api/providers/${spec.id}/test`, {})
  assert.equal(tested.status, 200, JSON.stringify(tested.data)); assert.ok(tested.data.connections.find(c => c.id === spec.id)?.models.includes(spec.model), JSON.stringify(tested.data))
  const context = await app.contextFor(app.localAccountId)
  const input = async () => ({ provider: spec.id, model: spec.model, prompt: 'A synthetic fixture landscape.', localOnly: false, authorization: { remoteMediaConfirmed: true, providerRevision: app.store.revision } })
  const job = async (prefix, body = null) => {
    const submissions = calls.filter(c => c.method === 'POST' && c.path === spec.submit).length
    const queued = await request('POST', `${prefix}/${spec.kind}/generate`, body ?? await input(), key)
    assert.equal(queued.status, 202, JSON.stringify(queued.data))
    await context.media.waitFor(queued.data.id, { timeoutMs: 5000, pollMs: 2 })
    const result = await request('GET', `${prefix}/media/jobs/${queued.data.id}`, null, key)
    assert.equal(result.status, 200)
    assert.equal(calls.filter(c => c.method === 'POST' && c.path === spec.submit).length, submissions + 1, 'exactly one generation submission; no paid retry or provider/model substitution')
    return result.data
  }
  return Object.assign(f, { app, calls, deliveries, request, key, limited, other, input, job, bytes, context })
}

function auth(spec, call) {
  if (spec.id === 'comfyui') { assert.equal(call.headers.authorization, undefined); return }
  const name = ['gemini-images', 'veo'].includes(spec.id) ? 'x-goog-api-key' : spec.id === 'ideogram' ? 'api-key' : spec.id === 'black-forest-labs' ? 'x-key' : 'authorization'
  assert.equal(call.headers[name], spec.id.startsWith('fal') ? `Key ${KEY}` : spec.id === 'firefly' ? 'Bearer synthetic-firefly-token' : name === 'authorization' ? `Bearer ${KEY}` : KEY)
  if (spec.id === 'runway') assert.equal(call.headers['x-runway-version'], '2024-11-06')
  if (spec.id === 'firefly') { assert.equal(call.headers['x-api-key'], 'fixture-client'); assert.equal(call.headers['x-model-version'], spec.model) }
}

test('universal media matrix covers exactly all vendor Image and Video catalogue entries', () => {
  // The first-party native HSG engines (klyvaron-hsg-image / klyvaron-hsg-video) are served by the
  // default engine route, not the vendor media transport, so they are exercised by the HSG engine and
  // native-image/native-video suites rather than this vendor HTTP matrix.
  const expected = PROVIDERS.filter(p => ['image', 'video'].includes(wireFor(p.wire).modality) && !p.id.startsWith('klyvaron-hsg')).map(p => p.id).sort()
  assert.deepEqual(SPECS.map(s => s.id).sort(), expected)
  assert.equal(SPECS.filter(s => s.kind === 'image').length, 10)
  assert.equal(SPECS.filter(s => s.kind === 'video').length, 5)
  assert.ok(PROVIDERS.some(p => p.id === 'klyvaron-hsg-image' && wireFor(p.wire).modality === 'image'))
  assert.ok(PROVIDERS.some(p => p.id === 'klyvaron-hsg-video' && wireFor(p.wire).modality === 'video'))
  assert.ok(MP4.length > 8192)
})

for (const spec of SPECS) {
  test(`universal media HTTP: ${spec.id} both namespaces, guarded generation, artifact validation and failures`, async t => {
    const f = await fixture(t, spec)
    for (const prefix of ['/api/v1', '/api/aetheris/v1']) {
      const detail = await f.request('GET', `${prefix}/providers/${spec.id}`, null, f.key)
      assert.equal(detail.status, 200); assert.equal(detail.data.adapterCapabilities.modality, spec.kind)
      assert.equal(detail.data.adapterCapabilities.cancellation, true)
      assert.equal(JSON.stringify(detail.data).includes(KEY), false)
      const body = await f.input(), before = f.calls.length
      assert.equal((await f.request('POST', `${prefix}/${spec.kind}/generate`, body, f.limited)).status, 403)
      assert.equal((await f.request('POST', `${prefix}/${spec.kind}/generate`, { ...body, authorization: {} }, f.key)).status, 403)
      assert.equal((await f.request('POST', `${prefix}/${spec.kind}/generate`, { ...body, authorization: { ...body.authorization, providerRevision: -1 } }, f.key)).status, 409)
      assert.equal((await f.request('POST', `${prefix}/${spec.kind}/generate`, { ...body, authorization: { remoteMediaConfirmed: true } }, f.key)).status, 409)
      assert.equal((await f.request('POST', `${prefix}/${spec.kind}/generate`, { ...body, model: 'unlisted-model' }, f.key)).status, 409)
      assert.equal((await f.request('POST', `${prefix}/${spec.kind === 'image' ? 'video' : 'image'}/generate`, body, f.key)).status, 409)
      assert.equal(f.calls.length, before, 'denial and wrong modality must not contact a provider')
      const completed = await f.job(prefix)
      assert.equal(completed.state, 'succeeded', JSON.stringify(completed))
      assert.equal(completed.params.provider, spec.id); assert.equal(completed.params.model, spec.model)
      assert.equal(completed.result.model, spec.model)
      assert.equal(completed.artifact.sha256, createHash('sha256').update(f.bytes).digest('hex'))
      const content = await f.request('GET', `${prefix}/media/jobs/${completed.id}/content`, null, f.key, true)
      assert.equal(content.status, 200); assert.deepEqual(content.data, f.bytes)
      assert.equal((await f.request('GET', `${prefix}/media/jobs/${completed.id}`, null, f.other)).status, 404)
      assert.equal((await f.request('GET', `${prefix}/media/jobs/${completed.id}/content`, null, f.other)).status, 404)
      const submit = f.calls.filter(c => c.method === 'POST' && c.path === spec.submit).at(-1)
      assert.ok(submit); auth(spec, submit)
      if (spec.id === 'comfyui') assert.equal(submit.body.prompt['4'].inputs.ckpt_name, spec.model)
      if (spec.id === 'stability' || spec.id === 'ideogram') assert.match(submit.headers['content-type'], /^multipart\/form-data; boundary=/)
      if (downloadIds.has(spec.id)) {
        assert.ok(f.deliveries.length > 0)
        for (const delivery of f.deliveries) for (const name of ['authorization', 'x-api-key', 'x-goog-api-key', 'x-key', 'api-key']) assert.equal(delivery.headers[name], undefined, 'keys never follow cross-origin media URLs')
      }
      for (const [mode, code] of [['auth', 'provider_auth_failed'], ['quota', 'provider_quota_exhausted']]) {
        f.mode = mode
        const failed = await f.job(prefix)
        assert.equal(failed.state, 'failed'); assert.equal(failed.errorCode, code)
        assert.equal(JSON.stringify(failed).includes(ECHO), false)
        assert.equal(failed.artifact, null)
      }
      for (const mode of ['invalid', 'bad_bytes', ...(operationIds.has(spec.id) ? ['operation_error'] : []), ...(downloadIds.has(spec.id) ? ['redirect'] : []), ...(['black-forest-labs', 'fal', 'fal-video', 'replicate', 'replicate-video'].includes(spec.id) ? ['foreign_poll'] : [])]) {
        f.mode = mode
        const deliveriesBefore = f.deliveries.length
        const failed = await f.job(prefix)
        if (mode === 'foreign_poll') assert.equal(f.deliveries.length, deliveriesBefore, 'a foreign polling URL is never fetched with an API credential')
        assert.equal(failed.state, 'failed', `${spec.id} ${mode}: ${JSON.stringify(failed)}`)
        assert.equal(JSON.stringify(failed).includes(ECHO), false, 'raw provider failure text cannot enter job/history/audit responses')
        assert.equal(failed.artifact, null)
      }
      f.mode = 'hang'
      const started = Promise.withResolvers(), closed = Promise.withResolvers()
      f.hangStarted = started.resolve; f.hangClosed = closed.resolve
      const queued = await f.request('POST', `${prefix}/${spec.kind}/generate`, await f.input(), f.key)
      assert.equal(queued.status, 202)
      await within(started.promise)
      const cancelPath = `${prefix}/media/jobs/${queued.data.id}/cancel`
      assert.equal((await f.request('POST', cancelPath, {}, f.limited)).status, 403)
      assert.equal((await f.request('POST', cancelPath, {}, f.key)).data.cancelled, true)
      await within(closed.promise)
      const cancelled = await f.request('GET', `${prefix}/media/jobs/${queued.data.id}`, null, f.key)
      assert.equal(cancelled.data.state, 'cancelled'); assert.equal(cancelled.data.artifact, null)
      f.mode = 'ok'
    }
    const remoteCancel = spec.id.startsWith('fal') ? ['PUT', '/fal-cancel'] : spec.id.startsWith('replicate') ? ['POST', '/v1/predictions/fixture/cancel'] : spec.id === 'runway' ? ['DELETE', '/v1/tasks/fixture'] : spec.id === 'luma' ? ['DELETE', '/generations/fixture'] : null
    if (remoteCancel) {
      f.mode = 'pending'
      const polled = Promise.withResolvers(), upstream = Promise.withResolvers()
      f.pollObserved = polled.resolve; f.cancelObserved = upstream.resolve
      const queued = await f.request('POST', `/api/v1/${spec.kind}/generate`, await f.input(), f.key)
      assert.equal(queued.status, 202)
      await within(polled.promise)
      const cancel = await f.request('POST', `/api/v1/media/jobs/${queued.data.id}/cancel`, {}, f.key)
      assert.equal(cancel.data.cancelled, true)
      const observed = await within(upstream.promise)
      assert.deepEqual([observed.method, observed.path], remoteCancel, 'provider-side cancellation uses the exact documented method/path')
    }
  })
}

async function within(promise) {
  let timer
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Media fixture cancellation deadline exceeded.')), 3000) })]) }
  finally { clearTimeout(timer) }
}

test('provider operation states never copy arbitrary vendor text into public job stages', () => {
  assert.equal(normalisedState('IN_PROGRESS'), 'in_progress')
  assert.equal(normalisedState('Content Moderated'), 'content moderated')
  for (const value of [ECHO, `failed: ${KEY}`, null, { message: KEY }]) assert.equal(normalisedState(value), 'unknown')
})

test('media API schema documents revision-bound external approval without requiring it for native HSG', () => {
  for (const id of ['image.generate', 'video.generate']) {
    const schema = CAPABILITY_MANIFEST.find(operation => operation.id === id).requestSchema
    assert.equal(schema.properties.authorization.properties.remoteMediaConfirmed.const, true)
    assert.equal(schema.properties.authorization.properties.providerRevision.type, 'integer')
    assert.deepEqual(schema.allOf[0].then.properties.authorization.required, ['remoteMediaConfirmed', 'providerRevision'])
    assert.equal(schema.allOf[0].if.properties.provider.not.const, 'klyvaron-native')
    assert.equal(schema.required?.includes('authorization') ?? false, false)
  }
})
