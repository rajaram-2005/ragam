// Video storyboard and timeline planning (Directive §11, Phase 5).
//
// The Video Studio's production surface: a storyboard is an ordered list of
// shots that compose into a timeline before anything is rendered. This module
// is deliberately deterministic and provider-free — it validates a storyboard,
// builds the timeline, and composes a render prompt, but never calls a
// provider. A provider call happens only when the composed plan is handed to
// the media workflow's render queue, exactly as a single-prompt generation does.
//
// Everything here fails closed: a malformed storyboard is refused with the
// offending field named, and no partial or guessed timeline is produced.

export const STORYBOARD_LIMITS = Object.freeze({
  MIN_SHOTS: 1,
  MAX_SHOTS: 24,
  MIN_SHOT_PROMPT: 3,
  MAX_SHOT_PROMPT: 4_000,
  MIN_DURATION_MS: 500,
  MAX_DURATION_MS: 60_000,
  MAX_TOTAL_MS: 600_000,
})

export class StoryboardError extends Error {
  constructor(message, { code = 'storyboard_error', status = 400, field = null } = {}) {
    super(message)
    this.name = 'StoryboardError'
    this.code = code
    this.status = status
    this.field = field
  }
}

const clampInt = (value, min, max) => {
  const n = Math.floor(Number(value))
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

/**
 * Validate and normalise a single shot.
 * @param {object} shot
 * @param {number} index
 */
function normaliseShot(shot, index) {
  if (!shot || typeof shot !== 'object') {
    throw new StoryboardError(`shot ${index + 1} must be an object`, { field: `shots[${index}]` })
  }
  const prompt = typeof shot.prompt === 'string' ? shot.prompt.trim() : ''
  if (prompt.length < STORYBOARD_LIMITS.MIN_SHOT_PROMPT || prompt.length > STORYBOARD_LIMITS.MAX_SHOT_PROMPT) {
    throw new StoryboardError(
      `shot ${index + 1} prompt must be ${STORYBOARD_LIMITS.MIN_SHOT_PROMPT}–${STORYBOARD_LIMITS.MAX_SHOT_PROMPT} characters`,
      { field: `shots[${index}].prompt` },
    )
  }
  const durationMs = clampInt(shot.durationMs, STORYBOARD_LIMITS.MIN_DURATION_MS, STORYBOARD_LIMITS.MAX_DURATION_MS)
  if (durationMs === null) {
    throw new StoryboardError(
      `shot ${index + 1} durationMs must be an integer in ${STORYBOARD_LIMITS.MIN_DURATION_MS}–${STORYBOARD_LIMITS.MAX_DURATION_MS}`,
      { field: `shots[${index}].durationMs` },
    )
  }
  return { index, prompt, durationMs }
}

/**
 * Build a storyboard: validate every shot, compute the timeline, and compose
 * a render prompt. Fail-closed — any invalid shot throws before a timeline is
 * returned, so a caller never renders a partially-valid plan.
 *
 * @param {object} input
 * @param {Array<{prompt: string, durationMs: number}>} input.shots ordered shots
 * @param {string} [input.aspectRatio] e.g. '16:9'
 * @param {string} [input.style] optional advisory style note
 */
export function createStoryboard(input = {}) {
  const shots = Array.isArray(input.shots) ? input.shots : null
  if (!shots) {
    throw new StoryboardError('a storyboard needs a shots array', { field: 'shots' })
  }
  if (shots.length < STORYBOARD_LIMITS.MIN_SHOTS || shots.length > STORYBOARD_LIMITS.MAX_SHOTS) {
    throw new StoryboardError(
      `a storyboard needs ${STORYBOARD_LIMITS.MIN_SHOTS}–${STORYBOARD_LIMITS.MAX_SHOTS} shots, not ${shots.length}`,
      { field: 'shots' },
    )
  }

  const normalised = shots.map(normaliseShot)
  let total = 0
  const timeline = normalised.map((shot) => {
    const offsetMs = total
    total += shot.durationMs
    return { index: shot.index, prompt: shot.prompt, durationMs: shot.durationMs, offsetMs, endMs: total }
  })
  if (total > STORYBOARD_LIMITS.MAX_TOTAL_MS) {
    throw new StoryboardError(
      `the timeline is ${total}ms, over the ${STORYBOARD_LIMITS.MAX_TOTAL_MS}ms maximum`,
      { field: 'shots' },
    )
  }

  // The render prompt is a deterministic, bounded composition of the shots.
  // It records each shot's span so the render is traceable to the plan.
  const composedPrompt = normalised
    .map((shot, i) => `[shot ${i + 1}, ${shot.durationMs}ms] ${shot.prompt}`)
    .join('\n')

  return Object.freeze({
    aspectRatio: typeof input.aspectRatio === 'string' && input.aspectRatio.trim() ? input.aspectRatio.trim().slice(0, 16) : null,
    style: typeof input.style === 'string' && input.style.trim() ? input.style.trim().slice(0, 500) : null,
    shots: timeline,
    shotCount: timeline.length,
    totalDurationMs: total,
    composedPrompt,
  })
}

/**
 * Split a total duration budget across shots as evenly as possible, keeping
 * every shot within the allowed range. Deterministic and bounded — used to
 * seed a storyboard from a duration and a shot count without guessing.
 *
 * @param {number} durationMs total budget
 * @param {number} shotCount
 */
export function evenlyDistribute(durationMs, shotCount) {
  const total = clampInt(durationMs, STORYBOARD_LIMITS.MIN_DURATION_MS, STORYBOARD_LIMITS.MAX_TOTAL_MS)
  const count = clampInt(shotCount, STORYBOARD_LIMITS.MIN_SHOTS, STORYBOARD_LIMITS.MAX_SHOTS)
  if (total === null || count === null) {
    throw new StoryboardError('durationMs and shotCount must be within the storyboard limits', { field: 'durationMs' })
  }
  const base = Math.floor(total / count)
  if (base < STORYBOARD_LIMITS.MIN_DURATION_MS || base > STORYBOARD_LIMITS.MAX_DURATION_MS) {
    throw new StoryboardError(
      `a ${total}ms budget across ${count} shots gives ${base}ms per shot, outside ${STORYBOARD_LIMITS.MIN_DURATION_MS}–${STORYBOARD_LIMITS.MAX_DURATION_MS}ms`,
      { field: 'durationMs' },
    )
  }
  const shots = []
  let remaining = total
  for (let i = 0; i < count; i += 1) {
    const take = i === count - 1 ? remaining : base
    shots.push({ index: i, prompt: '', durationMs: take })
    remaining -= take
  }
  return shots
}
