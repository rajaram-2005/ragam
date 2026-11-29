// Hybrid Scene Generation — Klyvaron Video Studio app (Directive §7, Phase 7).
//
// The Video Studio application: a service that turns generation requests into
// Klyvaron videos through the native Video engine (Phase 6). It validates each
// request fail-closed (including the frame count and frame rate bounds), runs
// the deterministic engine, records the job, audits the request, and returns
// the video (single-file MP4 bytes) with its reproducibility digest and job
// metadata.
//
// This is a native Klyvaron application: it calls the deterministic HSG engine
// directly. There is no external video provider, no weights, and no fallback
// to an external generator. Every frame comes from one temporal world, so the
// same request always yields the same video, temporally consistent.

import { StudioBase, StudioError, STUDIO_LIMITS } from './studio.mjs'
import { generateVideoFile, VIDEO_TIER_IDS } from './video-engine.mjs'

/** Bounds on the video-specific request fields. */
const VIDEO_LIMITS = Object.freeze({
  FRAMES_MAX: 1000,
  FPS_MAX: 1000,
})

/** Validate the frame count field fail-closed. */
function validateFrames(value, field) {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n) || n < 1 || n > VIDEO_LIMITS.FRAMES_MAX) {
    throw new StudioError(`${field} must be an integer from 1 to ${VIDEO_LIMITS.FRAMES_MAX}`, { code: 'invalid_request', field })
  }
  return n
}

/** Validate the frame-rate field fail-closed. */
function validateFps(value, field) {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n) || n < 1 || n > VIDEO_LIMITS.FPS_MAX) {
    throw new StudioError(`${field} must be an integer from 1 to ${VIDEO_LIMITS.FPS_MAX}`, { code: 'invalid_request', field })
  }
  return n
}

/**
 * The Klyvaron Video Studio.
 *
 * @example
 * const studio = new VideoStudio()
 * const result = studio.execute({ prompt: 'a house on a coast', tier: 'lite', seed: 7 })
 * // result.mp4 is an MP4 video buffer, result.digest is the video reproducibility digest.
 */
export class VideoStudio extends StudioBase {
  constructor(options = {}) {
    super(options)
    this.tierIds = VIDEO_TIER_IDS
    this.extraValidators = { frames: validateFrames, fps: validateFps }
  }

  get engineName() {
    return 'video'
  }

  /**
   * Generate a video (single-file MP4 bytes) from a normalized request.
   * @param {object} request { prompt, tier, seed, frames?, fps? }
   * @returns {{ tier, modelId, width, height, frameCount, fps, durationMs, mp4, format, mimeType, digest }}
   */
  generate(request) {
    return generateVideoFile(request)
  }
}

export { VIDEO_LIMITS, STUDIO_LIMITS }
