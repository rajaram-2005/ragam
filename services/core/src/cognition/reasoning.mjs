// Unified reasoning/media path for the cognitive core.
//
// A request is classified by task kind, bounded by the tier profile, checked against the
// predictive budget BEFORE execution, and (where relevant) given emotionally-aware tone on
// the way out. Deep execution logic -- calling the HSG engines or the adaptive loop -- is
// intentionally stubbed: this file is the scaffold that wires the three intelligences
// together, not the implementation of the engines themselves.

import { TIERS, TASK_KIND, describePlan, CognitionError } from './schema.mjs'
import { tierProfile, supportsModality } from './tiers.mjs'
import { evaluateBudget } from './predictive.mjs'
import { selectStrategy } from './adaptive.mjs'
import { readEmotionalState, adaptTone } from './emotional.mjs'

/**
 * Deterministic intent classification (no ML). Extends the rules in adaptive/intent.mjs.
 * @param {object} opts
 * @param {string} [opts.text] - The user's request text.
 */
export function classifyIntent({ text = '' } = {}) {
  const t = String(text).toLowerCase()
  if (/(generate|render|draw|make an image|make a video|picture of|clip of|video of)/.test(t)) {
    return t.includes('video') || t.includes('clip') ? TASK_KIND.VIDEO : TASK_KIND.IMAGE
  }
  return TASK_KIND.REASONING
}

/**
 * Plan-and-gate: classify, refuse/downgrade if over the tier budget, choose a strategy, and
 * read consent-gated emotional context. Returns an execution brief; the actual `execute` call
 * into the HSG engines / adaptive loops is filled in during implementation.
 */
export function planRequest({ tier, text, hardwareClass, params = {}, messages = [], consent = null, kind = null } = {}) {
  // The caller may already know the task kind (the media path knows it from the model id);
  // otherwise derive it deterministically from the text. Either way the rest of the plan
  // is the same, so the three tiers mean one thing across reasoning and media generation.
  const resolvedKind = kind && Object.values(TASK_KIND).includes(kind) ? kind : classifyIntent({ text })
  if (resolvedKind !== TASK_KIND.REASONING && !supportsModality(tier, resolvedKind)) {
    throw new CognitionError(`${tier} does not support modality ${resolvedKind}`, 'unsupported_modality')
  }
  const plan = describePlan({ tier, kind: resolvedKind, hardwareClass, params })
  const budget = evaluateBudget(plan)
  const shape = resolvedKind === TASK_KIND.REASONING ? 'reasoning.fact' : `media.${resolvedKind}`
  const strategy = selectStrategy({ shape })
  const emotional = readEmotionalState({ userId: params.userId, messages, consent })
  return {
    tier: budget.recommended,
    kind: resolvedKind,
    strategy,
    estimate: {
      computeUnits: budget.computeUnits,
      memoryMiB: budget.memoryMiB,
      seconds: budget.seconds,
    },
    qualification: budget.qualification,
    overBudget: budget.overBudget,
    emotionalConsent: emotional?.consent ?? false,
    // Execution delegates to the existing engines; stubbed in the scaffold.
    execute: null,
  }
}

/** Apply emotionally-aware tone to a response draft. */
export function present({ draft, emotional = null, tone = 'neutral' } = {}) {
  return adaptTone({ draft, state: emotional, tone })
}
