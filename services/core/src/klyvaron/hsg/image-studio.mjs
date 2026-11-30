// Hybrid Scene Generation — Klyvaron Image Studio app (Directive §7, Phase 7).
//
// The Image Studio application: a service that turns generation requests into
// Klyvaron images through the native Image engine (Phase 4). It validates each
// request fail-closed, runs the deterministic engine, records the job, audits
// the request, and returns the image (PNG bytes) with its reproducibility
// digest and job metadata.
//
// This is a native Klyvaron application: it calls the deterministic HSG engine
// directly. There is no external image provider, no weights, and no fallback
// to an external generator. The same request always yields the same image.

import { StudioBase } from './studio.mjs'
import { generateImagePng, IMAGE_TIER_IDS } from './image-engine.mjs'

/**
 * The Klyvaron Image Studio.
 *
 * @example
 * const studio = new ImageStudio()
 * const result = studio.execute({ prompt: 'a house on a coast', tier: 'pro', seed: 7 })
 * // result.png is a PNG buffer, result.digest is the reproducibility digest.
 */
export class ImageStudio extends StudioBase {
  constructor(options = {}) {
    super(options)
    this.tierIds = IMAGE_TIER_IDS
  }

  get engineName() {
    return 'image'
  }

  /**
   * Generate an image (PNG bytes) from a normalized request.
   * @param {object} request { prompt, tier, seed }
   * @returns {{ tier, modelId, width, height, png, digest }}
   */
  generate(request) {
    return generateImagePng(request)
  }
}
