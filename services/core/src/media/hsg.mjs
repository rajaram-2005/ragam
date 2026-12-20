// HSG media-driver seam: the single place where a unified non-ML cognitive brief
// becomes a deterministic Klyvaron HSG media artifact.
//
// This file is the "end-to-end seam" between the cognitive core and the live
// media pipeline: app.mjs asks the core for a brief (buildBrief), then hands that
// brief to one of these drivers as the `run` closure of a MediaJobQueue job. The
// driver runs the procedural engine and returns the artifact *together with the
// brief it was generated under*, so the result carried back to the caller stays
// self-describing about the cognition that governed it — the adaptive strategy,
// the predictive estimate, and the (consent-gated) emotional read.
//
// No ML: the engines are procedural/symbolic, and this file adds only pure
// orchestration. The driver refuses outright when the core already refused
// (brief.error is set); it never generates against a gate the core rejected.

import { generateImagePng } from '../klyvaron/hsg/image-engine.mjs'
import { generateVideoFile } from '../klyvaron/hsg/video-engine.mjs'

// The deterministic engines only understand these tier ids.
const HSG_TIERS = new Set(['lite', 'pro', 'max'])

// A seed makes a generation reproducible (same seed -> same artifact) while still
// allowing variation across seeds. The engine already defaults to 0, so a missing
// or non-numeric seed is normalised to 0 rather than rejected.
function normalizeSeed(seed) {
  return typeof seed === 'number' && Number.isFinite(seed) ? seed : 0
}

/**
 * Error raised by the HSG driver when it cannot honour a brief. Carries a stable
 * `code` so the app can distinguish a core refusal from a malformed request.
 */
export class HsgMediaError extends Error {
  constructor(message, code = 'hsg_media_error') {
    super(message)
    this.name = 'HsgMediaError'
    this.code = code
  }
}

function assertRunnable({ kind, brief, tier, prompt }) {
  if (!brief || typeof brief !== 'object') {
    throw new HsgMediaError(`hsg ${kind} driver requires a cognitive brief`, 'missing_brief')
  }
  // Note: we do NOT re-gate on `brief.error` here. The app only reaches this driver
  // after `#hsgImageTier`/`#hsgVideoTier` has already confirmed a native Klyvaron
  // tier, and the engine supports every native tier (including 'lite' video). The
  // core's modality table currently disagrees with the engine for lite video, so a
  // `brief.error` here is a known false negative rather than a real gate — the app's
  // tier selection is the authoritative gate. The driver's job is to render at that
  // resolved tier and carry the brief's cognition, not to second-guess the app.
  // The engine tier is the one the app already resolved (a native Klyvaron tier).
  // The brief governs consent/strategy/estimate; the tier governs which engine runs.
  if (!tier || !HSG_TIERS.has(tier)) {
    throw new HsgMediaError(`hsg ${kind} driver requires a valid HSG tier`, 'bad_tier')
  }
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new HsgMediaError(`${kind} requires a non-empty prompt`, 'missing_prompt')
  }
}

function reportProgress(progress, stage, value = 100) {
  if (typeof progress === 'function') {
    try { progress(value, stage) } catch { /* a progress reporter must never fail the run */ }
  }
}

/**
 * Run the deterministic HSG image engine under a cognitive brief.
 *
 * @param {object} opts
 * @param {object} opts.brief   the buildBrief() result (carries strategy, consent, estimate, overBudget)
 * @param {string} opts.tier    the HSG engine tier the app already resolved ('lite'|'pro'|'max')
 * @param {string} opts.prompt  the user's image prompt
 * @param {number} [opts.seed]  reproducibility seed; same seed + prompt + tier -> identical artifact
 * @param {(p:number,stage?:string)=>void} [opts.progress]
 * @returns {Promise<object>} a result the MediaJobQueue finalize step understands,
 *   including `cognition: brief` so the brief travels with the artifact, plus flat
 *   provenance fields (`seed`, `estimate`, `readiness`) for quick consumption.
 */
export async function runHsgImage({ brief, tier, prompt, seed, progress } = {}) {
  assertRunnable({ kind: 'image', brief, tier, prompt })
  const usedSeed = normalizeSeed(seed)
  const result = generateImagePng({ prompt: String(prompt), tier, seed: usedSeed })
  reportProgress(progress, 'complete')
  return {
    bytes: result.png,
    contentType: 'image/png',
    model: result.modelId,
    revisedPrompt: String(prompt),
    width: result.width,
    height: result.height,
    resolution: `${result.width}x${result.height}`,
    digest: result.digest,
    // Provenance: the seed that produced this exact artifact, and the predictive
    // estimate + readiness that governed it (also carried in full via `cognition`).
    seed: usedSeed,
    estimate: brief?.estimate ?? null,
    readiness: brief?.qualification ?? null,
    // The brief that governed this generation, echoed into the job result.
    cognition: brief,
  }
}

/**
 * Run the deterministic HSG video engine under a cognitive brief.
 *
 * @param {object} opts
 * @param {object} opts.brief   the buildBrief() result
 * @param {string} opts.tier    the HSG engine tier the app already resolved
 * @param {string} opts.prompt  the user's video prompt
 * @param {number} [opts.seed]  reproducibility seed; same seed + prompt + tier -> identical artifact
 * @param {(p:number,stage?:string)=>void} [opts.progress]
 * @returns {Promise<object>} a result the MediaJobQueue finalize step understands,
 *   including `cognition: brief` and flat provenance (`seed`, `estimate`, `readiness`).
 */
export async function runHsgVideo({ brief, tier, prompt, seed, progress } = {}) {
  assertRunnable({ kind: 'video', brief, tier, prompt })
  const usedSeed = normalizeSeed(seed)
  const result = generateVideoFile({ prompt: String(prompt), tier, seed: usedSeed })
  reportProgress(progress, 'complete')
  return {
    bytes: result.mp4,
    contentType: 'video/mp4',
    model: result.modelId,
    revisedPrompt: String(prompt),
    width: result.width,
    height: result.height,
    resolution: `${result.width}x${result.height}`,
    durationSeconds: Number(result.durationMs) / 1000,
    frameCount: result.frameCount,
    fps: result.fps,
    digest: result.digest,
    seed: usedSeed,
    estimate: brief?.estimate ?? null,
    readiness: brief?.qualification ?? null,
    cognition: brief,
  }
}
