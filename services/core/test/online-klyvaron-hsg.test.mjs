// Native Klyvaron HSG route integration: no provider credentials, weights or network calls.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { OnlineApp } from '../src/online/app.mjs'
import { JOB_STATES } from '../src/media/jobs.mjs'

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
const close = (server) => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) })

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-hsg-native-'))
  const server = createServer()
  const app = new OnlineApp({ dataDir: dir })
  const url = await listen(app.server())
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
  t.after(async () => {
    await close(app.serverInstance ?? server).catch(() => {})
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

test('native model and tier mismatches fail closed without creating jobs', async (t) => {
  const f = await fixture(t)
  const image = await f.request('POST', '/api/image/generate', { prompt: 'a tree', model: 'klyvaron-max-image', tier: 'lite' })
  assert.equal(image.status, 409, JSON.stringify(image.data))
  const video = await f.request('POST', '/api/video/generate', { prompt: 'a tree moves', model: 'klyvaron-pro-video', tier: 'max' })
  assert.equal(video.status, 409, JSON.stringify(video.data))
  const hiddenFallback = await f.request('POST', '/api/image/generate', { prompt: 'a tree', model: 'klyvaron-pro-image', provider: 'comfyui' })
  assert.equal(hiddenFallback.status, 409, JSON.stringify(hiddenFallback.data))
})
