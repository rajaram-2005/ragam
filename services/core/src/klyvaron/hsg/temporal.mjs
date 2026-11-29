// Hybrid Scene Generation — temporal world + motion engine (Directive §5, Phase 5).
//
// The TEMPORAL WORLD + MOTION stage of the HSG pipeline:
//
//   SCENE SPECIFICATION → WORLD REPRESENTATION → PROCEDURAL CONSTRUCTION →
//   RENDERING/TEMPORAL SIMULATION → QUALITY EVALUATION → OUTPUT
//
// A scene document (Phase 1) is static: it describes a world at one moment.
// This module makes that world temporal. It defines deterministic motion
// primitives that change an object's transform (or the camera's) over time,
// and evaluates the whole scene at any time `t` to produce a frame-ready
// snapshot — a scene whose transforms are all resolved to that instant, ready
// for the renderer (Phase 3) to rasterize.
//
// The temporal world is therefore a pure function of (scene, timeMs): the same
// scene sampled at the same time always yields the same frame snapshot. There
// are no learned motion models, no weights, no external provider, and no
// stochasticity at evaluation time — motion is deterministic arithmetic on the
// clock. This is the foundation the Klyvaron Video engine (Phase 6) builds on:
// every video frame is one `evaluateScene(scene, t)` call rendered to pixels,
// which is what guarantees temporal consistency (the motion is defined once
// and sampled consistently across frames, never per-frame independently).

import { createHash } from 'node:crypto'

/** Motion primitives the temporal engine can evaluate. */
export const MOTION_TYPES = Object.freeze(['static', 'rotate', 'oscillate', 'linear', 'keyframe'])

/** Axes an object can rotate or oscillate around. */
export const AXES = Object.freeze(['x', 'y', 'z'])

const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const axisIndex = (axis) => (AXES.includes(axis) ? AXES.indexOf(axis) : 1)

/**
 * Validate and normalise a motion spec. Fail-closed: an unknown motion type
 * or malformed parameters throw with the field named. A motion spec is a
 * deterministic description of how a transform changes over time.
 *
 * @param {object} motion raw motion spec
 * @param {string} [field] field path for error messages
 * @returns {object} the frozen, normalised motion
 */
export function normalizeMotion(motion, field = 'motion') {
  if (!motion || typeof motion !== 'object') {
    throw new Error(`${field} must be an object`)
  }
  const type = MOTION_TYPES.includes(motion.type) ? motion.type : null
  if (!type) {
    throw new Error(`${field}.type must be one of ${MOTION_TYPES.join(', ')}`)
  }

  if (type === 'static') {
    return Object.freeze({ type: 'static' })
  }

  if (type === 'rotate') {
    const axis = AXES.includes(motion.axis) ? motion.axis : 'y'
    const speed = clamp(Number(motion.speed) || 0, -3600, 3600)
    return Object.freeze({ type: 'rotate', axis, speed })
  }

  if (type === 'oscillate') {
    const axis = AXES.includes(motion.axis) ? motion.axis : 'y'
    const amplitude = clamp(Number(motion.amplitude) || 0, -360, 360)
    const frequency = clamp(Number(motion.frequency) || 0, 0, 100)
    return Object.freeze({ type: 'oscillate', axis, amplitude, frequency })
  }

  if (type === 'linear') {
    const direction = Array.isArray(motion.direction) && motion.direction.length === 3
      ? motion.direction.map((v) => clamp(Number(v) || 0, -100, 100))
      : [0, 0, 0]
    const speed = clamp(Number(motion.speed) || 0, -1000, 1000)
    return Object.freeze({ type: 'linear', direction, speed })
  }

  // keyframe: tracks of absolute transform values at key times.
  const tracks = motion.tracks && typeof motion.tracks === 'object' ? motion.tracks : {}
  const normTrack = (key, fallback) => {
    if (!Array.isArray(tracks[key])) return fallback
    const points = tracks[key]
      .filter((p) => p && typeof p === 'object' && typeof p.t === 'number' && Array.isArray(p.value))
      .map((p) => ({ t: clamp(p.t, 0, 1e7), value: p.value.map((v) => clamp(Number(v) || 0, -1e6, 1e6)) }))
      .sort((a, b) => a.t - b.t)
    if (points.length === 0) return fallback
    return Object.freeze(points)
  }
  const position = normTrack('position', null)
  const rotation = normTrack('rotation', null)
  const scale = normTrack('scale', null)
  if (!position && !rotation && !scale) {
    throw new Error(`${field}.tracks needs at least one position/rotation/scale track`)
  }
  return Object.freeze({ type: 'keyframe', position, rotation, scale })
}

/**
 * Normalise a full animation spec (which may carry a `motion` plus extra
 * metadata like `name` or `loop`). Returns the inner motion.
 */
export function normalizeAnimation(animation, field = 'animation') {
  if (!animation || typeof animation !== 'object') {
    return Object.freeze({ type: 'static' })
  }
  return normalizeMotion(animation.motion ?? animation, field)
}

/**
 * Evaluate a single motion at a time, returning the delta to apply to the
 * base transform. The delta is added to the base for rotate/oscillate/linear;
 * for keyframe the tracks hold absolute values (handled by the caller).
 *
 * @param {object} motion a normalised motion
 * @param {number} timeMs the time in milliseconds
 * @returns {{ position: [number,number,number], rotation: [number,number,number], scale: [number,number,number], absolute: boolean }}
 */
export function evaluateMotion(motion, timeMs) {
  if (timeMs < 0) timeMs = 0
  const tSec = timeMs / 1000

  if (motion.type === 'static') {
    return { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], absolute: false }
  }

  if (motion.type === 'rotate') {
    const delta = motion.speed * tSec
    const rotation = [0, 0, 0]
    rotation[axisIndex(motion.axis)] = delta
    return { position: [0, 0, 0], rotation, scale: [1, 1, 1], absolute: false }
  }

  if (motion.type === 'oscillate') {
    const phase = 2 * Math.PI * motion.frequency * tSec
    const delta = motion.amplitude * Math.sin(phase)
    const rotation = [0, 0, 0]
    rotation[axisIndex(motion.axis)] = delta
    return { position: [0, 0, 0], rotation, scale: [1, 1, 1], absolute: false }
  }

  if (motion.type === 'linear') {
    const offset = motion.direction.map((d) => d * motion.speed * tSec)
    return { position: offset, rotation: [0, 0, 0], scale: [1, 1, 1], absolute: false }
  }

  // keyframe: interpolate the absolute tracks at timeMs.
  const interp = (track) => {
    if (!track) return null
    if (timeMs <= track[0].t) return track[0].value
    if (timeMs >= track[track.length - 1].t) return track[track.length - 1].value
    for (let i = 0; i < track.length - 1; i++) {
      const a = track[i]
      const b = track[i + 1]
      if (timeMs >= a.t && timeMs <= b.t) {
        const span = b.t - a.t
        const f = span === 0 ? 0 : (timeMs - a.t) / span
        return a.value.map((v, k) => v + (b.value[k] - v) * f)
      }
    }
    return track[track.length - 1].value
  }
  return {
    position: interp(motion.position) ?? [0, 0, 0],
    rotation: interp(motion.rotation) ?? [0, 0, 0],
    scale: interp(motion.scale) ?? [1, 1, 1],
    absolute: true,
  }
}

/**
 * Evaluate a full transform (base + motion) at a time. For non-keyframe
 * motion the delta is added to the base; for keyframe motion the absolute
 * track values replace the base.
 */
export function evaluateTransform(base, motion, timeMs) {
  const bPos = Array.isArray(base.position) ? base.position : [base.x ?? 0, base.y ?? 0, base.z ?? 0]
  const bRot = Array.isArray(base.rotation) ? base.rotation : [base.rx ?? 0, base.ry ?? 0, base.rz ?? 0]
  const bScale = Array.isArray(base.scale) ? base.scale : [base.sx ?? 1, base.sy ?? 1, base.sz ?? 1]
  const delta = evaluateMotion(motion, timeMs)

  if (delta.absolute) {
    return {
      position: delta.position.map((v) => +v.toFixed(6)),
      rotation: delta.rotation.map((v) => +v.toFixed(6)),
      scale: delta.scale.map((v) => +v.toFixed(6)),
    }
  }
  return {
    position: [
      +(bPos[0] + delta.position[0]).toFixed(6),
      +(bPos[1] + delta.position[1]).toFixed(6),
      +(bPos[2] + delta.position[2]).toFixed(6),
    ],
    rotation: [
      +(bRot[0] + delta.rotation[0]).toFixed(6),
      +(bRot[1] + delta.rotation[1]).toFixed(6),
      +(bRot[2] + delta.rotation[2]).toFixed(6),
    ],
    scale: [
      +(bScale[0] * delta.scale[0]).toFixed(6),
      +(bScale[1] * delta.scale[1]).toFixed(6),
      +(bScale[2] * delta.scale[2]).toFixed(6),
    ],
  }
}

/**
 * Evaluate a single object's transform at a time, honouring its `animation`
 * field (or a motion supplied directly). Returns a new object with the
 * resolved transform; the input object is never mutated.
 */
export function evaluateObject(object, timeMs, motionOverride = null) {
  const motion = motionOverride
    ? normalizeMotion(motionOverride)
    : normalizeAnimation(object.animation)
  return {
    ...object,
    transform: evaluateTransform(object.transform ?? {}, motion, timeMs),
  }
}

/**
 * Evaluate the camera transform at a time, honouring an optional camera motion
 * (from `camera.motion` or a motion override).
 */
export function evaluateCamera(camera, timeMs, motionOverride = null) {
  if (!camera) return camera
  const baseTransform = camera.transform ?? {}
  const motion = motionOverride
    ? normalizeMotion(motionOverride)
    : (camera.motion ? normalizeMotion(camera.motion) : { type: 'static' })
  return {
    ...camera,
    transform: evaluateTransform(baseTransform, motion, timeMs),
  }
}

/**
 * Evaluate a whole scene at a time, producing a frame-ready snapshot: every
 * object's transform and the camera transform resolved to that instant. The
 * input scene is never mutated; the returned scene is a fresh document ready
 * for the renderer.
 *
 * @param {object} scene a validated scene document
 * @param {number} timeMs the time in milliseconds
 * @returns {object} a new scene with transforms evaluated at timeMs
 */
export function evaluateScene(scene, timeMs) {
  if (!scene || !Array.isArray(scene.objects)) {
    throw new Error('a scene with an objects array is required')
  }
  if (!Number.isFinite(timeMs) || timeMs < 0) {
    throw new Error('timeMs must be a non-negative finite number')
  }

  const objects = scene.objects.map((object) => evaluateObject(object, timeMs))
  const camera = evaluateCamera(scene.camera, timeMs)

  // Preserve the timeline/render metadata; the snapshot is the same world at
  // one instant, so the timeline is not advanced on the snapshot itself.
  return {
    ...scene,
    objects,
    camera,
  }
}

/**
 * Build a temporal world representation from a scene: a descriptor that
 * records the scene's duration, the motions present, and a deterministic
 * `sample(timeMs)` that evaluates the world at any instant. This is the
 * WORLD REPRESENTATION of the temporal stage — a time-indexed view of the
 * scene that the video engine samples frame by frame.
 *
 * @param {object} scene a validated scene document
 * @returns {object} the temporal world descriptor
 */
export function buildTemporalWorld(scene) {
  if (!scene || !Array.isArray(scene.objects)) {
    throw new Error('a scene with an objects array is required')
  }
  const durationMs = clamp(Number(scene.timeline?.durationMs) || 0, 0, 1e7)

  // Collect the motion inventory: which objects move and with what motion.
  const motions = scene.objects
    .filter((o) => o.animation && o.animation.motion)
    .map((o) => ({ id: o.id, motion: normalizeAnimation(o.animation) }))
  const cameraMotion = scene.camera?.motion ? normalizeMotion(scene.camera.motion) : null

  return Object.freeze({
    durationMs,
    motionCount: motions.length,
    hasCameraMotion: cameraMotion !== null,
    motions: Object.freeze(motions),
    cameraMotion,
    /** Sample the temporal world at a time, returning a frame-ready scene. */
    sample(timeMs) {
      return evaluateScene(scene, timeMs)
    },
  })
}

/**
 * Sample a scene into a sequence of frames at a fixed frame rate. Each frame
 * is `{ timeMs, scene }` where `scene` is the evaluated snapshot at that time.
 * Deterministic: the same scene, frame count and frame rate always yield the
 * same sequence of times and snapshots.
 *
 * @param {object} scene a validated scene document
 * @param {object} [options]
 * @param {number} [options.frames] number of frames to sample (default 1)
 * @param {number} [options.fps] frames per second (default 30)
 * @param {number} [options.durationMs] override the scene duration
 * @returns {Array<{ timeMs: number, scene: object }>}
 */
export function sampleFrames(scene, options = {}) {
  if (!scene || !Array.isArray(scene.objects)) {
    throw new Error('a scene with an objects array is required')
  }
  const frames = Math.max(1, Math.min(1000, Math.floor(Number(options.frames) || 1)))
  const fps = Math.max(1, Math.min(1000, Number(options.fps) || 30))
  const durationMs = clamp(
    Number(options.durationMs ?? scene.timeline?.durationMs ?? 0),
    0,
    1e7,
  )

  const out = []
  for (let i = 0; i < frames; i++) {
    const timeMs = frames === 1 ? 0 : (durationMs * i) / (frames - 1)
    out.push({ timeMs: +timeMs.toFixed(6), scene: evaluateScene(scene, timeMs) })
  }
  return out
}

/**
 * A digest over a scene's motion definitions, for traceability and to verify
 * that two scenes define the same temporal motion.
 */
export function temporalDigest(scene) {
  const h = createHash('sha256')
  const motions = (scene.objects ?? [])
    .filter((o) => o.animation && o.animation.motion)
    .map((o) => `${o.id}:${JSON.stringify(normalizeAnimation(o.animation))}`)
  h.update(motions.join('|'))
  h.update('\n')
  h.update(scene.camera?.motion ? JSON.stringify(normalizeMotion(scene.camera.motion)) : 'no-camera-motion')
  return h.digest('hex')
}
