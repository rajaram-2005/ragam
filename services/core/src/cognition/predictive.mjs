// Predictive intelligence -- RESOURCE / HARDWARE usage only (per the agreed scope).
//
// Given a plan (tier, task kind, hardware class, params) it returns deterministic
// estimates of compute units, peak memory, expected time, and a qualification outcome.
//
// No ML: estimates come from hand-authored per-tier, per-kind tables indexed by hardware
// class. There is no regression model; the numbers are constants plus a transparent
// scaling rule. This is what lets the core refuse or downgrade a request BEFORE it runs,
// rather than discovering it is over budget mid-flight.

import { TIERS, HARDWARE_CLASS, deriveRuntimeCapabilityReadiness } from '../klyvaron/tiers.mjs'
import { tierProfile } from './tiers.mjs'
import { TASK_KIND, describePlan, CognitionError } from './schema.mjs'

// Relative throughput of each hardware class vs the reference (desktop CPU = 1.0).
// Frozen; not measured or fitted at runtime.
const HARDWARE_THROUGHPUT = Object.freeze({
  [HARDWARE_CLASS.MOBILE]: 0.35,
  [HARDWARE_CLASS.LAPTOP]: 0.7,
  [HARDWARE_CLASS.DESKTOP]: 1.0,
  [HARDWARE_CLASS.WORKSTATION]: 1.8,
  [HARDWARE_CLASS.REMOTE]: 2.5,
})

// Base cost of one unit of work, by task kind and tier scaling anchor.
const BASE = Object.freeze({
  [TASK_KIND.REASONING]: { units: 1, seconds: 0.4 },
  [TASK_KIND.IMAGE]: { units: 6, seconds: 2.0 },
  [TASK_KIND.VIDEO]: { units: 18, seconds: 6.0 },
})

/** Relative compute units a plan will consume. */
export function estimateCompute({ tier, kind, params = {} } = {}) {
  const profile = tierProfile(tier)
  const base = BASE[kind]
  if (!base) throw new CognitionError(`cannot estimate compute for kind: ${kind}`, 'unknown_kind')
  const scale = kind === TASK_KIND.VIDEO
    ? Math.max(1, Number(params.frames ?? profile.media.maxFrames) / 120)
    : Math.max(1, Number(params.quality ?? 1))
  return Math.round(profile.media.computeUnits * base.units * scale)
}

/** Peak memory in MiB a plan will require. */
export function estimateMemory({ tier, kind } = {}) {
  const profile = tierProfile(tier)
  const overhead = kind === TASK_KIND.REASONING ? 64 : 0
  return profile.media.memoryMiB + overhead
}

/** Expected wall-clock seconds, adjusted for the hardware class's throughput. */
export function estimateTime({ tier, kind, hardwareClass, params = {} } = {}) {
  const profile = tierProfile(tier)
  const base = BASE[kind]
  const throughput = HARDWARE_THROUGHPUT[hardwareClass] ?? 1.0
  const scale = kind === TASK_KIND.VIDEO
    ? Math.max(1, Number(params.frames ?? profile.media.maxFrames) / 120)
    : Math.max(1, Number(params.quality ?? 1))
  const seconds = (profile.media.computeUnits * base.seconds * scale) / throughput
  return Math.round(seconds * 10) / 10
}

/**
 * Qualification outcome for a plan, reusing the existing honest readiness derivation so a
 * prediction can never claim more than the runtime can actually demonstrate.
 */
export function predictQualification({
  tier, hardwareClass, artifactPresent = true, digestVerified = true,
  qualification = { qualified: true }, trainingRequired = false, openSubtasks = [],
} = {}) {
  // Mobile may only run the Lite tier; anything heavier is unsupported on that class.
  const hardwareSupported = hardwareClass !== HARDWARE_CLASS.MOBILE || tier === TIERS.LITE
  return deriveRuntimeCapabilityReadiness({
    artifactPresent, digestVerified, qualification, trainingRequired, hardwareSupported, openSubtasks,
  })
}

/**
 * One call the orchestrator uses before execution: estimate the cost and refuse/downgrade
 * if it exceeds the tier's budget. Returns the estimate plus a recommended tier.
 */
export function evaluateBudget(plan) {
  const p = describePlan(plan)
  const profile = tierProfile(p.tier)
  const est = {
    computeUnits: estimateCompute(p),
    memoryMiB: estimateMemory(p),
    seconds: estimateTime(p),
    qualification: predictQualification({ tier: p.tier, hardwareClass: p.hardwareClass }),
  }
  est.overBudget = est.seconds > profile.media.timeBudgetSec || est.memoryMiB > profile.media.memoryMiB
  est.recommended = est.overBudget ? TIERS.LITE : p.tier
  return est
}
