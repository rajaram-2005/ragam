// Hybrid Scene Generation — temporal world + motion engine tests (Phase 5).

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  MOTION_TYPES,
  normalizeMotion,
  normalizeAnimation,
  evaluateMotion,
  evaluateTransform,
  evaluateObject,
  evaluateCamera,
  evaluateScene,
  buildTemporalWorld,
  sampleFrames,
  temporalDigest,
} from '../src/klyvaron/hsg/temporal.mjs'
import { validateScene } from '../src/klyvaron/hsg/schema.mjs'

/** A small static scene with one animated object, for temporal tests. */
function animatedScene() {
  return validateScene({
    version: 1,
    world: { name: 'temporal', seed: 1 },
    objects: [
      {
        id: 'box',
        kind: 'primitive',
        geometry: { type: 'box', params: { halfExtent: { x: 1, y: 1, z: 1 } } },
        material: { color: '#ff0000' },
        transform: { x: 0, y: 1, z: 0 },
        animation: { motion: { type: 'rotate', axis: 'y', speed: 90 } },
      },
    ],
    lighting: { ambient: 0.4, sun: { intensity: 0.8, direction: [0.4, -1, 0.3] } },
    camera: { transform: { x: 0, y: 3, z: 10 } },
    timeline: { durationMs: 1000, tracks: [] },
    render: { width: 256, height: 256 },
  })
}

test('MOTION_TYPES lists the five supported primitives', () => {
  assert.deepEqual(MOTION_TYPES, ['static', 'rotate', 'oscillate', 'linear', 'keyframe'])
})

test('normalizeMotion accepts a static motion and rejects unknown types', () => {
  assert.deepEqual(normalizeMotion({ type: 'static' }), { type: 'static' })
  assert.throws(() => normalizeMotion({ type: 'bogus' }), /must be one of/)
  assert.throws(() => normalizeMotion('nope'), /must be an object/)
})

test('normalizeAnimation treats an absent animation as static', () => {
  assert.deepEqual(normalizeAnimation(undefined), { type: 'static' })
  assert.deepEqual(normalizeAnimation(null), { type: 'static' })
  const m = normalizeAnimation({ motion: { type: 'rotate', axis: 'x', speed: 30 } })
  assert.equal(m.type, 'rotate')
  assert.equal(m.axis, 'x')
})

test('rotate motion accumulates rotation proportional to time', () => {
  const motion = normalizeMotion({ type: 'rotate', axis: 'y', speed: 90 })
  // 90 deg/sec → 0.5 sec → 45 deg on y.
  const at500 = evaluateMotion(motion, 500)
  assert.equal(at500.rotation[1], 45)
  assert.deepEqual(at500.position, [0, 0, 0])
  assert.equal(at500.absolute, false)
  // At 1000 ms → 90 deg.
  assert.equal(evaluateMotion(motion, 1000).rotation[1], 90)
  // Negative time clamps to 0.
  assert.equal(evaluateMotion(motion, -100).rotation[1], 0)
})

test('oscillate motion produces a bounded sinusoidal rotation', () => {
  const motion = normalizeMotion({ type: 'oscillate', axis: 'y', amplitude: 30, frequency: 1 })
  // At t=0 the phase is 0 → sin(0)=0 → no rotation.
  assert.equal(evaluateMotion(motion, 0).rotation[1], 0)
  // A quarter period (250 ms at 1 Hz) → sin(pi/2)=1 → full amplitude.
  const peak = evaluateMotion(motion, 250).rotation[1]
  assert.ok(Math.abs(peak - 30) < 1e-9)
  // A half period → sin(pi)=0 (within floating-point tolerance).
  assert.ok(Math.abs(evaluateMotion(motion, 500).rotation[1]) < 1e-9)
  // Never exceeds the amplitude.
  for (let t = 0; t <= 1000; t += 25) {
    const r = evaluateMotion(motion, t).rotation[1]
    assert.ok(r >= -30 - 1e-9 && r <= 30 + 1e-9)
  }
})

test('linear motion displaces position proportional to time', () => {
  const motion = normalizeMotion({ type: 'linear', direction: [1, 0, 0], speed: 2 })
  const at1000 = evaluateMotion(motion, 1000)
  // 1 unit/sec × 2 × 1 sec = 2 units on x.
  assert.equal(at1000.position[0], 2)
  assert.deepEqual(at1000.position.slice(1), [0, 0])
})

test('keyframe motion interpolates absolute tracks', () => {
  const motion = normalizeMotion({
    type: 'keyframe',
    tracks: {
      position: [
        { t: 0, value: [0, 0, 0] },
        { t: 1000, value: [10, 0, 0] },
      ],
    },
  })
  assert.equal(evaluateMotion(motion, 0).position[0], 0)
  assert.equal(evaluateMotion(motion, 1000).position[0], 10)
  // Halfway → 5.
  assert.equal(evaluateMotion(motion, 500).position[0], 5)
  // Before the first keyframe clamps to the first value.
  assert.equal(evaluateMotion(motion, -100).position[0], 0)
  // After the last keyframe clamps to the last value.
  assert.equal(evaluateMotion(motion, 2000).position[0], 10)
  assert.equal(evaluateMotion(motion, 500).absolute, true)
})

test('keyframe motion with unsorted keyframes sorts them', () => {
  const motion = normalizeMotion({
    type: 'keyframe',
    tracks: {
      position: [
        { t: 1000, value: [10, 0, 0] },
        { t: 0, value: [0, 0, 0] },
      ],
    },
  })
  assert.equal(evaluateMotion(motion, 500).position[0], 5)
})

test('evaluateTransform adds non-keyframe deltas to the base', () => {
  const base = { position: [1, 2, 3], rotation: [0, 0, 0], scale: [1, 1, 1] }
  const motion = normalizeMotion({ type: 'rotate', axis: 'y', speed: 90 })
  const result = evaluateTransform(base, motion, 1000)
  // Rotation delta added to base rotation (0 + 90).
  assert.equal(result.rotation[1], 90)
  // Position unchanged for a pure rotation.
  assert.deepEqual(result.position, [1, 2, 3])
})

test('evaluateTransform replaces the base for keyframe motion', () => {
  const base = { position: [1, 2, 3], rotation: [0, 0, 0], scale: [1, 1, 1] }
  const motion = normalizeMotion({
    type: 'keyframe',
    tracks: { position: [{ t: 0, value: [5, 6, 7] }] },
  })
  const result = evaluateTransform(base, motion, 0)
  // Absolute keyframe value replaces the base position.
  assert.deepEqual(result.position, [5, 6, 7])
})

test('evaluateObject applies the animation without mutating the input', () => {
  const scene = animatedScene()
  const obj = scene.objects[0]
  const snapshot = evaluateObject(obj, 1000)
  // The object rotated 90 deg over 1 sec.
  assert.equal(snapshot.transform.rotation[1], 90)
  // The input object is untouched.
  assert.equal(obj.transform.rotation[1], 0)
  assert.equal(obj.transform.rotation.length, 3)
})

test('evaluateCamera applies camera motion and is static without one', () => {
  const cam = { transform: { x: 0, y: 3, z: 10 }, motion: { type: 'linear', direction: [0, 0, -1], speed: 1 } }
  const moved = evaluateCamera(cam, 1000)
  // 1 unit/sec × 1 sec toward -z → z goes 10 → 9.
  assert.equal(moved.transform.position[2], 9)

  const noMotion = evaluateCamera({ transform: { x: 0, y: 3, z: 10 } }, 1000)
  assert.deepEqual(noMotion.transform.position, [0, 3, 10])
})

test('evaluateScene resolves every transform at a time, immutably', () => {
  const scene = animatedScene()
  const at0 = evaluateScene(scene, 0)
  const at1000 = evaluateScene(scene, 1000)

  // At t=0 the animated object has not rotated; at 1000 ms it has.
  assert.equal(at0.objects[0].transform.rotation[1], 0)
  assert.equal(at1000.objects[0].transform.rotation[1], 90)
  // The camera transform is preserved (no camera motion).
  assert.deepEqual(at0.camera.transform.position, [0, 3, 10])
  // The original scene is untouched.
  assert.equal(scene.objects[0].transform.rotation[1], 0)
  // The snapshot keeps the scene's metadata.
  assert.equal(at1000.timeline.durationMs, 1000)
  assert.equal(at1000.objects[0].id, 'box')
})

test('evaluateScene rejects non-scenes and invalid time', () => {
  assert.throws(() => evaluateScene(null, 0), /objects array/)
  assert.throws(() => evaluateScene(animatedScene(), -1), /non-negative/)
  assert.throws(() => evaluateScene(animatedScene(), NaN), /non-negative/)
})

test('buildTemporalWorld describes the motion inventory and samples', () => {
  const scene = animatedScene()
  const world = buildTemporalWorld(scene)
  assert.equal(world.durationMs, 1000)
  assert.equal(world.motionCount, 1)
  assert.equal(world.hasCameraMotion, false)
  assert.equal(world.motions[0].id, 'box')
  assert.equal(world.motions[0].motion.type, 'rotate')

  // The sample function evaluates the world at a time.
  const sampled = world.sample(500)
  assert.equal(sampled.objects[0].transform.rotation[1], 45)
})

test('buildTemporalWorld records camera motion when present', () => {
  const scene = validateScene({
    version: 1,
    world: { name: 'cam', seed: 1 },
    objects: [
      { id: 'box', kind: 'primitive', geometry: { type: 'box', params: {} }, material: {}, transform: { x: 0, y: 1, z: 0 } },
    ],
    camera: { transform: { x: 0, y: 3, z: 10 }, motion: { type: 'rotate', axis: 'y', speed: 45 } },
    timeline: { durationMs: 2000, tracks: [] },
  })
  const world = buildTemporalWorld(scene)
  assert.equal(world.hasCameraMotion, true)
  assert.equal(world.cameraMotion.type, 'rotate')
  assert.equal(world.cameraMotion.speed, 45)
})

test('sampleFrames produces a deterministic sequence of frame snapshots', () => {
  const scene = animatedScene()
  const frames = sampleFrames(scene, { frames: 5, fps: 30 })
  assert.equal(frames.length, 5)
  // Times are evenly spread across the 1000 ms duration.
  assert.equal(frames[0].timeMs, 0)
  assert.equal(frames[4].timeMs, 1000)
  assert.equal(frames[2].timeMs, 500)
  // The rotation advances monotonically with time.
  const rotations = frames.map((f) => f.scene.objects[0].transform.rotation[1])
  assert.deepEqual(rotations, [0, 22.5, 45, 67.5, 90])

  // Reproducibility: the same call yields the same sequence.
  const again = sampleFrames(scene, { frames: 5, fps: 30 })
  assert.deepEqual(
    again.map((f) => f.scene.objects[0].transform.rotation[1]),
    rotations,
  )
})

test('sampleFrames respects a frame/fps/duration bound', () => {
  const scene = animatedScene()
  assert.throws(() => sampleFrames(null), /objects array/)
  // frames bounded to [1, 1000].
  assert.equal(sampleFrames(scene, { frames: 0 }).length, 1)
  assert.equal(sampleFrames(scene, { frames: 99999 }).length, 1000)
  // A single frame samples at t=0.
  const one = sampleFrames(scene, { frames: 1 })
  assert.equal(one[0].timeMs, 0)
  // Duration override is honoured.
  const overridden = sampleFrames(scene, { frames: 3, durationMs: 2000 })
  assert.equal(overridden[2].timeMs, 2000)
})

test('temporalDigest is deterministic and reflects the motion', () => {
  const scene = animatedScene()
  const d1 = temporalDigest(scene)
  const d2 = temporalDigest(scene)
  assert.equal(d1, d2)
  assert.match(d1, /^[0-9a-f]{64}$/)

  // Changing the motion changes the digest.
  const changed = validateScene({
    ...scene,
    objects: [
      { ...scene.objects[0], animation: { motion: { type: 'rotate', axis: 'y', speed: 180 } } },
    ],
  })
  assert.notEqual(temporalDigest(changed), d1)

  // A scene with no motion has a stable digest too.
  const staticScene = validateScene({
    ...scene,
    objects: [{ ...scene.objects[0], animation: undefined }],
  })
  assert.match(temporalDigest(staticScene), /^[0-9a-f]{64}$/)
})
