// Shared vocabulary, invariants and errors for the unified non-ML cognitive core.
//
// This layer composes the existing first-party engines (klyvaron HSG + adaptive loop)
// and adds the three intelligences: adaptive, predictive (resource/hardware) and
// emotional. It is the single place that defines what a "plan" is for both reasoning
// and media generation, so the three tiers mean the same thing across task kinds.
//
// HARD INVARIANT: no machine learning anywhere in this subtree. No trained weights,
// no learned parameters, no optimisation over data. All behaviour is deterministic
// given inputs and derives from frozen constants or episode-derived rules. The test
// `cognition.test.mjs` asserts the module graph imports nothing that violates this.

import { TIERS, HARDWARE_CLASS } from '../klyvaron/tiers.mjs'

export { TIERS, HARDWARE_CLASS }

/** The three task kinds the unified core plans for. */
export const TASK_KIND = Object.freeze({
  REASONING: 'reasoning',
  IMAGE: 'image',
  VIDEO: 'video',
})

/** The three intelligences, named so logs and capability reports stay unambiguous. */
export const INTELLIGENCE = Object.freeze({
  ADAPTIVE: 'adaptive',
  PREDICTIVE: 'predictive',
  EMOTIONAL: 'emotional',
})

export class CognitionError extends Error {
  constructor(message, code = 'cognition_error') {
    super(message)
    this.name = 'CognitionError'
    this.code = code
  }
}

/**
 * Validate and normalise a plan description. Pure data only -- no closures, no model
 * state -- so a plan can be estimated, logged and replayed without side effects.
 * @param {object} plan
 * @param {string} plan.tier - One of TIERS.
 * @param {string} plan.kind - One of TASK_KIND.
 * @param {string} plan.hardwareClass - One of HARDWARE_CLASS.
 * @param {object} [plan.params] - Task-specific parameters (frames, quality, ...).
 */
export function describePlan({ tier, kind, hardwareClass, params = {} } = {}) {
  if (!Object.values(TIERS).includes(tier)) throw new CognitionError(`unknown tier: ${tier}`, 'unknown_tier')
  if (!Object.values(TASK_KIND).includes(kind)) throw new CognitionError(`unknown task kind: ${kind}`, 'unknown_kind')
  if (!Object.values(HARDWARE_CLASS).includes(hardwareClass)) throw new CognitionError(`unknown hardware class: ${hardwareClass}`, 'unknown_hardware')
  return Object.freeze({ tier, kind, hardwareClass, params: { ...params } })
}
