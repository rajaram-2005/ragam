// HSG materials, lighting and rendering tests (Directive §3, Phase 3).
//
// Asserts the material model, lighting model and the deterministic software
// rasterizer produce real, reproducible pixel output from a procedural scene —
// not a hardcoded demo image, and not a neural render.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  normalizeMaterial,
  parseColor,
  shade,
  defaultMaterial,
} from '../src/klyvaron/hsg/materials.mjs'
import {
  normalizeLighting,
  lightAt,
  isShadowed,
  rayTriangle,
} from '../src/klyvaron/hsg/lighting.mjs'
import { renderScene } from '../src/klyvaron/hsg/render.mjs'
import { generateScene } from '../src/klyvaron/hsg/core.mjs'

// ---------- materials ----------

test('materials parse hex colours and clamp physical parameters', () => {
  assert.deepEqual(parseColor('#ff0000'), [1, 0, 0])
  assert.deepEqual(parseColor('#0f0'), [0, 1, 0])
  assert.deepEqual(parseColor('not-a-colour'), [0.5, 0.5, 0.5])
  const m = normalizeMaterial({ color: '#336699', roughness: 5, metalness: -1, emissive: 2 })
  assert.deepEqual(m.color, [0.2, 0.4, 0.6])
  assert.equal(m.roughness, 1)
  assert.equal(m.metalness, 0)
  assert.equal(m.emissive, 1)
})

test('a default material is matte and non-emissive', () => {
  const m = defaultMaterial()
  assert.equal(m.shading, 'lambert')
  assert.equal(m.emissive, 0)
  assert.equal(m.opacity, 1)
})

test('shading applies diffuse light and respects surface orientation', () => {
  const mat = normalizeMaterial({ color: '#ffffff', roughness: 0.8 })
  const light = { color: [1, 1, 1], intensity: 1, ambient: 0.2, direction: [0, -1, 0] }
  // Surface facing up toward the light is bright.
  const up = shade(mat, light, { normal: [0, 1, 0], view: [0, 0, 1] })
  assert.ok(up[0] > 0.9)
  // Surface facing away is dark (ambient only).
  const down = shade(mat, light, { normal: [0, -1, 0], view: [0, 0, 1] })
  assert.ok(down[0] < 0.3)
})

// ---------- lighting ----------

test('lighting normalises a scene descriptor into ambient + directional lights', () => {
  const l = normalizeLighting({ ambient: 0.3, sun: { intensity: 0.9, direction: [0, -1, 0] } })
  assert.equal(l.ambient, 0.3)
  assert.equal(l.lights.length, 1)
  assert.equal(l.lights[0].intensity, 0.9)
  assert.deepEqual(l.lights[0].direction, [0, -1, 0])
})

test('lightAt sums ambient and directional contributions', () => {
  const l = normalizeLighting({ ambient: 0.2, sun: { intensity: 1, direction: [0, -1, 0] } })
  const up = lightAt(l, [0, 1, 0])
  assert.ok(up.intensity > 1)
  const away = lightAt(l, [0, -1, 0])
  assert.equal(away.intensity, 0.2)
})

test('ray-triangle intersection reports hits and misses', () => {
  const a = [0, 0, 0]
  const b = [1, 0, 0]
  const c = [0, 1, 0]
  // Ray from above-below, crossing the triangle's plane at an interior point.
  assert.ok(rayTriangle([0.3, -1, 1], [0, 1, -1], a, b, c) > 0)
  // Ray parallel to the triangle plane misses.
  assert.equal(rayTriangle([2, 0, -1], [0, 0, 1], a, b, c), -1)
})

// ---------- rendering ----------

test('the renderer produces a real, bounded RGBA pixel buffer', () => {
  const scene = generateScene({ kind: 'landscape', seed: 1, objectCount: 8 })
  const out = renderScene(scene, { width: 64, height: 64 })
  assert.equal(out.width, 64)
  assert.equal(out.height, 64)
  assert.equal(out.pixels.length, 64 * 64 * 4)
  assert.match(out.digest, /^[0-9a-f]{64}$/)
})

test('rendering is deterministic and reproducible', () => {
  const scene = generateScene({ kind: 'product', seed: 2, objectCount: 6 })
  const a = renderScene(scene, { width: 48, height: 48 })
  const b = renderScene(scene, { width: 48, height: 48 })
  assert.equal(a.digest, b.digest)
  assert.deepEqual(a.pixels, b.pixels)
})

test('different scenes render to different pixels (not a hardcoded demo)', () => {
  const sceneA = generateScene({ kind: 'landscape', seed: 1, objectCount: 8 })
  const sceneB = generateScene({ kind: 'product', seed: 2, objectCount: 8 })
  const a = renderScene(sceneA, { width: 48, height: 48 })
  const b = renderScene(sceneB, { width: 48, height: 48 })
  assert.notEqual(a.digest, b.digest)
})

test('a scene with geometry actually changes pixels from the empty sky', () => {
  const scene = generateScene({ kind: 'product', seed: 3, objectCount: 10 })
  const out = renderScene(scene, { width: 48, height: 48 })
  // The output must not be uniform sky — geometry must have been drawn.
  const first = [out.pixels[0], out.pixels[1], out.pixels[2]]
  let nonSky = 0
  for (let i = 0; i < out.pixels.length; i += 4) {
    const px = [out.pixels[i], out.pixels[i + 1], out.pixels[i + 2]]
    if (Math.abs(px[0] - first[0]) > 4 || Math.abs(px[1] - first[1]) > 4 || Math.abs(px[2] - first[2]) > 4) nonSky++
  }
  assert.ok(nonSky > 0, 'geometry must draw pixels distinct from the sky background')
})

test('render resolution is clamped to the documented bounds', () => {
  const scene = generateScene({ kind: 'abstract', seed: 1, objectCount: 4 })
  const out = renderScene(scene, { width: 99999, height: 99999 })
  assert.ok(out.width <= 1024)
  assert.ok(out.height <= 1024)
})

test('the renderer refuses a scene without objects (fail-closed)', () => {
  assert.throws(() => renderScene({ objects: 'nope' }), /objects array/)
})
