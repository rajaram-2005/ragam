// Scene hierarchy / layers model tests (directive §5).

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createObject,
  addObject,
  removeObject,
  renameObject,
  toggleVisibility,
  toggleLock,
  findSelectedIndex,
  reorderObject,
  duplicateObject,
  deleteObject,
  sceneStats,
  addPrimitive,
  resetTransform,
  selectNext,
} from '../src/scene.js'
import { boxGeometry } from '../src/viewport.js'

function sceneOf(names) {
  return names.map((name) => createObject({ name, geometry: boxGeometry(1) }))
}

test('createObject builds a default object', () => {
  const object = createObject({ name: 'Cube' })
  assert.equal(object.name, 'Cube')
  assert.equal(object.visible, true)
  assert.equal(object.locked, false)
  assert.deepEqual(object.transform.position, [0, 0, 0])
  assert.equal(typeof object.id, 'string')
})

test('addObject appends by default and inserts at an index', () => {
  const [a, b] = sceneOf(['A', 'B'])
  const appended = addObject([a, b], createObject({ name: 'C' }))
  assert.deepEqual(appended.map((o) => o.name), ['A', 'B', 'C'])
  const inserted = addObject([a, b], createObject({ name: 'C' }), 1)
  assert.deepEqual(inserted.map((o) => o.name), ['A', 'C', 'B'])
})

test('removeObject removes by id', () => {
  const [a, b, c] = sceneOf(['A', 'B', 'C'])
  const next = removeObject([a, b, c], b.id)
  assert.deepEqual(next.map((o) => o.name), ['A', 'C'])
})

test('renameObject updates the name and keeps the object', () => {
  const [a] = sceneOf(['A'])
  const next = renameObject([a], a.id, 'Renamed')
  assert.equal(next[0].name, 'Renamed')
  assert.equal(next[0].id, a.id)
})

test('renameObject falls back to the existing name for an empty string', () => {
  const [a] = sceneOf(['A'])
  const next = renameObject([a], a.id, '')
  assert.equal(next[0].name, 'A')
})

test('toggleVisibility flips visibility', () => {
  const [a] = sceneOf(['A'])
  const next = toggleVisibility([a], a.id)
  assert.equal(next[0].visible, false)
  const back = toggleVisibility(next, a.id)
  assert.equal(back[0].visible, true)
})

test('toggleLock flips lock independently of visibility', () => {
  const [a] = sceneOf(['A'])
  const locked = toggleLock([a], a.id)
  assert.equal(locked[0].locked, true)
  assert.equal(locked[0].visible, true, 'locking does not hide')
})

test('findSelectedIndex returns the object position', () => {
  const [a, b, c] = sceneOf(['A', 'B', 'C'])
  assert.equal(findSelectedIndex([a, b, c], b.id), 1)
  assert.equal(findSelectedIndex([a, b, c], 'missing'), -1)
})

test('reorderObject moves an object to a new layer position', () => {
  const [a, b, c] = sceneOf(['A', 'B', 'C'])
  const next = reorderObject([a, b, c], c.id, 0)
  assert.deepEqual(next.map((o) => o.name), ['C', 'A', 'B'])
})

test('reorderObject clamps out-of-range indices', () => {
  const [a, b] = sceneOf(['A', 'B'])
  const next = reorderObject([a, b], a.id, 99)
  assert.deepEqual(next.map((o) => o.name), ['B', 'A'])
})

test('reorderObject is a no-op for a missing object', () => {
  const [a, b] = sceneOf(['A', 'B'])
  const next = reorderObject([a, b], 'missing', 0)
  assert.deepEqual(next.map((o) => o.name), ['A', 'B'])
})

test('duplicateObject creates a new, offset, unlocked copy', () => {
  const [a] = sceneOf(['Cube'])
  a.locked = true
  const copy = duplicateObject(a)
  assert.notEqual(copy.id, a.id)
  assert.equal(copy.name, 'Cube copy')
  assert.equal(copy.locked, false)
  assert.deepEqual(copy.transform.position, [a.transform.position[0] + 1, 0, 0])
})

test('deleteObject removes a unlocked object', () => {
  const [a, b] = sceneOf(['A', 'B'])
  const { scene, error } = deleteObject([a, b], a.id)
  assert.equal(error, null)
  assert.deepEqual(scene.map((o) => o.name), ['B'])
})

test('deleteObject refuses a locked object with a reason', () => {
  const [a] = sceneOf(['A'])
  a.locked = true
  const { scene, error } = deleteObject([a], a.id)
  assert.match(error, /locked/)
  assert.deepEqual(scene.map((o) => o.name), ['A'], 'the locked object is not removed')
})

test('sceneStats counts total, visible and locked', () => {
  const [a, b, c] = sceneOf(['A', 'B', 'C'])
  b.visible = false
  c.locked = true
  const stats = sceneStats([a, b, c])
  assert.deepEqual(stats, { total: 3, visible: 2, locked: 1 })
})

test('operations do not mutate the original scene', () => {
  const [a, b] = sceneOf(['A', 'B'])
  const original = [a, b]
  toggleVisibility(original, a.id)
  removeObject(original, b.id)
  assert.equal(original[0].visible, true)
  assert.equal(original.length, 2)
})

test('addPrimitive appends a box primitive with identity transform by default', () => {
  const scene = sceneOf(['A'])
  const next = addPrimitive(scene, { kind: 'cube' })
  assert.equal(next.length, 2)
  const cube = next[next.length - 1]
  assert.equal(cube.name, 'Cube')
  assert.deepEqual(cube.transform.position, [0, 0, 0])
  assert.deepEqual(cube.transform.scale, [1, 1, 1])
  assert.ok(cube.geometry && cube.geometry.vertices.length > 0, 'carries box geometry')
})

test('addPrimitive honours an explicit transform and name', () => {
  const scene = []
  const next = addPrimitive(scene, { kind: 'sphere', name: 'Ball', position: [2, 0, 0], rotation: [0, 45, 0], scale: [2, 2, 2] })
  const obj = next[0]
  assert.equal(obj.name, 'Ball')
  assert.deepEqual(obj.transform.position, [2, 0, 0])
  assert.deepEqual(obj.transform.rotation, [0, 45, 0])
  assert.deepEqual(obj.transform.scale, [2, 2, 2])
})

test('addPrimitive does not mutate the input scene', () => {
  const scene = sceneOf(['A'])
  addPrimitive(scene, { kind: 'cube' })
  assert.equal(scene.length, 1)
})

test('resetTransform returns an identity transform', () => {
  const obj = createObject({ name: 'X', position: [5, 5, 5], rotation: [90, 0, 0], scale: [3, 3, 3], geometry: boxGeometry(1) })
  const reset = resetTransform(obj)
  assert.deepEqual(reset.transform, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] })
  assert.equal(reset.id, obj.id, 'other fields preserved')
  assert.deepEqual(obj.transform.position, [5, 5, 5], 'original untouched')
})

test('selectNext wraps to the neighbour after a deleted id', () => {
  const [a, b, c] = sceneOf(['A', 'B', 'C'])
  assert.equal(selectNext([a, b, c], a.id), b.id)
  assert.equal(selectNext([a, b, c], c.id), a.id, 'wraps around')
  assert.equal(selectNext([], a.id), null, 'no objects -> null')
})
