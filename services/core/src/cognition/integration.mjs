// Wiring seam between the unified non-ML cognitive core and the live request/plan +
// HSG media pipeline in app.mjs.
//
// This layer is deliberately thin: it translates runtime facts the app already has
// (a hardware probe snapshot, a routed model's tags, the user's request text and any
// explicit training/context consent) into a cognitive brief, and it never decides
// anything the core has not already decided deterministically. The core does the
// gating (modality support, budget) and the annotating (strategy, estimate, emotional
// consent, readiness); this file only feeds it the right inputs.
//
// No ML: every mapping here is a pure function over constants, and the core it calls
// is also ML-free (enforced by cognition.test.mjs).

import { TIERS, HARDWARE_CLASS } from './schema.mjs'
import { planRequest } from './reasoning.mjs'

/**
 * Map a detected-hardware snapshot to a cognitive HARDWARE_CLASS for throughput scaling.
 * Conservative: a small RAM footprint is reported as the weakest class rather than guessed.
 * @param {object} [hardware] - The result of hardware/detect.mjs's detectHardware().
 */
export function deriveHardwareClass(hardware = {}) {
  const ramGb = (Number(hardware.totalRamBytes) || 0) / 1024 ** 3
  if (Array.isArray(hardware.gpus) && hardware.gpus.length > 0 && ramGb >= 32) return HARDWARE_CLASS.WORKSTATION
  if (ramGb >= 16) return HARDWARE_CLASS.DESKTOP
  if (ramGb >= 4) return HARDWARE_CLASS.LAPTOP
  return HARDWARE_CLASS.MOBILE
}

/**
 * Pick a cognitive tier from a routed model's tags (Klyvaron tiers publish `tier:<id>`).
 * Falls back to Pro when the model carries no readable tier, so reasoning always gets a
 * budget rather than failing to plan.
 * @param {string[]} [tags]
 * @param {string} [fallback]
 */
export function tierFromModelTags(tags = [], fallback = TIERS.PRO) {
  const tag = (Array.isArray(tags) ? tags : []).find((t) => typeof t === 'string' && t.startsWith('tier:'))
  const t = tag ? tag.slice('tier:'.length) : null
  return t && Object.values(TIERS).includes(t) ? t : fallback
}

/**
 * Build the cognitive brief for a real request and attach it to the live response.
 *
 * Returns the plan brief on success. If the core REFUSES (e.g. an unsupported modality),
 * it returns a safe, error-shaped object instead of throwing, so the app's request path
 * keeps working and simply carries the honest reason. The three intelligences run here:
 *   - predictive: budget estimate + over-budget flag + recommended tier (never auto-upgrade)
 *   - adaptive:   deterministic strategy selection for the task shape
 *   - emotional:  consent-gated read of the user's own words (abstains without consent)
 *
 * @param {object} opts
 * @param {string} opts.tier - One of TIERS.
 * @param {string} [opts.text] - The user's request text (used when kind is not given).
 * @param {string} [opts.kind] - Optional explicit TASK_KIND (the media path knows it).
 * @param {object} [opts.params] - Task parameters for the predictive estimate.
 * @param {object[]} [opts.messages] - Conversation for the emotional read.
 * @param {object|null} [opts.consent] - Explicit, user-authorized consent, or null to abstain.
 * @param {string} [opts.hardwareClass] - Resolved HARDWARE_CLASS (defaults to desktop).
 */
export function buildBrief({ tier, text = '', kind = null, params = {}, messages = [], consent = null, hardwareClass } = {}) {
  const hw = hardwareClass ?? HARDWARE_CLASS.DESKTOP
  try {
    const brief = planRequest({ tier, text, hardwareClass: hw, params, messages, consent, kind })
    return { ...brief, error: null }
  } catch (error) {
    return {
      error: error?.message ?? String(error),
      tier: null,
      kind: null,
      strategy: null,
      estimate: null,
      qualification: null,
      overBudget: null,
      emotionalConsent: false,
    }
  }
}
