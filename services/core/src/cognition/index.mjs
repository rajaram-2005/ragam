// Unified cognitive core: one entry point that serves both reasoning and media generation
// across the Lite/Pro/Max tiers using three non-ML intelligences.
//
//   import { cognitiveCore } from './cognition/index.mjs'
//   const brief = cognitiveCore.plan({ tier, text, hardwareClass, params, messages, consent })
//
// Everything underneath is deterministic and free of machine learning. See
// docs/38-cognitive-architecture.md for the full design and the honesty invariants.

import { TIERS, TASK_KIND } from './schema.mjs'
import { tierProfile, supportsModality } from './tiers.mjs'
import * as predictive from './predictive.mjs'
import * as adaptive from './adaptive.mjs'
import * as emotional from './emotional.mjs'
import { planRequest, present, classifyIntent } from './reasoning.mjs'

export {
  TIERS, TASK_KIND, tierProfile, supportsModality,
  predictive, adaptive, emotional, planRequest, present, classifyIntent,
}

/** The public surface of the unified, non-ML cognitive core. */
export const cognitiveCore = Object.freeze({
  tiers: TIERS,
  /** Plan a request and gate it against the tier budget. @see reasoning.planRequest */
  plan: planRequest,
  /** Apply emotionally-aware tone. @see reasoning.present */
  present,
  /** Classify a request into a task kind. @see reasoning.classifyIntent */
  classify: classifyIntent,
  /** Resource/hardware predictive intelligence. */
  predict: predictive,
  /** Case-based adaptive intelligence. */
  adapt: adaptive,
  /** Consent-gated emotional intelligence. */
  feel: emotional,
})
