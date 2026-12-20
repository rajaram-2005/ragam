// Emotional intelligence -- consent-gated, rule-based, NEVER diagnostic.
//
// This formalises the existing klyvaron/affect.mjs reader as a first-class intelligence of
// the unified core. It reads ONLY the user's own words, cites the message each signal came
// from, abstains on unmatched messages, and refuses to diagnose or to claim its own
// feelings. Response-side tone adaptation is constrained by adaptive/wording.mjs's banned
// emotional-claim guards. No ML: the state set and phrase list are frozen constants.

import {
  signalsFrom, trajectory, forget, AFFECT_STATES, DIAGNOSIS_TERMS, AffectError,
} from '../klyvaron/affect.mjs'

export { AFFECT_STATES, DIAGNOSIS_TERMS, AffectError }

/**
 * Read citeable, abstention-tracked signals under explicit consent. Returns a result with
 * `consent: false` (never a guess, never a synthesised state) when consent is absent.
 */
export function readEmotionalState({ userId, messages, consent }) {
  try {
    const result = signalsFrom({ userId, messages, consent })
    const traj = trajectory({ signals: result.signals })
    return { signals: result.signals, abstained: result.abstained, trajectory: traj, consent: true }
  } catch (error) {
    if (error instanceof AffectError) {
      return { signals: [], abstained: [], trajectory: null, consent: false, reason: error.message }
    }
    throw error
  }
}

/**
 * Adapt a response draft's tone. The wording guard layer (adaptive/wording.mjs) is the single
 * authority that blocks fabricated emotional history and claimed feelings, so this can never
 * overclaim regardless of tier. We may only ACKNOWLEDGE the user's own expressed words.
 * @param {object} opts
 * @param {object} opts.draft - The response draft to annotate.
 * @param {object|null} [opts.state] - Result of readEmotionalState, or null.
 * @param {string} [opts.tone] - Caller-chosen tone; never inferred from the user.
 */
export function adaptTone({ draft, state = null, tone = 'neutral' } = {}) {
  const acknowledged = state && Array.isArray(state.signals)
    ? state.signals.map((s) => s.state)
    : []
  return { ...draft, acknowledgedState: acknowledged, tone }
}

/** Drop retained emotional signals for a message or conversation, by delegation. */
export function releaseEmotionalState({ messages, messageId }) {
  return forget({ messages, messageId })
}
