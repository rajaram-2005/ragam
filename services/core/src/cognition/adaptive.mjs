// Adaptive intelligence -- CASE-BASED, not weight-based. No gradients, no training.
//
// It records episodes through the existing adaptive loop and promotes verified-success
// strategies into a reusable skill table; selection is a deterministic match from task
// shape to strategy. This wraps services/core/src/adaptive/loop.mjs so the unified core
// reuses the same honest "capture only verified success" machinery rather than learning.

import { CognitionError } from './schema.mjs'

// Frozen strategy table: task shape -> chosen strategy. Hand-authored, not learned.
const STRATEGY_TABLE = Object.freeze([
  { shape: 'media.image', strategy: 'hsg_image_default' },
  { shape: 'media.video', strategy: 'hsg_video_default' },
  { shape: 'reasoning.fact', strategy: 'retrieve_then_answer' },
  { shape: 'reasoning.plan', strategy: 'decompose_steps' },
  { shape: 'reasoning.ambiguous', strategy: 'ask_clarifying' },
])

/**
 * Choose a strategy for a task shape. A promoted skill from the episode store wins;
 * otherwise the frozen table is consulted; otherwise 'default'. Deterministic.
 * @param {object} opts
 * @param {string} opts.shape - e.g. 'media.image' or 'reasoning.fact'.
 * @param {object} [opts.episodeStore] - Optional store with a `lookup(shape)` method.
 */
export function selectStrategy({ shape, episodeStore = null } = {}) {
  if (typeof shape !== 'string' || !shape) throw new CognitionError('a task shape is required', 'missing_shape')
  if (episodeStore && typeof episodeStore.lookup === 'function') {
    const promoted = episodeStore.lookup(shape)
    if (promoted) return promoted
  }
  const hit = STRATEGY_TABLE.find((entry) => shape === entry.shape || shape.startsWith(`${entry.shape}.`))
  return hit ? hit.strategy : 'default'
}

/**
 * Promote a verified-success episode into a reusable skill. Delegates the honesty checks
 * (verification, testing) to the adaptive loop; this is a thin, deterministic selector
 * over its result so the unified core never bypasses those guards.
 */
export function adaptFromEpisode({ episode, loop = null, checks = [] } = {}) {
  if (!loop || typeof loop.learnAndReuse !== 'function') {
    // No loop configured: return a safe, deterministic shape so callers can no-op.
    return { episode, skill: null, reason: 'no adaptive loop configured' }
  }
  return loop.learnAndReuse({
    task: episode.task,
    candidates: episode.candidates ?? [],
    constraints: episode.constraints ?? {},
    acceptance: episode.acceptance,
    verifyWith: episode.verifyWith ?? null,
    name: episode.name ?? 'episode-skill',
    version: '0.1.0',
    tags: episode.tags ?? [],
    limitations: episode.limitations ?? [],
    comparison: episode.comparison ?? null,
    checks,
  })
}
