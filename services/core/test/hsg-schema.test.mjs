// HSG scene schema tests (Directive §3.2, Phase 1).
//
// The scene schema is the versioned, serializable world representation
// shared by the Image and Video engines. These tests assert it validates
// fail-closed, normalises transforms, enforces unique ids, round-trips
// through serialization, and supports migration.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  validateScene,
  serializeScene,
  parseScene,
  migrateScene,
  SCENE_SCHEMA_VERSION,
  SceneSchemaError,
  OBJECT_KINDS,
} from '../src/klyvaron/hsg/schema.mjs'

const VALID_SCENE = {
  version: 1,
  world: { name: 'Coastal scene', seed: 42, environment: { type: 'coast', fog: 0.2 } },
  objects: [
    { id: 'sky', kind: 'primitive', name: 'Sky dome', geometry: { type: 'sphere', params: { radius: 100 } }, material: { color: '#87ceeb' }, transform: { x: 0, y: 50, z: 0 } },
    { id: 'lighthouse', kind: 'structure', geometry: { type: 'cylinder', params: { radius: 3, height: 20 } }, material: { color: '#eee' }, transform: { x: 10, y: 0, z: -5 } },
  ],
  lighting: { ambient: 0.4, sun: { intensity: 1.0, direction: [0.5, -1, 0.2] } },
  camera: { transform: { x: 0, y: 5, z: 20 } },
  timeline: { durationMs: 3000, tracks: [] },
  render: { width: 512, height: 512 },
}

test('a valid scene validates and normalises', () => {
  const scene = validateScene(VALID_SCENE)
  assert.equal(scene.version, SCENE_SCHEMA_VERSION)
  assert.equal(scene.world.name, 'Coastal scene')
  assert.equal(scene.world.seed, 42)
  assert.equal(scene.objects.length, 2)
  assert.deepEqual(scene.objects[0].transform.position, [0, 50, 0])
  assert.deepEqual(scene.objects[1].transform.scale, [1, 1, 1])
})

test('validation fails closed, naming the offending field', () => {
  assert.throws(() => validateScene({}), (e) => e instanceof SceneSchemaError && e.field === 'objects')
  assert.throws(() => validateScene({ objects: 'nope' }), (e) => e instanceof SceneSchemaError && e.field === 'objects')
  assert.throws(() => validateScene({ version: 99, objects: [] }),
    (e) => e instanceof SceneSchemaError && e.code === 'unsupported_schema')
  assert.throws(() => validateScene({ objects: [{ id: 'a', kind: 'bogus' }] }),
    (e) => e instanceof SceneSchemaError && e.field === 'objects[0].kind')
  assert.throws(() => validateScene({ objects: [{ id: 'a', kind: 'primitive', transform: { x: 'NaN' } }] }),
    (e) => e instanceof SceneSchemaError && e.field === 'objects[0].transform')
})

test('object ids must be unique', () => {
  assert.throws(() => validateScene({
    objects: [
      { id: 'a', kind: 'primitive' },
      { id: 'a', kind: 'primitive' },
    ],
  }), (e) => e instanceof SceneSchemaError && e.field === 'objects')
})

test('the schema supports every documented object kind', () => {
  for (const kind of OBJECT_KINDS) {
    const scene = validateScene({ objects: [{ id: `o-${kind}`, kind }] })
    assert.equal(scene.objects[0].kind, kind)
  }
})

test('a scene round-trips through serialization unchanged', () => {
  const scene = validateScene(VALID_SCENE)
  const text = serializeScene(scene)
  const reparsed = parseScene(text)
  assert.deepEqual(reparsed, scene)
})

test('parseScene refuses invalid JSON and invalid scenes', () => {
  assert.throws(() => parseScene('not json'), (e) => e instanceof SceneSchemaError && e.code === 'invalid_json')
  assert.throws(() => parseScene('{"version":1,"objects":"nope"}'),
    (e) => e instanceof SceneSchemaError && e.field === 'objects')
})

test('migration brings a current-version scene through unchanged and validates', () => {
  const migrated = migrateScene(VALID_SCENE)
  assert.deepEqual(migrated, validateScene(VALID_SCENE))
  // A newer, unsupported version is refused, not silently coerced.
  assert.throws(() => migrateScene({ version: 999, objects: [] }),
    (e) => e instanceof SceneSchemaError && e.code === 'unsupported_schema')
})

test('a scene with too many objects is refused (bounded)', () => {
  const many = Array.from({ length: 1025 }, (_, i) => ({ id: `o-${i}`, kind: 'primitive' }))
  assert.throws(() => validateScene({ objects: many }), (e) => e instanceof SceneSchemaError && e.field === 'objects')
})
