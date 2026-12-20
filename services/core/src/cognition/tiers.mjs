// Unified capability profiles for the three Klyvaron tiers, spanning BOTH reasoning
// and media generation. A tier is one budget that applies across task kinds; the
// resource estimates in predictive.mjs and the execution bounds in reasoning.mjs both
// read from here, so a "max" request means the same thing whether it reasons or renders.
//
// No ML: every number is a frozen constant chosen by design, not fitted to data.

import { TIERS, HARDWARE_CLASS } from '../klyvaron/tiers.mjs'

export { TIERS, HARDWARE_CLASS }

// Reasoning budget per tier: how far the unified core may think before answering.
const REASONING = Object.freeze({
  [TIERS.LITE]: Object.freeze({ maxSteps: 4, workingMemory: 8, branching: 1, reflectionDepth: 1, skillReuse: true }),
  [TIERS.PRO]: Object.freeze({ maxSteps: 12, workingMemory: 24, branching: 2, reflectionDepth: 2, skillReuse: true }),
  [TIERS.MAX]: Object.freeze({ maxSteps: 32, workingMemory: 64, branching: 3, reflectionDepth: 3, skillReuse: true }),
})

// Media budget per tier: relative compute units, peak memory (MiB), time budget (s),
// supported modalities and a max frame count for video.
const MEDIA = Object.freeze({
  [TIERS.LITE]: Object.freeze({ computeUnits: 4, memoryMiB: 512, timeBudgetSec: 30, modalities: ['image'], maxFrames: 0 }),
  [TIERS.PRO]: Object.freeze({ computeUnits: 16, memoryMiB: 2048, timeBudgetSec: 120, modalities: ['image', 'video'], maxFrames: 240 }),
  [TIERS.MAX]: Object.freeze({ computeUnits: 48, memoryMiB: 8192, timeBudgetSec: 600, modalities: ['image', 'video'], maxFrames: 1200 }),
})

// Adaptive budget per tier: how many past episodes inform reuse, and how many verified
// successes are required before a strategy is promoted.
const ADAPTIVE = Object.freeze({
  [TIERS.LITE]: Object.freeze({ episodeWindow: 16, promoteAfter: 2 }),
  [TIERS.PRO]: Object.freeze({ episodeWindow: 64, promoteAfter: 2 }),
  [TIERS.MAX]: Object.freeze({ episodeWindow: 256, promoteAfter: 1 }),
})

// Emotional intelligence is consent-gated on EVERY tier; no tier may infer without it.
// This is a deliberate, load-bearing mirror of klyvaron/affect.mjs's consent-first rule.
const EMOTIONAL = Object.freeze({
  [TIERS.LITE]: Object.freeze({ consentRequired: true, toneAdaptation: true }),
  [TIERS.PRO]: Object.freeze({ consentRequired: true, toneAdaptation: true }),
  [TIERS.MAX]: Object.freeze({ consentRequired: true, toneAdaptation: true }),
})

/** Full unified profile for a tier, frozen. */
export function tierProfile(tier) {
  if (!Object.values(TIERS).includes(tier)) throw new Error(`unknown tier: ${tier}`)
  return Object.freeze({
    tier,
    reasoning: REASONING[tier],
    media: MEDIA[tier],
    adaptive: ADAPTIVE[tier],
    emotional: EMOTIONAL[tier],
  })
}

/** Whether a tier can serve a given media modality. */
export function supportsModality(tier, modality) {
  return tierProfile(tier).media.modalities.includes(modality)
}
