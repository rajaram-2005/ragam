// Native Klyvaron HSG route integration: no provider credentials, weights or network calls.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { OnlineApp, fixtureAccount } from './helpers/account-session.mjs'
import { JOB_STATES } from '../src/media/jobs.mjs'

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
const close = (server) => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) })

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-hsg-native-'))
  const app = new OnlineApp({ dataDir: dir })
  const server = app.server()
  const url = await listen(server)
  let cookie = ''
  const request = async (method, path, body) => {
    const response = await fetch(url + path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const bytes = Buffer.from(await response.arrayBuffer())
    let data
    try { data = JSON.parse(bytes.toString('utf8')) } catch { data = bytes.toString('utf8') }
    return { status: response.status, data, bytes, headers: response.headers }
  }
  const account = { email: 'native-hsg@example.test', password: 'a-long-native-hsg-password' }
  let auth = await fixtureAccount(app, account)

  assert.ok(auth.headers.get('set-cookie'), 'authentication cookie is issued')
  cookie = auth.headers.get('set-cookie').split(';')[0]
  const waitFor = async (kind, id, timeoutMs = 15000) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const current = await request('GET', `/api/${kind}/jobs/${id}`)
      assert.equal(current.status, 200, JSON.stringify(current.data))
      if (current.data.terminal) return current.data
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error(`${kind} job ${id} did not complete within ${timeoutMs}ms`)
  }
  t.after(async () => {
    await close(server).catch(() => {})
    app.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { app, request, waitFor }
}

test('readiness exposes all six first-party HSG identities with no generation provider configured', async (t) => {
  const f = await fixture(t)
  const ready = await f.request('GET', '/api/ready')
  assert.equal(ready.status, 200, JSON.stringify(ready.data))
  assert.equal(ready.data.capabilities.imageGeneration, true)
  assert.equal(ready.data.capabilities.videoGeneration, true)
  assert.equal(ready.data.media.image.connectionId, 'klyvaron-native')
  assert.equal(ready.data.media.video.connectionId, 'klyvaron-native')
  assert.deepEqual(ready.data.media.image.models, ['klyvaron-lite-image', 'klyvaron-pro-image', 'klyvaron-max-image'])
  assert.deepEqual(ready.data.media.video.models, ['klyvaron-lite-video', 'klyvaron-pro-video', 'klyvaron-max-video'])
  assert.equal(ready.data.klyvaron.generativeWeightsRequired, false)
  assert.equal(ready.data.klyvaron.externalGenerationServicesRequired, false)
})

test('native image route generates, validates, stores and serves PNG without provider credentials', async (t) => {
  const f = await fixture(t)
  const created = await f.request('POST', '/api/image/generate', { prompt: 'a house on a coast', model: 'klyvaron-lite-image', seed: 7 })
  assert.equal(created.status, 202, JSON.stringify(created.data))
  const job = await f.waitFor('image', created.data.id)
  assert.equal(job.state, JOB_STATES.SUCCEEDED, JSON.stringify(job))
  assert.equal(job.params.provider, 'klyvaron-native')
  assert.equal(job.params.model, 'klyvaron-lite-image')
  assert.equal(job.result.model, 'klyvaron-lite-image')
  assert.equal(job.artifact.format, 'png')
  assert.equal(job.artifact.mime, 'image/png')
  assert.ok(job.artifact.byteLength > 100)
  const content = await f.request('GET', `/api/image/jobs/${job.id}/content`)
  assert.equal(content.status, 200)
  assert.equal(content.headers.get('content-type'), 'image/png')
  assert.deepEqual(content.bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
})

test('native video route generates, validates, stores and serves MP4 without provider credentials', async (t) => {
  const f = await fixture(t)
  const created = await f.request('POST', '/api/video/generate', { prompt: 'a house on a coast, wide shot', model: 'klyvaron-lite-video', seed: 7, frames: 4, fps: 4 })
  assert.equal(created.status, 202, JSON.stringify(created.data))
  const job = await f.waitFor('video', created.data.id)
  assert.equal(job.state, JOB_STATES.SUCCEEDED, JSON.stringify(job))
  assert.equal(job.params.provider, 'klyvaron-native')
  assert.equal(job.params.model, 'klyvaron-lite-video')
  assert.equal(job.result.model, 'klyvaron-lite-video')
  assert.equal(job.artifact.format, 'mp4')
  assert.equal(job.artifact.mime, 'video/mp4')
  assert.ok(job.artifact.byteLength > 100)
  const content = await f.request('GET', `/api/video/jobs/${job.id}/content`)
  assert.equal(content.status, 200)
  assert.equal(content.headers.get('content-type'), 'video/mp4')
  assert.equal(content.bytes.subarray(4, 8).toString('ascii'), 'ftyp')
})


test('committed 3D scene graph is the image render source and is recorded in provenance', async (t) => {
  const f = await fixture(t)
  const scene = {
    version: 1,
    world: { name: 'edited cube scene', seed: 7 },
    objects: [{
      id: 'user-cube',
      kind: 'primitive',
      name: 'User Cube',
      geometry: { type: 'box', params: {} },
      material: { color: '#4f83cc' },
      transform: { position: [2, 1, 0], rotation: [0, 25, 0], scale: [1, 1, 1] },
      visible: true,
    }],
    lighting: {},
    camera: null,
    timeline: { durationMs: 0, tracks: [] },
    render: {},
  }
  const created = await f.request('POST', '/api/image/generate', {
    prompt: 'a tree on a coast', model: 'klyvaron-lite-image', seed: 7, scene,
  })
  assert.equal(created.status, 202, JSON.stringify(created.data))
  const job = await f.waitFor('image', created.data.id)
  assert.equal(job.state, JOB_STATES.SUCCEEDED, JSON.stringify(job))
  assert.equal(job.params.sceneSource, 'committed_3d_scene')
  assert.equal(job.params.sceneObjectCount, 1)
  assert.deepEqual(job.params.scene.objects[0].transform.position, [2, 1, 0])
  const expected = f.app.imageStudio.generate({ prompt: 'different text cannot replace an edited scene', tier: 'lite', seed: 7, scene })
  const content = await f.request('GET', `/api/image/jobs/${job.id}/content`)
  assert.deepEqual(content.bytes, expected.png, 'the submitted scene must reach the renderer, not only provenance metadata')
  assert.equal(job.result.model, 'klyvaron-lite-image')
})

test('editable scene timeline clips are validated and retained in video render provenance', async (t) => {
  const f = await fixture(t)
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
        { id: 'clip-a', kind: 'scene', startFrame: 0, duration: 45, payload: { prompt: 'a house on a coast', durationMs: 1500 } },
        { id: 'clip-b', kind: 'scene', startFrame: 45, duration: 45, payload: { prompt: 'a boat at sunset', durationMs: 1500 } },
      ],
      keyframes: [],
    }],
  }
  const created = await f.request('POST', '/api/video/storyboard', {
    model: 'klyvaron-lite-video',
    shots: [{ prompt: 'fallback shot', durationMs: 3000 }],
    timeline,
  })
  assert.equal(created.status, 202, JSON.stringify(created.data))
  const job = await f.waitFor('video', created.data.id)
  assert.equal(job.state, JOB_STATES.SUCCEEDED, JSON.stringify(job))
  assert.deepEqual(job.params.timeline, timeline)
  assert.match(job.params.prompt, /a house on a coast/)
  assert.match(job.params.prompt, /a boat at sunset/)
})

test('native model and tier mismatches fail closed without creating jobs', async (t) => {
  const f = await fixture(t)
  const image = await f.request('POST', '/api/image/generate', { prompt: 'a tree', model: 'klyvaron-max-image', tier: 'lite' })
  assert.equal(image.status, 409, JSON.stringify(image.data))
  const video = await f.request('POST', '/api/video/generate', { prompt: 'a tree moves', model: 'klyvaron-pro-video', tier: 'max' })
  assert.equal(video.status, 409, JSON.stringify(video.data))
  const hiddenFallback = await f.request('POST', '/api/image/generate', { prompt: 'a tree', model: 'klyvaron-pro-image', provider: 'openai-images' })
  assert.equal(hiddenFallback.status, 409, JSON.stringify(hiddenFallback.data))
})

test('native media routes attach explicitly selected document references without persisting document text', async (t) => {
  const f = await fixture(t)
  const reference = { id: 'brief-001', filename: 'design-brief.txt', content: 'A red car in front of a coastal lighthouse.' }
  const created = await f.request('POST', '/api/image/generate', {
    prompt: 'A coastal scene', model: 'klyvaron-lite-image', seed: 9, references: [reference],
  })
  assert.equal(created.status, 202, JSON.stringify(created.data))
  const job = await f.waitFor('image', created.data.id)
  assert.equal(job.state, JOB_STATES.SUCCEEDED, JSON.stringify(job))
  assert.equal(job.params.referenceCount, 1)
  assert.equal(job.params.referenceChars, reference.content.length)
  assert.deepEqual(job.params.referenceFilenames, ['design-brief.txt'])
  assert.match(job.params.referenceDigest, /^[0-9a-f]{64}$/)
  assert.match(job.params.appliedPromptDigest, /^[0-9a-f]{64}$/)
  assert.equal(JSON.stringify(job.params).includes(reference.content), false)

  const oversized = await f.request('POST', '/api/image/generate', {
    prompt: 'A coastal scene', model: 'klyvaron-lite-image',
    references: [{ id: 'large-001', filename: 'large.txt', content: 'x'.repeat(4001) }],
  })
  assert.equal(oversized.status, 400, JSON.stringify(oversized.data))
})

test('invalid scenes, invalid timelines and missing external consent fail closed', async (t) => {
  const f = await fixture(t)
  const stale = await f.request('POST', '/api/image/generate', { prompt: 'a tree', provider: 'openai-images', model: 'foo', authorization: { remoteMediaConfirmed: true, providerRevision: -1 } })
  assert.equal(stale.status, 409)
  assert.equal(stale.data.error, 'provider_changed')
  const staleVideo = await f.request('POST', '/api/video/generate', { prompt: 'a tree', provider: 'veo', model: 'foo', authorization: { remoteMediaConfirmed: true, providerRevision: -1 } })
  assert.equal(staleVideo.status, 409)
  assert.equal(staleVideo.data.error, 'provider_changed')
  const invalidScene = await f.request('POST', '/api/image/generate', { prompt: 'a tree', model: 'klyvaron-lite-image', scene: { version: 7, objects: [] } })
  assert.notEqual(invalidScene.status, 202)
  const externalWithoutConsent = await f.request('POST', '/api/image/generate', { prompt: 'a tree', provider: 'openai-images', model: 'foo' })
  assert.equal(externalWithoutConsent.status, 403, JSON.stringify(externalWithoutConsent.data))
  const badTimeline = await f.request('POST', '/api/video/storyboard', {
    shots: [{ prompt: 'Opening coast', durationMs: 3000 }],
    timeline: { tracks: [{ kind: 'scene', locked: false, hidden: false, clips: [{ kind: 'scene', startFrame: 5, duration: 2, payload: { prompt: 'wrong', durationMs: 1000 } }] }] },
    fps: 30, model: 'klyvaron-lite-video',
  })
  assert.notEqual(badTimeline.status, 202)
})

test('independent native profile metadata survives active external media routes and all six exact IDs render', async t => {
  const f = await fixture(t)
  // Saved synthetic connections only; never test or contact their endpoints.
  for (const [id, modality] of [['openai-images', 'image'], ['veo', 'video']]) {
    f.app.store.saveConnection(id, { baseUrl: 'https://fixture.invalid', key: f.app.store.seal('synthetic-studio-key'), models: [`fixture-${modality}`] }, { activate: false })
    f.app.store.activate(id, { modality })
  }
  f.app.store.saveConnection('ollama', { baseUrl: 'http://127.0.0.1:1', models: ['fixture-chat'], selectedModel: 'fixture-chat' })
  const ready = (await f.request('GET', '/api/ready')).data
  assert.equal(ready.media.image.connectionId, 'openai-images')
  assert.equal(ready.media.video.connectionId, 'veo')
  for (const kind of ['image', 'video']) {
    assert.deepEqual(ready.klyvaron.modelIdentities[kind], ['lite', 'pro', 'max'].map(tier => `klyvaron-${tier}-${kind}`))
    const previous = f.app.store.public()
    const selected = await f.request('PUT', '/api/providers/active', { id: 'klyvaron-native', modality: kind })
    assert.equal(selected.status, 200, JSON.stringify(selected.data))
    assert.equal(selected.data.kind, 'ollama', 'native selection never replaces Chat')
    assert.equal(selected.data.revision, previous.revision + 1)
    assert.equal(selected.data.connections.length, previous.connections.length, 'saved external credentials are retained')
    assert.equal((await f.request('GET', '/api/ready')).data.media[kind].connectionId, 'klyvaron-native')
    if (kind === 'image') assert.equal(selected.data.activeByModality.video, 'veo', 'other modality is untouched')
    const revision = f.app.store.revision
    for (const invalid of [{ id: 'klyvaron-native' }, { id: 'klyvaron-native', modality: 'chat' }]) {
      assert.equal((await f.request('PUT', '/api/providers/active', invalid)).status, 400)
      assert.equal(f.app.store.revision, revision)
    }
    for (const model of ready.klyvaron.modelIdentities[kind]) {
      const created = await f.request('POST', `/api/${kind}/generate`, { provider: 'klyvaron-native', model, prompt: 'a house on a coast, wide shot', ...(kind === 'video' ? { frames: 4, fps: 4 } : {}) })
      assert.equal(created.status, 202, JSON.stringify(created.data))
      const job = await f.waitFor(kind, created.data.id, 30000)
      assert.equal(job.state, JOB_STATES.SUCCEEDED, JSON.stringify(job))
      assert.equal(job.result.model, model)
      assert.equal(job.params.provider, 'klyvaron-native')
      assert.ok(job.artifact.byteLength > 0)
    }
  }
})
