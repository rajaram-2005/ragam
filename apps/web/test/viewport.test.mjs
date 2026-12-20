// 3D viewport math tests — camera, projection, picking, gizmos, primitives.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  sub,
  add,
  scale,
  dot,
  cross,
  length,
  normalize,
  rotateY,
  rotateX,
  cameraFromSpherical,
  projectPoint,
  screenToRay,
  boundingBox,
  pickObject,
  transformVertices,
  applyGizmo,
  worldGrid,
  worldAxes,
  boxGeometry,
} from '../src/viewport.js'

import {
  sphereGeometry,
  cylinderGeometry,
  latheGeometry,
} from '../src/geometry.js'

// --- vector helpers --------------------------------------------------------

test('vector helpers behave correctly', () => {
  assert.deepEqual(sub([3, 3, 3], [1, 1, 1]), [2, 2, 2])
  assert.deepEqual(add([1, 2, 3], [4, 5, 6]), [5, 7, 9])
  assert.deepEqual(scale([1, 2, 3], 2), [2, 4, 6])
  assert.equal(dot([1, 0, 0], [0, 1, 0]), 0)
  assert.deepEqual(cross([1, 0, 0], [0, 1, 0]), [0, 0, 1])
  assert.equal(length([3, 4, 0]), 5)
  assert.deepEqual(normalize([0, 0, 5]), [0, 0, 1])
})

test('rotateY and rotateX rotate vectors correctly', () => {
  assert.deepEqual(rotateY([1, 0, 0], 0), [1, 0, 0])
  const r90 = rotateY([1, 0, 0], Math.PI / 2)
  assert.ok(Math.abs(r90[2] + 1) < 1e-9, 'rotating +X by 90° about Y points to -Z')
  const rx = rotateX([0, 1, 0], Math.PI / 2)
  assert.ok(Math.abs(rx[2] - 1) < 1e-9, 'rotating +Y by 90° about X points to +Z')
})

// --- camera ---------------------------------------------------------------

test('cameraFromSpherical places the camera on the expected sphere', () => {
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] })
  // At yaw=0, pitch=0 the camera sits on +Z looking toward the origin.
  assert.deepEqual(cam.position, [0, 0, 10])
  assert.ok(length(sub(cam.position, cam.target)) === 10)
})

test('cameraFromSpherical clamps pitch to avoid gimbal flip', () => {
  const cam = cameraFromSpherical({ yaw: 0, pitch: Math.PI, distance: 5 })
  assert.ok(cam.pitch < Math.PI / 2 && cam.pitch > -Math.PI / 2, 'pitch is clamped')
})

test('cameraFromSpherical honours a non-zero target', () => {
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 5, target: [1, 2, 3] })
  assert.deepEqual(cam.position, [1, 2, 8])
})

test('the camera basis is orthonormal', () => {
  const cam = cameraFromSpherical({ yaw: 0.7, pitch: 0.4, distance: 8 })
  assert.ok(Math.abs(dot(cam.forward, cam.right)) < 1e-9)
  assert.ok(Math.abs(dot(cam.forward, cam.up)) < 1e-9)
  assert.ok(Math.abs(dot(cam.right, cam.up)) < 1e-9)
  assert.equal(length(cam.forward), 1)
})

// --- projection ------------------------------------------------------------

test('projectPoint centres the target on screen', () => {
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] })
  const p = projectPoint([0, 0, 0], cam, 800, 600)
  assert.equal(p.x, 400)
  assert.equal(p.y, 300)
})

test('projectPoint returns null for points behind the camera', () => {
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] })
  assert.equal(projectPoint([0, 0, 20], cam, 800, 600), null, 'a point behind the camera is culled')
})

test('screenToRay produces a direction pointing into the scene', () => {
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] })
  const ray = screenToRay({ x: 400, y: 300 }, cam, 800, 600)
  assert.deepEqual(ray.origin, cam.position)
  // The centre ray points toward the target (negative Z from the camera at +Z).
  assert.ok(ray.direction[2] < 0, 'the centre ray points toward -Z, into the scene')
})

// --- picking --------------------------------------------------------------

test('pickObject selects the nearest object under the cursor', () => {
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] })
  const objects = [
    { id: 'a', transform: { position: [0, 0, 0] }, geometry: boxGeometry(1) },
    { id: 'b', transform: { position: [5, 0, 0] }, geometry: boxGeometry(1) },
  ]
  // The first box is centred on screen; picking there returns index 0.
  const hit = pickObject(objects, { x: 400, y: 300 }, cam, 800, 600)
  assert.equal(hit, 0)
})

test('pickObject skips invisible and locked objects', () => {
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] })
  const objects = [
    { id: 'a', transform: { position: [0, 0, 0] }, geometry: boxGeometry(1), visible: false },
    { id: 'b', transform: { position: [0, 0, 0] }, geometry: boxGeometry(1), locked: true },
    { id: 'c', transform: { position: [0, 0, 0] }, geometry: boxGeometry(1) },
  ]
  assert.equal(pickObject(objects, { x: 400, y: 300 }, cam, 800, 600), 2)
})

test('pickObject returns -1 when nothing is under the cursor', () => {
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] })
  const objects = [{ id: 'a', transform: { position: [0, 0, 0] }, geometry: boxGeometry(1) }]
  assert.equal(pickObject(objects, { x: 10, y: 10 }, cam, 800, 600), -1)
})

// --- transforms -----------------------------------------------------------

test('transformVertices applies position, rotation and scale', () => {
  const v = [1, 0, 0, 0, 0, 0, 0, 0, 1]
  const out = transformVertices(v, { position: [10, 0, 0], rotation: [0, 0, 0], scale: [2, 2, 2] })
  assert.deepEqual(out, [12, 0, 0, 10, 0, 0, 10, 0, 2])
})

test('boundingBox computes the AABB and centre', () => {
  const box = boundingBox([[0, 0, 0], [2, 4, 6]])
  assert.deepEqual(box.min, [0, 0, 0])
  assert.deepEqual(box.max, [2, 4, 6])
  assert.deepEqual(box.center, [1, 2, 3])
  assert.equal(boundingBox([]), null)
})

test('applyGizmo moves, rotates and scales', () => {
  const t = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
  const moved = applyGizmo(t, 'move', [1, 2, 3])
  assert.deepEqual(moved.position, [1, 2, 3])
  const rotated = applyGizmo(t, 'rotate', [Math.PI, 0, 0])
  assert.ok(Math.abs(rotated.rotation[1] - 180) < 1e-9, 'horizontal drag rotates about Y')
  const scaled = applyGizmo(t, 'scale', [0.5, 0, 0])
  assert.ok(Math.abs(scaled.scale[0] - 1.5) < 1e-9)
})

test('applyGizmo never lets scale go non-positive', () => {
  const t = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
  const scaled = applyGizmo(t, 'scale', [-2, 0, 0])
  assert.ok(scaled.scale[0] >= 0.01)
})

test('applyGizmo constrains a drag to a single axis when axis is set', () => {
  const t = { position: [1, 1, 1], rotation: [10, 20, 30], scale: [1, 1, 1] }
  // A free move would apply the whole delta; an axis-constrained move only
  // touches the named axis.
  const free = applyGizmo(t, 'move', [4, 5, 6])
  assert.deepEqual(free.position, [5, 6, 7])
  const xOnly = applyGizmo(t, 'move', [4, 5, 6], 'x')
  assert.deepEqual(xOnly.position, [5, 1, 1])
  const yOnly = applyGizmo(t, 'move', [4, 5, 6], 'y')
  assert.deepEqual(yOnly.position, [1, 6, 1])
  // Axis-constrained rotation only rotates that axis (measured relative to start).
  const rotStart = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }
  const rotX = applyGizmo(rotStart, 'rotate', [Math.PI / 2, 0, 0], 'x')
  assert.ok(Math.abs(Math.abs(rotX.rotation[0]) - 90) < 1e-9, 'rotate X handle turns about X')
  assert.equal(rotX.rotation[1], 0, 'other axes untouched')
  // Axis-constrained scale only scales that axis.
  const sclZ = applyGizmo(t, 'scale', [0, 0, 0.5], 'z')
  assert.ok(Math.abs(sclZ.scale[2] - 1.5) < 1e-9)
  assert.equal(sclZ.scale[0], 1)
})

test('sphereGeometry / cylinderGeometry / latheGeometry return vertices and indices', () => {
  const sphere = sphereGeometry(1, 12)
  assert.equal(sphere.vertices.length % 3, 0, 'vertices are triples')
  assert.ok(sphere.indices.length > 0)
  const cyl = cylinderGeometry(1, 1, 2, 16)
  assert.ok(cyl.vertices.length > 0)
  assert.ok(cyl.indices.length > 0)
  const lathe = latheGeometry([[0, -1], [1, 0], [1, 1]], 16)
  assert.ok(lathe.vertices.length > 0)
  assert.ok(lathe.indices.length > 0)
})


// --- primitives ------------------------------------------------------------

test('worldGrid produces a symmetric set of lines', () => {
  const grid = worldGrid(10, 10)
  assert.equal(grid.length, 20, '10 divisions → 10 horizontal + 10 vertical lines')
})

test('worldAxes returns three coloured axes', () => {
  const axes = worldAxes()
  assert.equal(axes.length, 3)
  assert.ok(axes.every((axis) => axis.color))
})

test('boxGeometry has 36 vertices (flat buffer) and 36 indices (12 triangles)', () => {
  const box = boxGeometry(1)
  assert.equal(box.vertices.length, 36 * 3)
  assert.equal(box.indices.length, 36)
})

test('renderScenePixels produces a non-empty RGBA buffer for a scene', async () => {
  const { renderScenePixels } = await import('../src/viewport.js')
  const cam = cameraFromSpherical({ yaw: 0.6, pitch: 0.45, distance: 10, target: [0, 1, 0] })
  const pixels = renderScenePixels(
    [{ id: 'a', transform: { position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, geometry: boxGeometry(1), visible: true }],
    cam, 200, 160, { showGrid: true, showAxes: true },
  )
  assert.equal(pixels.length, 200 * 160 * 4)
  // The buffer is not uniform — the background tone is present but the
  // rendered object and grid add non-background pixels.
  const background = [18, 20, 28]
  let differs = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] !== background[0] || pixels[i + 1] !== background[1] || pixels[i + 2] !== background[2]) differs++
  }
  assert.ok(differs > 0, 'the render must contain non-background pixels')
})

test('renderScenePixels hides invisible objects', async () => {
  const { renderScenePixels } = await import('../src/viewport.js')
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] })
  const visible = renderScenePixels(
    [{ id: 'a', transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, geometry: boxGeometry(1), visible: true }],
    cam, 200, 160, {},
  )
  const hidden = renderScenePixels(
    [{ id: 'a', transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, geometry: boxGeometry(1), visible: false }],
    cam, 200, 160, {},
  )
  assert.notDeepEqual(Array.from(visible), Array.from(hidden), 'hiding an object changes the render')
})

test('renderScenePixels marks the selected object with a highlight ring', async () => {
  const { renderScenePixels } = await import('../src/viewport.js')
  const cam = cameraFromSpherical({ yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] })
  const scene = [{ id: 'a', transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, geometry: boxGeometry(1), visible: true }]
  const plain = renderScenePixels(scene, cam, 200, 160, {})
  const selected = renderScenePixels(scene, cam, 200, 160, { selectedId: 'a' })
  assert.notDeepEqual(Array.from(plain), Array.from(selected), 'selection adds a highlight')
})
