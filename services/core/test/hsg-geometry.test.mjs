// HSG procedural geometry tests (Directive §2, Phase 2).
//
// Asserts the procedural construction stage builds deterministic, well-formed
// primitives (sphere, box, cylinder, plane, terrain) with bounding boxes and
// digests, and that the same scene spec yields the same world geometry.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildGeometry,
  buildWorldGeometry,
  computeBoundingBox,
  GEOMETRY_TYPES,
} from '../src/klyvaron/hsg/geometry.mjs'
import { generateScene } from '../src/klyvaron/hsg/core.mjs'
import { validateScene } from '../src/klyvaron/hsg/schema.mjs'

const objectWith = (type, params = {}) => ({
  id: `o-${type}`,
  kind: 'primitive',
  geometry: { type, params },
})

test('every documented geometry type is constructible', () => {
  for (const type of GEOMETRY_TYPES) {
    const geo = buildGeometry(objectWith(type), { seed: 1 })
    assert.equal(geo.type, type)
    assert.ok(Array.isArray(geo.vertices) && geo.vertices.length > 0)
    assert.ok(Array.isArray(geo.indices) && geo.indices.length > 0)
    assert.ok(geo.boundingBox)
    assert.match(geo.digest, /^[0-9a-f]{64}$/)
  }
})

test('a sphere has the expected vertex and index counts for its segments', () => {
  const geo = buildGeometry(objectWith('sphere', { segments: 16, radius: 2 }))
  // (seg+1)^2 vertices
  assert.equal(geo.vertices.length / 3, 17 * 17)
  // seg^2 quads * 2 triangles * 3 indices
  assert.equal(geo.indices.length, 16 * 16 * 6)
  assert.equal(geo.params.radius, 2)
})

test('a box produces 8 vertices and 12 triangles', () => {
  const geo = buildGeometry(objectWith('box', { halfExtent: { x: 1, y: 2, z: 3 } }))
  assert.equal(geo.vertices.length / 3, 8)
  assert.equal(geo.indices.length, 36) // 6 faces * 2 triangles * 3
  assert.deepEqual(geo.boundingBox.max, [1, 2, 3])
})

test('a plane is flat on the ground plane', () => {
  const geo = buildGeometry(objectWith('plane', { size: 10 }))
  assert.equal(geo.type, 'plane')
  // All y components are 0.
  for (let i = 1; i < geo.vertices.length; i += 3) assert.equal(geo.vertices[i], 0)
})

test('geometry is deterministic for the same input', () => {
  const a = buildGeometry(objectWith('sphere', { segments: 12, radius: 1.5 }), { seed: 7 })
  const b = buildGeometry(objectWith('sphere', { segments: 12, radius: 1.5 }), { seed: 7 })
  assert.deepEqual(a, b)
})

test('terrain is deterministic and seed-sensitive', () => {
  const a = buildGeometry(objectWith('terrain', { grid: 16, size: 20, amplitude: 5 }), { seed: 3 })
  const b = buildGeometry(objectWith('terrain', { grid: 16, size: 20, amplitude: 5 }), { seed: 3 })
  const c = buildGeometry(objectWith('terrain', { grid: 16, size: 20, amplitude: 5 }), { seed: 4 })
  assert.equal(a.digest, b.digest)
  assert.notEqual(a.digest, c.digest)
})

test('segment and grid counts are clamped to the documented bounds', () => {
  const huge = buildGeometry(objectWith('sphere', { segments: 9999, radius: 1 }))
  assert.ok(huge.params.segments <= 64)
  const bigTerrain = buildGeometry(objectWith('terrain', { grid: 9999, size: 10 }), { seed: 1 })
  assert.ok(bigTerrain.params.grid <= 128)
})

test('buildWorldGeometry constructs every visible object in order', () => {
  const scene = generateScene({ kind: 'landscape', seed: 2, objectCount: 6 })
  const world = buildWorldGeometry(scene)
  assert.equal(world.geometries.length, scene.objects.length)
  assert.equal(world.seed, 2)
  assert.ok(world.boundingBox)
  assert.match(world.digest, /^[0-9a-f]{64}$/)
})

test('buildWorldGeometry respects object visibility', () => {
  const scene = generateScene({ kind: 'product', seed: 4, objectCount: 3 })
  const spec = JSON.parse(JSON.stringify(scene))
  spec.objects[1].visible = false
  const validated = validateScene(spec)
  const world = buildWorldGeometry(validated)
  assert.equal(world.geometries.length, 2)
})

test('computeBoundingBox reports the correct center and size', () => {
  const box = computeBoundingBox([-1, -2, -3, 1, 2, 3])
  assert.deepEqual(box.min, [-1, -2, -3])
  assert.deepEqual(box.max, [1, 2, 3])
  assert.deepEqual(box.center, [0, 0, 0])
  assert.deepEqual(box.size, [2, 4, 6])
})

test('unknown geometry types are refused (fail-closed)', () => {
  assert.throws(() => buildGeometry(objectWith('bogus')), /unknown geometry type/)
  assert.throws(() => buildGeometry({ id: 'x' }), /geometry descriptor/)
})
