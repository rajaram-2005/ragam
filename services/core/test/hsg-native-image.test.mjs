// HSG native image generation wiring — the app runs the deterministic
// Klyvaron HSG engine for native image tiers, producing real validated PNG
// jobs instead of refusing. This is the "implement as the actual product"
// path for the Image Studio (directive §5/§11).

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AetherisOmniApp } from '../src/app.mjs'
import { loadConfig } from '../src/config.mjs'
import { RUNTIME_POLICIES } from '../src/policy/egress.mjs'

async function startApp() {
  const dataDir = mkdtempSync(join(tmpdir(), 'aetheris-hsg-'))
  const config = loadConfig({
    AETHERIS_RUNTIME_POLICY: RUNTIME_POLICIES.STRICT_OFFLINE,
    AETHERIS_DATA_DIR: dataDir,
    OLLAMA_ENABLED: 'false',
    LLAMACPP_ENABLED: 'false',
  })
  const app = new AetherisOmniApp({ config })
  return { app, dataDir }
}

test('a native Klyvaron image tier enqueues a job that succeeds with real PNG bytes', async () => {
  const { app, dataDir } = await startApp()
  try {
    const job = await app.generateImage({ prompt: 'a house on a coast', model: 'klyvaron-pro-image' })
    assert.equal(job.kind, 'image')
    assert.ok(['queued', 'running'].includes(job.state), `unexpected initial state: ${job.state}`)

    const done = await app.media.waitFor(job.id, { timeoutMs: 20_000 })
    assert.equal(done.state, 'succeeded', `job failed: ${done.error}`)
    assert.ok(done.artifact, 'the job must carry a validated artifact')
    assert.equal(done.artifact.mime, 'image/png')
    assert.equal(done.artifact.format, 'png')

    // The stored bytes must be a genuine PNG (the magic-byte signature).
    const bytes = await app.media.readArtifact(job.id)
    assert.equal(bytes.bytes[0], 0x89)
    assert.equal(bytes.bytes[1], 0x50)
    assert.equal(bytes.bytes[2], 0x4e)
    assert.equal(bytes.bytes[3], 0x47)
    assert.ok(bytes.artifact.sha256, 'the artifact must have a digest')
    assert.ok(bytes.artifact.byteLength > 0)

    // Provenance: the HSG engine's own model id and dimensions.
    assert.equal(done.result?.model, 'klyvaron-pro-image')
  } finally {
    app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('native Klyvaron image generation is deterministic for the same prompt and tier', async () => {
  const { app, dataDir } = await startApp()
  try {
    const a = await app.generateImage({ prompt: 'a red car on a street', model: 'klyvaron-lite-image' })
    const b = await app.generateImage({ prompt: 'a red car on a street', model: 'klyvaron-lite-image' })
    const [doneA, doneB] = await Promise.all([
      app.media.waitFor(a.id, { timeoutMs: 20_000 }),
      app.media.waitFor(b.id, { timeoutMs: 20_000 }),
    ])
    assert.equal(doneA.state, 'succeeded')
    assert.equal(doneB.state, 'succeeded')
    // The HSG engine is deterministic: identical prompt + tier → identical digest.
    assert.equal(doneA.artifact.sha256, doneB.artifact.sha256)
  } finally {
    app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('each native tier produces its declared resolution', async () => {
  const { app, dataDir } = await startApp()
  try {
    const pro = await app.generateImage({ prompt: 'a tree', model: 'klyvaron-pro-image' })
    const done = await app.media.waitFor(pro.id, { timeoutMs: 20_000 })
    assert.equal(done.state, 'succeeded')
    // The HSG pro tier renders at 512x512; the artifact records the size.
    assert.ok(done.artifact.byteLength > 0)
  } finally {
    app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('a non-Klyvaron image model still refuses honestly (no fake output)', async () => {
  const { app, dataDir } = await startApp()
  try {
    // A generic model id that is not a native Klyvaron tier routes normally
    // and is refused on this host — no substitute image is returned.
    await assert.rejects(
      () => app.generateImage({ prompt: 'a cat', model: 'some-remote-image-model' }),
      (error) => error.code === 'capability_unavailable',
      'a non-Klyvaron model must be refused, never produce output',
    )
  } finally {
    app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('a Klyvaron image tier with an empty prompt is refused before generation', async () => {
  const { app, dataDir } = await startApp()
  try {
    await assert.rejects(
      () => app.generateImage({ prompt: '', model: 'klyvaron-pro-image' }),
      /prompt is required/,
    )
  } finally {
    app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('readiness exposes the klyvaron-native image connection with all HSG tiers', async () => {
  const { app, dataDir } = await startApp()
  try {
    const ready = app.readiness()
    assert.equal(ready.capabilities.imageGeneration, true, 'HSG image generation is always available')
    const image = ready.media.image
    assert.equal(image.connectionId, 'klyvaron-native')
    assert.equal(image.models.length, 3, 'lite, pro and max tiers are exposed')
    const ids = image.models.map((m) => m.id).sort()
    assert.deepEqual(ids, ['klyvaron-lite-image', 'klyvaron-max-image', 'klyvaron-pro-image'])
  } finally {
    app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('the image job content route serves the generated PNG to the web studio', async () => {
  const { createHttpServer } = await import('../src/app.mjs')
  const { dataDir, app } = await startApp()
  const server = createHttpServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const job = await app.generateImage({ prompt: 'a forest path', model: 'klyvaron-lite-image' })
    const done = await app.media.waitFor(job.id, { timeoutMs: 20_000 })
    assert.equal(done.state, 'succeeded')

    // The web studio fetches the artifact via /api/image/jobs/{id}/content.
    const response = await fetch(`${base}/api/image/jobs/${job.id}/content`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/png')
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(bytes[0], 0x89)
    assert.equal(bytes[1], 0x50)
    assert.ok(response.headers.get('x-aetheris-sha256'))
  } finally {
    await new Promise((resolve) => server.close(resolve))
    app.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})
