// HSG Klyvaron Image engine tests (Directive §4, Phase 4).
//
// Asserts the three image tiers are bounded resource profiles over the shared
// renderer (not trained checkpoints), that generation is deterministic, that
// output is a real PNG, and that the engine is fail-closed.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  IMAGE_TIERS,
  IMAGE_TIER_IDS,
  imageTier,
  generateImage,
  generateImagePng,
  encodePng,
} from '../src/klyvaron/hsg/image-engine.mjs'

test('the three image tiers are bounded resource profiles, not checkpoints', () => {
  assert.deepEqual(IMAGE_TIER_IDS, ['lite', 'pro', 'max'])
  for (const id of IMAGE_TIER_IDS) {
    const tier = IMAGE_TIERS[id]
    assert.equal(tier.tier, id)
    assert.match(tier.modelId, /^klyvaron-(lite|pro|max)-image$/)
    // No parameter count or weight claim anywhere in a tier record.
    assert.equal(tier.parameters, undefined)
    assert.equal(tier.weights, undefined)
    assert.ok(tier.resolution.width > 0 && tier.resolution.height > 0)
  }
  // Resolution increases with tier (lite < pro < max).
  assert.ok(IMAGE_TIERS.lite.resolution.width < IMAGE_TIERS.pro.resolution.width)
  assert.ok(IMAGE_TIERS.pro.resolution.width < IMAGE_TIERS.max.resolution.width)
})

test('imageTier refuses unknown tiers (fail-closed)', () => {
  assert.throws(() => imageTier('nonsense'), /unknown image tier/)
})

test('generateImage produces a real pixel buffer at the tier resolution', () => {
  for (const id of IMAGE_TIER_IDS) {
    const image = generateImage({ prompt: 'a house on a coast at sunset', tier: id, seed: 7 })
    assert.equal(image.tier, id)
    assert.equal(image.width, IMAGE_TIERS[id].resolution.width)
    assert.equal(image.height, IMAGE_TIERS[id].resolution.height)
    assert.equal(image.pixels.length, image.width * image.height * 4)
    assert.match(image.digest, /^[0-9a-f]{64}$/)
  }
})

test('generation is deterministic and reproducible at a tier', () => {
  const a = generateImage({ prompt: 'a forest with a tree, wide shot', tier: 'pro', seed: 3 })
  const b = generateImage({ prompt: 'a forest with a tree, wide shot', tier: 'pro', seed: 3 })
  assert.equal(a.digest, b.digest)
  assert.deepEqual(a.pixels, b.pixels)
  // A different seed produces a different image.
  const c = generateImage({ prompt: 'a forest with a tree, wide shot', tier: 'pro', seed: 4 })
  assert.notEqual(a.digest, c.digest)
})

test('different prompts produce different images (not a hardcoded demo)', () => {
  const a = generateImage({ prompt: 'a house on a coast', tier: 'pro', seed: 1 })
  const b = generateImage({ prompt: 'a car on a city street at night', tier: 'pro', seed: 1 })
  assert.notEqual(a.digest, b.digest)
})

test('the image is not a uniform sky — geometry is actually rendered', () => {
  const image = generateImage({ prompt: 'a red car on a city street, wide shot', tier: 'pro', seed: 5 })
  const sky = [140, 178, 217]
  let nonSky = 0
  for (let i = 0; i < image.pixels.length; i += 4) {
    if (Math.abs(image.pixels[i] - sky[0]) > 20 || Math.abs(image.pixels[i + 1] - sky[1]) > 20) nonSky++
  }
  assert.ok(nonSky > 0, 'the rendered image must contain geometry, not only sky')
})

test('the max tier renders at higher resolution than lite', () => {
  const lite = generateImage({ prompt: 'a mountain scene', tier: 'lite', seed: 2 })
  const max = generateImage({ prompt: 'a mountain scene', tier: 'max', seed: 2 })
  assert.ok(max.width > lite.width)
})

test('generateImage refuses an empty prompt (fail-closed)', () => {
  assert.throws(() => generateImage({ prompt: '', tier: 'pro' }), /non-empty prompt/)
  assert.throws(() => generateImage({ prompt: '   ' }), /non-empty prompt/)
})

test('an edited workspace scene is composed with prompt-generated objects', () => {
  const workspace = {
    version: 1,
    world: { name: 'RAGAM Image Workspace', seed: 3 },
    objects: [{
      id: 'editor-cube', kind: 'primitive', name: 'Editor Cube',
      geometry: { type: 'box', params: { width: 2, height: 2, depth: 2 } },
      transform: { position: [0, 1, 0], rotation: [20, 30, 0], scale: [1, 1, 1] },
      material: { color: [0.3, 0.5, 0.8] },
    }],
    camera: { transform: { position: [0, 3.5, 8], rotation: [0, 0, 0], scale: [1, 1, 1] } },
    render: { width: 512, height: 512 },
  }
  const image = generateImage({ prompt: 'a red car beside a lighthouse on a coast', tier: 'lite', seed: 3, scene: workspace })
  assert.equal(image.compilation.source, 'prompt_plus_workspace_scene')
  assert.equal(image.compilation.workspaceObjectCount, 1)
  assert.ok(image.compilation.promptObjectCount > 0)
  assert.match(image.sceneDigest, /^[0-9a-f]{64}$/)
})

test('encodePng produces a valid PNG file', () => {
  // A 2x2 red image.
  const pixels = new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255])
  const png = encodePng(pixels, 2, 2)
  assert.ok(png.length > 0)
  // PNG signature.
  assert.deepEqual([...png.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  // Contains IHDR and IEND chunks.
  assert.ok(png.includes(Buffer.from('IHDR')))
  assert.ok(png.includes(Buffer.from('IEND')))
})

test('encodePng refuses a malformed buffer (fail-closed)', () => {
  assert.throws(() => encodePng(new Uint8ClampedArray(8), 2, 2), /RGBA buffer/)
})

test('generateImagePng returns a PNG buffer and is deterministic', () => {
  const a = generateImagePng({ prompt: 'a boat on the sea', tier: 'lite', seed: 9 })
  const b = generateImagePng({ prompt: 'a boat on the sea', tier: 'lite', seed: 9 })
  assert.ok(a.png.length > 0)
  assert.deepEqual([...a.png.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  assert.equal(a.digest, b.digest)
  assert.equal(Buffer.compare(a.png, b.png), 0)
})
