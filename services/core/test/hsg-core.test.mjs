// HSG shared core tests (Directive §3.2, Phase 1).
//
// Asserts the shared engine foundation is deterministic, seedable,
// model-independent, and bounded.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  HSG_MODEL_IDENTITIES,
  isHsgModelIdentity,
  createRng,
  createSceneRng,
  buildScene,
  generateScene,
} from '../src/klyvaron/hsg/core.mjs'
import { parseScene } from '../src/klyvaron/hsg/schema.mjs'

test('the six HSG model identities are exactly the model-independent engines', () => {
  assert.deepEqual(
    HSG_MODEL_IDENTITIES.slice().sort(),
    ['klyvaron-lite-image', 'klyvaron-lite-video', 'klyvaron-max-image', 'klyvaron-max-video', 'klyvaron-pro-image', 'klyvaron-pro-video'].sort(),
  )
  assert.equal(HSG_MODEL_IDENTITIES.length, 6)
  assert.equal(isHsgModelIdentity('klyvaron-pro-video'), true)
  assert.equal(isHsgModelIdentity('klyvaron-audio'), false)
  assert.equal(isHsgModelIdentity('fal-kling-video'), false)
})

test('the seeded PRNG is fully reproducible for the same seed', () => {
  const a = createRng(1234)
  const b = createRng(1234)
  const seqA = [a(), a(), a(), a(), a()]
  const seqB = [b(), b(), b(), b(), b()]
  assert.deepEqual(seqA, seqB)
  assert.ok(seqA.every((v) => v >= 0 && v < 1))
  assert.notDeepEqual(seqA, createRng(999)())
})

test('scene RNG is deterministic and tag-separated', () => {
  const a = createSceneRng(7, 'x')
  const b = createSceneRng(7, 'x')
  const c = createSceneRng(7, 'y')
  const draw = (r) => [r(), r(), r()]
  assert.deepEqual(draw(a), draw(b))
  assert.notDeepEqual(draw(a), draw(c))
})

test('buildScene constructs a validated, normalized scene', () => {
  const scene = buildScene({
    seed: 5,
    world: { name: 'Test world', seed: 5 },
    objects: [{ id: 'a', kind: 'primitive', transform: { x: 1, y: 2, z: 3 } }],
  })
  assert.equal(scene.objects[0].transform.position[0], 1)
  assert.equal(scene.objects[0].transform.position[2], 3)
  assert.equal(scene.world.name, 'Test world')
})

test('generateScene is deterministic and reproducible', () => {
  const s1 = generateScene({ kind: 'landscape', seed: 11, objectCount: 20 })
  const s2 = generateScene({ kind: 'landscape', seed: 11, objectCount: 20 })
  const text1 = JSON.stringify(s1)
  const text2 = JSON.stringify(s2)
  assert.equal(text1, text2)
  // Different seed → different scene.
  const s3 = generateScene({ kind: 'landscape', seed: 12, objectCount: 20 })
  assert.notEqual(text1, JSON.stringify(s3))
})

test('generateScene produces a scene that re-validates from serialization', () => {
  const scene = generateScene({ kind: 'product', seed: 3, objectCount: 15 })
  const reparsed = parseScene(JSON.stringify(scene))
  assert.deepEqual(reparsed, scene)
})

test('generateScene refuses unknown kinds (fail-closed)', () => {
  assert.throws(() => generateScene({ kind: 'nonsense' }), /unknown scene kind/)
})

test('generateScene stays bounded on object count', () => {
  const scene = generateScene({ kind: 'abstract', seed: 1, objectCount: 99999 })
  assert.ok(scene.objects.length <= 512)
})
