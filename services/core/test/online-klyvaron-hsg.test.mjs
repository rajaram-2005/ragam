// Native Klyvaron HSG route integration: no provider credentials, weights or network calls.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OnlineApp } from '../src/online/app.mjs'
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
      headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const bytes = Buffer.from(await response.arrayBuffer())
    let data
    try { data = JSON.parse(bytes.toString('utf8')) } catch { data = bytes.toString('utf8') }
    return { status: response.status, data, bytes, headers: response.headers }
  }
  const account = { email: 'native-hsg@example.test', password: 'a-long-native-hsg-password' }
  let auth = await request('POST', '/api/auth/register', account)
  if (auth.status !== 201) auth = await request('POST', '/api/auth/login', account)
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
  t.after(async () => { await close(server).catch(() => {}); app.close(); rmSync(dir, { recursive: true, force: true }) })
  return { app, request, waitFor }
}

const scene = {
  version: 1, world: { name: 'workspace', seed: 7 },
  objects: [{
    id: 'box-1', kind: 'primitive', name: 'Edited Box',
    geometry: { type: 'box', params: { width: 2, height: 2, depth: 2 } },
    transform: { position: [0, 1, 0], rotation: [10, 20, 0], scale: [1, 1, 1] },
    material: { color: [0.3, 0.5, 0.8] },
  }],
  render: { width: 256, height: 256 },
}

test('readiness exposes native local generation and separate external adapters', async (t) => {
  const f = await fixture(t)
  const ready = await f.request('GET', '/api/ready')
  assert.equal(ready.status, 200, JSON.stringify(ready.data))
  assert.equal(ready.data.capabilities.imageGeneration, true)
  assert.equal(ready.data.capabilities.videoGeneration, true)
  assert.equal(ready.data.media.image.connectionId, 'klyvaron-native')
  assert.equal(ready.data.media.video.connectionId, 'klyvaron-native')
  assert.deepEqual(ready.data.media.image.models, ['klyvaron-lite-image', 'klyvaron-pro-image', 'klyvaron-max-image'])
  assert.deepEqual(ready.data.media.video.models, ['klyvaron-lite-video', 'klyvaron-pro-video', 'klyvaron-max-video'])
  assert.equal(ready.data.klyvaron.generationMode, 'native-procedural')
  assert.equal(ready.data.klyvaron.generativeWeightsRequired, false)
  assert.equal(ready.data.klyvaron.externalGenerationServicesRequired, false)
})

test('native image route stores a PNG and hashes the edited scene', async (t) => {
  const f = await fixture(t)
  const created = await f.request('POST', '/api/image/generate', { prompt: 'a house on a coast', model: 'klyvaron-lite-image', seed: 7, scene })
  assert.equal(created.status, 202, JSON.stringify(created.data))
  const job = await f.waitFor('image', created.data.id)
  assert.equal(job.state, JOB_STATES.SUCCEEDED, JSON.stringify(job))
  assert.equal(job.params.provider, 'klyvaron-native')
  assert.equal(job.params.model, 'klyvaron-lite-image')
  assert.ok(job.params.sceneDigest)
  assert.equal(job.artifact.format, 'png')
  assert.equal(job.artifact.mime, 'image/png')
  const content = await f.request('GET', `/api/image/jobs/${job.id}/content`)
  assert.equal(content.status, 200)
  assert.equal(content.headers.get('content-type'), 'image/png')
  assert.deepEqual(content.bytes.subarray(0, 8), Buffer.from([137,80,78,71,13,10,26,10]))
})

test('native video route stores and serves an MP4', async (t) => {
  const f = await fixture(t)
  const created = await f.request('POST', '/api/video/generate', { prompt: 'a house on a coast, wide shot', model: 'klyvaron-lite-video', seed: 7, frames: 4, fps: 4 })
  assert.equal(created.status, 202, JSON.stringify(created.data))
  const job = await f.waitFor('video', created.data.id)
  assert.equal(job.state, JOB_STATES.SUCCEEDED, JSON.stringify(job))
  assert.equal(job.params.provider, 'klyvaron-native')
  assert.equal(job.params.model, 'klyvaron-lite-video')
  assert.equal(job.artifact.format, 'mp4')
  const content = await f.request('GET', `/api/video/jobs/${job.id}/content`)
  assert.equal(content.status, 200)
  assert.equal(content.headers.get('content-type'), 'video/mp4')
  assert.equal(content.bytes.subarray(4, 8).toString('ascii'), 'ftyp')
})

test('native storyboard renders submitted editable scene clips', async (t) => {
  const f = await fixture(t)
  const shots = [{ prompt: 'A wide view of a coastline', durationMs: 3000 }, { prompt: 'A close view of waves', durationMs: 2000 }]
  const timeline = {
    tracks: [{
      id: 'scene-track', kind: 'scene', name: 'Scene', locked: false, hidden: false,
      clips: [
        { id: 'clip-1', kind: 'scene', startFrame: 0, duration: 90, payload: { prompt: shots[0].prompt, durationMs: 3000 } },
        { id: 'clip-2', kind: 'scene', startFrame: 90, duration: 60, payload: { prompt: shots[1].prompt, durationMs: 2000 } },
      ], keyframes: [],
    }],
    totalFrames: 150, durationMs: 150 * 33.333,
  }
  const created = await f.request('POST', '/api/video/storyboard', { shots, timeline, fps: 30, model: 'klyvaron-lite-video' })
  assert.equal(created.status, 202, JSON.stringify(created.data))
  const job = await f.waitFor('video', created.data.id)
  assert.equal(job.state, JOB_STATES.SUCCEEDED, JSON.stringify(job))
  assert.equal(job.params.timelineDigest?.length, 64)
  assert.equal(job.params.storyboard.length, 2)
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
  const invalidScene = await f.request('POST', '/api/image/generate', { prompt: 'a tree', model: 'klyvaron-lite-image', scene: { version: 7, objects: [] } })
  assert.notEqual(invalidScene.status, 202)
  const externalWithoutConsent = await f.request('POST', '/api/image/generate', { prompt: 'a tree', provider: 'comfyui', model: 'foo', localOnly: false })
  assert.equal(externalWithoutConsent.status, 403, JSON.stringify(externalWithoutConsent.data))
  const badTimeline = await f.request('POST', '/api/video/storyboard', {
    shots: [{ prompt: 'Opening coast', durationMs: 3000 }],
    timeline: { tracks: [{ kind: 'scene', locked: false, hidden: false, clips: [{ kind: 'scene', startFrame: 5, duration: 2, payload: { prompt: 'wrong', durationMs: 1000 } }] }] },
    fps: 30, model: 'klyvaron-lite-video',
  })
  assert.notEqual(badTimeline.status, 202)
})
