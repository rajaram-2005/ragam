// Hybrid Scene Generation — Klyvaron Video engine (Directive §6, Phase 6).
//
// The Klyvaron Video Lite/Pro/Max tiers. These are *algorithmic engine
// identities*: each tier is a deterministic resource/quality profile over the
// shared HSG renderer (Phase 3) and the temporal world + motion engine
// (Phase 5), not a trained neural checkpoint. There are no video weights, no
// parameter counts and no training history. The three tiers differ only in
// bounded resource settings: output resolution, frame count, frame rate,
// geometry detail and shadow sampling.
//
// Pipeline: PROMPT → semantic compiler → scene spec → (tier budget + seeded
// motion) → temporal world → sample frames → render each frame → OUTPUT.
//
// TEMPORAL CONSISTENCY is the central guarantee. A video is not a set of
// independently generated frames: the motion is defined once, in the scene,
// and every frame is one `evaluateScene(scene, t)` of the same temporal world
// sampled at a consistent time. The same prompt + seed + tier therefore
// reproduces the same frame sequence, frame for frame. The video digest is a
// hash over the ordered frame digests, so any change to the motion or the
// sampling breaks the digest — there is no hidden per-frame randomness.
//
// The output is a sequence of JPEG frames (one per sampled time) and, in one
// step, a single-file Motion-JPEG-in-MP4 — a genuine, deterministic,
// dependency-free video file with real motion between frames. No external
// video encoder, no weights, no provider.

import { createHash } from 'node:crypto'

import { compilePrompt } from './semantic-compiler.mjs'
import { createSceneRng } from './core.mjs'
import { validateScene } from './schema.mjs'
import { renderScene } from './render.mjs'
import { evaluateScene, sampleFrames, temporalDigest } from './temporal.mjs'
import { encodePng } from './png.mjs'
import { encodeJpeg } from './jpeg.mjs'
import { encodeMp4 } from './mp4.mjs'

/**
 * The three Klyvaron Video engine tiers. Each is a bounded resource profile:
 * resolution, frame count, frame rate, geometry detail and shadow sampling.
 * No tier claims a model size or trained weights — the difference is purely the
 * deterministic quality budget applied to the shared engine.
 */
export const VIDEO_TIERS = Object.freeze({
  lite: Object.freeze({
    tier: 'lite',
    modelId: 'klyvaron-lite-video',
    resolution: { width: 256, height: 256 },
    geometryDetail: { segments: 12, terrainGrid: 24 },
    shadows: false,
    maxObjects: 12,
    frames: 12,
    fps: 12,
    description: 'Short, low-resolution video with simplified geometry and no shadows.',
  }),
  pro: Object.freeze({
    tier: 'pro',
    modelId: 'klyvaron-pro-video',
    resolution: { width: 512, height: 512 },
    geometryDetail: { segments: 24, terrainGrid: 48 },
    shadows: true,
    maxObjects: 24,
    frames: 24,
    fps: 24,
    description: 'Medium-resolution video with finer geometry and shadow testing.',
  }),
  max: Object.freeze({
    tier: 'max',
    modelId: 'klyvaron-max-video',
    resolution: { width: 1024, height: 1024 },
    geometryDetail: { segments: 48, terrainGrid: 96 },
    shadows: true,
    maxObjects: 48,
    frames: 30,
    fps: 30,
    description: 'High-resolution video with the finest geometry and shadows.',
  }),
})

export const VIDEO_TIER_IDS = Object.freeze(['lite', 'pro', 'max'])

/**
 * Look up a video tier by id. Fail-closed: an unknown tier is refused.
 */
export function videoTier(id) {
  const tier = VIDEO_TIERS[id]
  if (!tier) throw new Error('unknown video tier: ' + id)
  return tier
}

/** Apply a tier's geometry detail (segment/grid counts) to a scene spec. */
function applyGeometryDetail(spec, detail) {
  for (const object of spec.objects) {
    const params = object.geometry?.params ?? {}
    const type = object.geometry?.type
    if (type === 'sphere' || type === 'cylinder') {
      params.segments = detail.segments
    } else if (type === 'terrain') {
      params.grid = detail.terrainGrid
    }
    object.geometry = { ...object.geometry, params: { ...params } }
  }
}

/** Apply a seeded position jitter to a scene spec's objects (layout variety). */
function applySeededJitter(spec, seed) {
  const rng = createSceneRng(seed, spec.world?.name ?? 'video')
  const jitter = 2.5
  for (const object of spec.objects) {
    const transform = object.transform ?? { position: [0, 0, 0] }
    const base = Array.isArray(transform.position) ? transform.position : [transform.x ?? 0, transform.y ?? 0, transform.z ?? 0]
    const jx = (rng() - 0.5) * 2 * jitter
    const jy = (rng() - 0.5) * 2 * jitter
    const jz = (rng() - 0.5) * 2 * jitter
    object.transform = {
      ...transform,
      position: [
        Math.round((base[0] + jx) * 1000) / 1000,
        Math.round((base[1] + jy) * 1000) / 1000,
        Math.round((base[2] + jz) * 1000) / 1000,
      ],
    }
  }
}

/**
 * Apply a deterministic, seeded motion to the scene so the video is temporally
 * dynamic. The motion is defined once, in the scene, and sampled consistently
 * across every frame — this is what makes the output a coherent video rather
 * than a stack of independent images.
 *
 * - The camera yaws (rotates around Y) at a seeded speed, giving an orbital
 *   view drift.
 * - A seeded subset of non-terrain objects rotate around Y at seeded speeds.
 *
 * All speeds are derived from the seed, so the motion is fully reproducible.
 */
function applyVideoMotion(spec, seed, durationMs) {
  const rng = createSceneRng(seed, spec.world?.name ?? 'video-motion')
  // Camera yaw speed in degrees/second, drawn from a small deterministic set.
  const cameraSpeeds = [30, 45, 60, 90]
  const cameraSpeed = cameraSpeeds[Math.floor(rng() * cameraSpeeds.length)]
  spec.camera = {
    ...spec.camera,
    motion: { type: 'rotate', axis: 'y', speed: cameraSpeed },
  }

  // Rotate a seeded subset of objects. Skip terrain (it is the ground).
  for (let i = 0; i < spec.objects.length; i++) {
    const object = spec.objects[i]
    if (object.kind === 'terrain') continue
    // Rotate roughly half the objects, chosen deterministically by the seed.
    if (rng() > 0.5) continue
    const speeds = [15, 30, 45, 60]
    const speed = speeds[Math.floor(rng() * speeds.length)]
    object.animation = { motion: { type: 'rotate', axis: 'y', speed } }
  }

  // Set the timeline duration so the motion plays out over the video.
  spec.timeline = { durationMs, tracks: [] }
}

/**
 * Generate a Klyvaron video from a prompt at a given tier.
 *
 * Compiles the prompt to a scene, applies the tier's geometry detail and a
 * seeded layout jitter, applies a deterministic seeded motion, builds the
 * temporal world, samples frames at the tier's frame rate, renders each frame
 * to real RGBA pixels, and encodes each frame to PNG. The video digest is a
 * hash over the ordered frame digests, verifying reproducibility and temporal
 * consistency.
 *
 * @param {object} options
 * @param {string} options.prompt the video prompt
 * @param {string} [options.tier] 'lite' | 'pro' | 'max' (default 'pro')
 * @param {number} [options.seed] reproducibility seed
 * @param {number} [options.frames] override the tier frame count
 * @param {number} [options.fps] override the tier frame rate
 * @returns {{ tier, modelId, width, height, frameCount, fps, durationMs, frames: Array<{timeMs, width, height, pixels, digest}>, digest, sceneDigest, compilation }}
 */
export function generateVideo(options = {}) {
  const { prompt, tier = 'pro', seed = 0 } = options
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new Error('a non-empty prompt is required')
  }
  const tierProfile = videoTier(tier)

  // A storyboard is a sequence of bounded scene prompts and frame ranges.
  // Single-prompt generation retains the original one-scene temporal pipeline.
  // Preserve the established bounded clamping behavior for ordinary clips.
  // Timeline renders are then checked strictly against their exact frame ranges.
  let frameCount = Math.max(1, Math.min(1000, Math.floor(Number(options.frames ?? tierProfile.frames))))
  const fps = Math.max(1, Math.min(1000, Math.floor(Number(options.fps ?? tierProfile.fps))))
  let durationMs = Math.round(frameCount * 1000 / fps)
  let timelineClips = null

  if (options.timeline !== undefined && options.timeline !== null) {
    const timeline = options.timeline
    if (!Number.isInteger(timeline.durationMs) || timeline.durationMs < 1 || timeline.durationMs > 600_000
      || !Number.isInteger(timeline.totalFrames) || timeline.totalFrames < 1 || timeline.totalFrames > 1000
      || !Array.isArray(timeline.tracks) || timeline.tracks.length !== 1
      || timeline.tracks[0]?.kind !== 'scene' || !Array.isArray(timeline.tracks[0].clips)) {
      throw new Error('timeline must contain one normalized scene track and bounded duration/frame metadata')
    }
    timelineClips = timeline.tracks[0].clips
    if (!timelineClips.length || timelineClips.length > 24) throw new Error('timeline must contain 1 to 24 scene clips')
    if (timeline.durationMs !== Math.round(timeline.totalFrames * 1000 / fps)) throw new Error('timeline durationMs does not match totalFrames and fps')
    if (options.frames !== undefined && options.frames !== timeline.totalFrames) throw new Error('frames must match timeline totalFrames')
    frameCount = timeline.totalFrames
    durationMs = timeline.durationMs
    let cursor = 0
    for (let i = 0; i < timelineClips.length; i += 1) {
      const clip = timelineClips[i]
      if (!Number.isInteger(clip.startFrame) || !Number.isInteger(clip.duration)
        || clip.startFrame !== cursor || clip.duration < 1 || clip.duration > 1800
        || typeof clip.prompt !== 'string' || !clip.prompt.trim() || clip.prompt.length > 4000) {
        throw new Error(`timeline.tracks[0].clips[${i}] must be contiguous and have a bounded prompt/duration`)
      }
      cursor += clip.duration
    }
    if (cursor !== frameCount) throw new Error('timeline clip durations must sum to totalFrames')
  }

  const compileScene = (scenePrompt, sceneSeed, { includeContext = false } = {}) => {
    const enrichedPrompt = includeContext && typeof options.context === 'string' && options.context
      ? `${scenePrompt}\n\n${options.context}`
      : scenePrompt
    const compiled = compilePrompt(enrichedPrompt, { seed: sceneSeed, maxObjects: tierProfile.maxObjects })
    applyGeometryDetail(compiled.spec, tierProfile.geometryDetail)
    applySeededJitter(compiled.spec, sceneSeed)
    applyVideoMotion(compiled.spec, sceneSeed, durationMs)
    return compiled.spec
  }

  let baseScene
  let report
  if (options.scene !== undefined && options.scene !== null) {
    if (!options.scene || !Array.isArray(options.scene.objects) || options.scene.objects.length > tierProfile.maxObjects) throw new Error(`The ${tier} video tier supports at most ${tierProfile.maxObjects} scene objects.`)
    baseScene = structuredClone(options.scene)
    report = { source: 'user_scene', objectCount: baseScene.objects.length }
  } else {
    baseScene = compileScene(prompt, seed)
    report = { source: timelineClips ? 'storyboard_timeline' : 'prompt', shotCount: timelineClips?.length ?? 1 }
  }

  const clipScenes = timelineClips
    ? timelineClips.map((clip, index) => ({
      startFrame: clip.startFrame,
      endFrame: clip.startFrame + clip.duration,
      scene: validateScene(compileScene(clip.prompt, seed + index + 1, { includeContext: true })),
    }))
    : null

  baseScene.timeline = timelineClips
    ? {
      durationMs,
      tracks: timelineClips.map((clip) => ({
        kind: 'scene', startFrame: clip.startFrame, duration: clip.duration, prompt: clip.prompt,
      })),
    }
    : { durationMs, tracks: [] }

  const scene = validateScene(baseScene)
  const frames = sampleFrames(scene, { frames: frameCount, fps, durationMs })
  const rendered = frames.map((frame, index) => {
    let frameScene = frame.scene
    if (clipScenes) {
      const active = clipScenes.find((clip) => index >= clip.startFrame && index < clip.endFrame)
      if (!active) throw new Error(`no timeline scene is active at frame ${index}`)
      const clipLocalFrame = index - active.startFrame
      const frameTime = clipLocalFrame * 1000 / fps
      frameScene = evaluateScene(active.scene, frameTime)
    }
    const image = renderScene(frameScene, {
      width: tierProfile.resolution.width,
      height: tierProfile.resolution.height,
      shadows: tierProfile.shadows,
    })
    return {
      timeMs: frame.timeMs,
      width: image.width,
      height: image.height,
      pixels: image.pixels,
      digest: image.digest,
    }
  })

  return {
    tier: tierProfile.tier,
    modelId: tierProfile.modelId,
    width: tierProfile.resolution.width,
    height: tierProfile.resolution.height,
    frameCount: rendered.length,
    fps,
    durationMs,
    frames: rendered,
    digest: videoDigest(rendered),
    sceneDigest: temporalDigest(scene),
    compilation: report,
  }
}

/** A digest over an ordered sequence of frame digests — the video fingerprint. */
function videoDigest(frames) {
  const h = createHash('sha256')
  for (const frame of frames) {
    h.update(frame.digest)
    h.update(';')
  }
  return h.digest('hex')
}

/**
 * Generate a Klyvaron video and encode it to a single-file Motion-JPEG-in-MP4
 * buffer in one step. Every sampled frame is encoded as a complete JPEG, then
 * wrapped in a genuine ISO Base Media (MP4) container — a real video file
 * with distinct frames and motion, verified by the media validator. No
 * external video encoder.
 *
 * @param {object} options same as generateVideo
 * @returns {{ tier, modelId, width, height, frameCount, fps, durationMs, mp4: Buffer, format: string, mimeType: string, digest }}
 */
export function generateVideoFile(options = {}) {
  const video = generateVideo(options)
  const jpegs = video.frames.map((frame) =>
    encodeJpeg(frame.pixels, frame.width, frame.height, 85),
  )
  const mp4 = encodeMp4(jpegs, video.fps, video.width, video.height)
  return {
    tier: video.tier,
    modelId: video.modelId,
    width: video.width,
    height: video.height,
    frameCount: video.frameCount,
    fps: video.fps,
    durationMs: video.durationMs,
    mp4,
    frameDigests: video.frames.map((frame) => frame.digest),
    format: 'mp4',
    mimeType: 'video/mp4',
    digest: video.digest,
  }
}

/**
 * Encode an already-generated video's frames to PNG buffers (one per frame).
 * Useful when the caller wants the frame sequence without the single-file
 * MP4 output.
 *
 * @param {object} video a result from generateVideo
 * @returns {Array<Buffer>} one PNG buffer per frame
 */
export function encodeVideoFrames(video) {
  if (!video || !Array.isArray(video.frames)) {
    throw new Error('a generated video with a frames array is required')
  }
  return video.frames.map((frame) => encodePng(frame.pixels, frame.width, frame.height))
}
