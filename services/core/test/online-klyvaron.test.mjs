// Klyvaron tiers are model-independent processing profiles. External provider/model choice is separate.

import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OnlineApp } from '../src/online/app.mjs'

const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)))
const close = (server) => new Promise((done) => { server.closeAllConnections(); server.close(done) })
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Z4QAAAABJRU5ErkJggg==', 'base64')

async function chatServer(t, models) {
  const calls = []
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null
    calls.push({ path: req.url, method: req.method, body, authorization: req.headers.authorization ?? null })
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: models.map((id) => ({ id })) }))
    return res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: `Synthetic reply from ${body.model}.` } }] }))
  })
  const base = await listen(server)
  t.after(() => close(server))
  return { base, calls }
}

async function imageServer(t) {
  const calls = []
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    calls.push({ path: req.url, method: req.method, authorization: req.headers.authorization ?? null, accept: req.headers.accept ?? null })
    res.writeHead(200, { 'content-type': 'image/png', 'finish-reason': 'SUCCESS' })
    res.end(PNG)
  })
  const base = await listen(server)
  t.after(() => close(server))
  return { base, calls }
}

async function mediaProviderServer(t, videoBytes) {
  const calls = []
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks)
    let body = null
    try { if (raw.length) body = JSON.parse(raw.toString('utf8')) } catch {}
    calls.push({ path: req.url, method: req.method, body, authorization: req.headers.authorization ?? null })
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ data: [{ id: 'gpt-image-1' }] }))
    }
    if (req.method === 'POST' && req.url.endsWith('/images/generations')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ data: [{ b64_json: PNG.toString('base64') }] }))
    }
    if (req.method === 'POST' && req.url === '/v1/text_to_video') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ id: 'fixture-runway-task' }))
    }
    if (req.method === 'GET' && req.url === '/v1/tasks/fixture-runway-task') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ status: 'SUCCEEDED', output: [`http://127.0.0.1:${server.address().port}/video.mp4`] }))
    }
    if (req.method === 'GET' && req.url === '/video.mp4') {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': videoBytes.length })
      return res.end(videoBytes)
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ error: 'unexpected fixture request' }))
  })
  const base = await listen(server)
  t.after(() => close(server))
  return { base, calls }
}

async function fixture(t, trustedOrigins = []) {
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-klyvaron-test-'))
  const f = { dir }
  f.app = new OnlineApp({ dataDir: dir, trustedOrigins, timeoutMs: 3000 })
  const server = f.app.server(); f.url = await listen(server)
  f.request = async (method, path, body, opts = {}) => {
    const payload = body ? { localOnly: false, ...(/^\/api\/(image|video)\//.test(path) ? { authorization: { remoteMediaConfirmed: true } } : {}), ...body } : body
    const response = await fetch(f.url + path, {
      method,
      headers: { cookie: opts.cookie ?? '', ...(payload ? { 'content-type': 'application/json' } : {}), ...(method === 'GET' ? {} : { 'x-aetheris-request': '1' }) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    })
    const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data, headers: response.headers }
  }
  f.login = async (email = 'owner@example.test') => {
    let r = await f.request('POST', '/api/auth/register', { email, password: 'a-long-owner-password' })
    if (r.status !== 201) r = await f.request('POST', '/api/auth/login', { email, password: 'a-long-owner-password' })
    f.cookie = r.headers.get('set-cookie').split(';')[0]
    return r
  }
  f.owner = (method, path, body) => f.request(method, path, body, { cookie: f.cookie })
  t.after(async () => { await close(server); f.app.close(); rmSync(dir, { recursive: true, force: true }) })
  return f
}

async function saveConnection(f, id, baseUrl, apiKey = 'synthetic-key') {
  const saved = await f.owner('PUT', `/api/providers/${id}`, { baseUrl, apiKey })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  const tested = await f.owner('POST', `/api/providers/${id}/test`)
  assert.equal(tested.status, 200, JSON.stringify(tested.data))
  return tested.data
}

test('model-independent Klyvaron processor works without a provider and keeps user data account-local', async (t) => {
  const f = await fixture(t)
  await f.login()
  const info = await f.owner('GET', '/api/klyvaron/processor')
  assert.equal(info.status, 200)
  assert.equal(info.data.engine, 'klyvaron-deterministic-v1')
  assert.equal(info.data.modelUsed, false)
  assert.equal(info.data.weightsUsed, false)
  assert.equal(info.data.networkUsed, false)
  assert.deepEqual(Object.keys(info.data.profiles), ['lite', 'pro', 'max'])

  const session = await f.owner('POST', '/api/sessions', { title: 'Local Klyvaron processing' })
  assert.equal(session.status, 201)
  const processed = await f.owner('POST', '/api/klyvaron/process', {
    tier: 'lite', input: 'Klyvaron stores user-selected text locally. Retrieval is deterministic.',
    tasks: ['summarize'], sessionId: session.data.id, principal: 'attacker-controlled',
  })
  assert.equal(processed.status, 200, JSON.stringify(processed.data))
  assert.equal(processed.data.modelUsed, false)
  assert.equal(processed.data.networkUsed, false)
  assert.match(processed.data.text, /Klyvaron stores user-selected text locally/)
  const accountId = f.app.accounts.list()[0].id
  const context = await f.app.contextFor(accountId)
  const savedSession = await context.memory.getSession(session.data.id)
  assert.equal(savedSession.turns.length, 2)
  assert.equal(savedSession.turns[0].role, 'user')
  assert.equal(savedSession.turns[1].role, 'assistant')

  const persisted = await f.owner('POST', '/api/klyvaron/process', {
    tier: 'lite', input: 'The operator explicitly saved this fact.', tasks: ['inspect'],
    saveToKnowledge: true, title: 'Explicit local save',
  })
  assert.equal(persisted.status, 200)
  assert.equal(persisted.data.persistence.requested, true)
  assert.equal(context.knowledge.stats().store.documents, 1)
})

test('Klyvaron overview exposes resource profiles without assigning provider models', async (t) => {
  const f = await fixture(t)
  assert.equal((await f.request('GET', '/api/klyvaron')).status, 401)
  await f.login()
  const view = await f.owner('GET', '/api/klyvaron')
  assert.equal(view.status, 200)
  assert.equal(view.data.product, 'klyvaron')
  assert.equal(view.data.modelIndependentProcessor.weightsRequired, false)
  assert.match(view.data.note, /model-independent processing profiles/)
  assert.match(view.data.note, /External provider\/model selection is separate and is not tier-bound/)
  assert.deepEqual(view.data.modelIndependentProcessor.profiles && Object.keys(view.data.modelIndependentProcessor.profiles), ['lite', 'pro', 'max'])
  assert.deepEqual(view.data.tiers.map((tier) => tier.id), ['lite', 'pro', 'max'])
  assert.ok(view.data.tiers.every((tier) => !Object.hasOwn(tier, 'presets')))
  const retired = await f.owner('GET', '/api/klyvaron/models')
  assert.equal(retired.status, 410)
  assert.equal(retired.data.error, 'model_independent_architecture')
})

test('legacy tier-to-provider mapping routes return Gone for every method', async (t) => {
  const f = await fixture(t)
  await f.login()
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const response = await f.owner(method, '/api/klyvaron/lite', method === 'PUT' ? { modality: 'chat', connectionId: 'openai', model: 'gpt-test' } : undefined)
    assert.equal(response.status, 410, `${method} must not create or expose a tier-specific external model`)
    assert.equal(response.data.error, 'model_independent_tier')
  }
})

test('external Chat model selection stays direct; a Klyvaron tier cannot reroute it', async (t) => {
  const provider = await chatServer(t, ['model-a'])
  const f = await fixture(t, [provider.base])
  await f.login()
  await saveConnection(f, 'openai', `${provider.base}/v1`)
  const revision = f.app.store.state.revision

  const rejected = await f.owner('POST', '/api/chat', {
    prompt: 'tiered question', tier: 'lite',
    authorization: { confirmed: true, providerRevision: revision },
  })
  assert.equal(rejected.status, 410)
  assert.equal(rejected.data.error, 'model_independent_tier')
  assert.equal(provider.calls.filter((call) => call.path.endsWith('/chat/completions')).length, 0)

  const reply = await f.owner('POST', '/api/chat', {
    prompt: 'direct provider question', model: 'model-a',
    authorization: { confirmed: true, providerRevision: revision },
  })
  assert.equal(reply.status, 200, JSON.stringify(reply.data))
  assert.equal(reply.data.modelId, 'model-a')
  assert.equal(reply.data.klyvaron, null)
  assert.equal(provider.calls.filter((call) => call.path.endsWith('/chat/completions')).length, 1)
})

test('native HSG Image/Video routes do not consult external provider connections', async (t) => {
  const f = await fixture(t)
  await f.login()

  const substituted = await f.owner('POST', '/api/image/generate', {
    prompt: 'a small red square', model: 'klyvaron-lite-image', provider: 'comfyui',
  })
  assert.equal(substituted.status, 409)
  assert.equal(substituted.data.error, 'native_generation_only')

  const image = await f.owner('POST', '/api/image/generate', {
    prompt: 'a small red square', model: 'klyvaron-lite-image', seed: 17,
  })
  assert.equal(image.status, 202, JSON.stringify(image.data))
  let imageJob
  for (let attempt = 0; attempt < 100; attempt++) {
    imageJob = await f.owner('GET', `/api/image/jobs/${image.data.id}`)
    if (imageJob.data.state === 'succeeded' || imageJob.data.state === 'failed') break
    await new Promise((done) => setTimeout(done, 25))
  }
  assert.equal(imageJob.data.state, 'succeeded', JSON.stringify(imageJob.data))
  assert.equal(imageJob.data.params.provider, 'klyvaron-native')
  assert.equal(imageJob.data.params.model, 'klyvaron-lite-image')
  assert.equal(imageJob.data.artifact.mime, 'image/png')

  const video = await f.owner('POST', '/api/video/generate', {
    prompt: 'a small red square moves left', model: 'klyvaron-lite-video', seed: 17, frames: 6, fps: 6,
  })
  assert.equal(video.status, 202, JSON.stringify(video.data))
  let videoJob
  for (let attempt = 0; attempt < 100; attempt++) {
    videoJob = await f.owner('GET', `/api/video/jobs/${video.data.id}`)
    if (videoJob.data.state === 'succeeded' || videoJob.data.state === 'failed') break
    await new Promise((done) => setTimeout(done, 25))
  }
  assert.equal(videoJob.data.state, 'succeeded', JSON.stringify(videoJob.data))
  assert.equal(videoJob.data.params.provider, 'klyvaron-native')
  assert.equal(videoJob.data.params.model, 'klyvaron-lite-video')
  assert.equal(videoJob.data.artifact.mime, 'video/mp4')
})

test('native HSG is the default and explicit Image/Video providers dispatch to their own adapters', async (t) => {
  const f = await fixture(t)
  await f.login()
  const mp4 = f.app.videoStudio.execute({ prompt: 'a red square moves left', tier: 'lite', seed: 5, frames: 4, fps: 4 }).mp4
  const upstream = await mediaProviderServer(t, mp4)
  f.app.gateway.trustedOrigins.push(upstream.base)
  f.app.mediaPoll = { initialMs: 1, factor: 1, maxMs: 1, attempts: 4 }

  const imageConnection = await f.owner('PUT', '/api/providers/openai-images', {
    baseUrl: `${upstream.base}/v1`, apiKey: 'synthetic-image-key', activate: false,
  })
  assert.equal(imageConnection.status, 200, JSON.stringify(imageConnection.data))
  const imageModels = await f.owner('POST', '/api/providers/openai-images/test', {})
  assert.equal(imageModels.status, 200, JSON.stringify(imageModels.data))
  assert.deepEqual(imageModels.data.connections.find((entry) => entry.id === 'openai-images').models, ['gpt-image-1'])
  assert.deepEqual(imageModels.data.models, [], 'checking an Image connection must not populate the active Chat model list')

  const videoConnection = await f.owner('PUT', '/api/providers/runway', {
    baseUrl: upstream.base, apiKey: 'synthetic-video-key', activate: false,
  })
  assert.equal(videoConnection.status, 200, JSON.stringify(videoConnection.data))
  const videoModels = await f.owner('POST', '/api/providers/runway/test', {})
  assert.equal(videoModels.status, 200, JSON.stringify(videoModels.data))
  assert.ok(videoModels.data.connections.find((entry) => entry.id === 'runway').models.includes('gen4.5'))
  assert.deepEqual(videoModels.data.models, [], 'checking a Video connection must not populate the active Chat model list')
  const selectedImage = await f.owner('PUT', '/api/providers/active', { id: 'openai-images', modality: 'image' })
  assert.equal(selectedImage.status, 200, JSON.stringify(selectedImage.data))
  assert.deepEqual(selectedImage.data.activeByModality, { image: 'openai-images' })
  assert.equal(selectedImage.data.active, null, 'selecting an Image provider never changes the Chat destination')
  const selectedVideo = await f.owner('PUT', '/api/providers/active', { id: 'runway', modality: 'video' })
  assert.equal(selectedVideo.status, 200, JSON.stringify(selectedVideo.data))
  assert.deepEqual(selectedVideo.data.activeByModality, { image: 'openai-images', video: 'runway' })
  const mediaReadiness = await f.owner('GET', '/api/ready')
  assert.equal(mediaReadiness.data.media.image.connectionId, 'openai-images')
  assert.deepEqual(mediaReadiness.data.media.image.models, ['gpt-image-1'])
  assert.equal(mediaReadiness.data.media.video.connectionId, 'runway')
  assert.ok(mediaReadiness.data.media.video.models.includes('gen4.5'))


  const beforeNative = upstream.calls.filter((call) => /images\/generations|text_to_video/.test(call.path)).length
  const native = await f.owner('POST', '/api/image/generate', {
    prompt: 'a small red square', model: 'klyvaron-lite-image', provider: 'klyvaron-native', seed: 11,
  })
  assert.equal(native.status, 202, JSON.stringify(native.data))
  let nativeJob
  for (let attempt = 0; attempt < 100; attempt++) {
    nativeJob = await f.owner('GET', `/api/image/jobs/${native.data.id}`)
    if (['succeeded', 'failed'].includes(nativeJob.data.state)) break
    await new Promise((done) => setTimeout(done, 25))
  }
  assert.equal(nativeJob.data.state, 'succeeded', JSON.stringify(nativeJob.data))
  assert.equal(nativeJob.data.params.provider, 'klyvaron-native')
  assert.equal(upstream.calls.filter((call) => /images\/generations|text_to_video/.test(call.path)).length, beforeNative,
    'native HSG generation must not call the configured external adapters')

  const externalImage = await f.owner('POST', '/api/image/generate', {
    prompt: 'a blue mountain landscape', provider: 'openai-images', model: 'gpt-image-1',
  })
  assert.equal(externalImage.status, 202, JSON.stringify(externalImage.data))
  let imageJob
  for (let attempt = 0; attempt < 100; attempt++) {
    imageJob = await f.owner('GET', `/api/image/jobs/${externalImage.data.id}`)
    if (['succeeded', 'failed'].includes(imageJob.data.state)) break
    await new Promise((done) => setTimeout(done, 25))
  }
  assert.equal(imageJob.data.state, 'succeeded', JSON.stringify(imageJob.data))
  assert.equal(imageJob.data.params.provider, 'openai-images')
  assert.equal(imageJob.data.params.model, 'gpt-image-1')
  assert.ok(upstream.calls.some((call) => call.path.endsWith('/images/generations') && call.authorization === 'Bearer synthetic-image-key'))

  const timeline = {
    totalFrames: 90,
    durationMs: 3000,
    tracks: [{
      id: 'scene-track',
      kind: 'scene',
      name: 'Scene',
      hidden: false,
      locked: false,
      clips: [
        { id: 'clip-a', kind: 'scene', startFrame: 0, duration: 45, payload: { prompt: 'a red square moves left' } },
        { id: 'clip-b', kind: 'scene', startFrame: 45, duration: 45, payload: { prompt: 'a blue square stops at the right edge' } },
      ],
      keyframes: [],
    }],
  }
  const externalVideo = await f.owner('POST', '/api/video/storyboard', {
    provider: 'runway', model: 'gen4.5', aspectRatio: '16:9', timeline,
    shots: [{ prompt: 'fallback shot', durationMs: 3000 }],
  })
  assert.equal(externalVideo.status, 202, JSON.stringify(externalVideo.data))
  let videoJob
  for (let attempt = 0; attempt < 100; attempt++) {
    videoJob = await f.owner('GET', `/api/video/jobs/${externalVideo.data.id}`)
    if (['succeeded', 'failed'].includes(videoJob.data.state)) break
    await new Promise((done) => setTimeout(done, 25))
  }
  assert.equal(videoJob.data.state, 'succeeded', JSON.stringify(videoJob.data))
  assert.equal(videoJob.data.params.provider, 'runway')
  assert.equal(videoJob.data.params.model, 'gen4.5')
  assert.deepEqual(videoJob.data.params.timeline, timeline, 'the exact editable timeline is retained as route provenance')
  assert.match(videoJob.data.params.prompt, /a red square moves left/)
  assert.match(videoJob.data.params.prompt, /a blue square stops at the right edge/)
  assert.ok(upstream.calls.some((call) => call.path === '/v1/text_to_video'
    && call.authorization === 'Bearer synthetic-video-key'
    && /a red square moves left/.test(call.body.promptText)
    && /a blue square stops at the right edge/.test(call.body.promptText)))
})

