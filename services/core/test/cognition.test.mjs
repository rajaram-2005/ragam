// Scaffold verification for the unified non-ML cognitive core.
//
// These tests assert the THREE INTELLIGENCES compose correctly and that the hard
// "no ML" invariant holds across the whole cognition module graph. They are intentionally
// light: the deep execution paths (HSG engines, adaptive loops) are stubbed and covered by
// their own suites.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { cognitiveCore, TIERS, TASK_KIND, tierProfile } from '../src/cognition/index.mjs'
import { estimateCompute, estimateTime, estimateMemory, evaluateBudget, predictQualification } from '../src/cognition/predictive.mjs'
import { readEmotionalState, DIAGNOSIS_TERMS } from '../src/cognition/emotional.mjs'
import { selectStrategy } from '../src/cognition/adaptive.mjs'
import { buildBrief, deriveHardwareClass, tierFromModelTags } from '../src/cognition/integration.mjs'
import { RUNTIME_READINESS_STATES, HARDWARE_CLASS } from '../src/klyvaron/tiers.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const COGNITION = join(HERE, '..', 'src', 'cognition')

// A denylist of module specifiers that would mean machine learning slipped in.
const ML_DENY = /(?:tensorflow|torch|onnx|brain\.js|ml-|@ml-|natural|scikit|keras|pytorch|llama\.cpp|ggml|transformers|@huggingface)/i

test('no ML dependency is imported anywhere in the cognitive core', () => {
  for (const file of readdirSync(COGNITION).filter((f) => f.endsWith('.mjs'))) {
    const src = readFileSync(join(COGNITION, file), 'utf8')
    for (const match of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      const spec = match[1]
      assert.ok(!ML_DENY.test(spec), `${file} imports a likely-ML module: ${spec}`)
      // Only node: builtins and relative imports are permitted in this subtree.
      assert.ok(spec.startsWith('.') || spec.startsWith('node:'), `${file} imports a non-relative, non-builtin module: ${spec}`)
    }
  }
})

test('the three tiers expose unified reasoning + media budgets', () => {
  for (const tier of Object.values(TIERS)) {
    const p = tierProfile(tier)
    assert.ok(p.reasoning && p.media && p.adaptive && p.emotional, `${tier} profile is incomplete`)
    assert.equal(p.emotional.consentRequired, true, 'emotional intelligence is consent-gated on every tier')
  }
})

test('predictive estimates are deterministic and tier-ordered for image tasks', () => {
  const lite = estimateCompute({ tier: TIERS.LITE, kind: TASK_KIND.IMAGE })
  const max = estimateCompute({ tier: TIERS.MAX, kind: TASK_KIND.IMAGE })
  assert.ok(max > lite, 'max should cost more compute than lite')
  assert.equal(estimateCompute({ tier: TIERS.LITE, kind: TASK_KIND.IMAGE }), lite, 'estimate must be deterministic')
})

test('budget evaluation always yields a qualification outcome and flags over-budget', () => {
  const result = evaluateBudget({ tier: TIERS.LITE, kind: TASK_KIND.VIDEO, hardwareClass: 'mobile', params: { frames: 1200 } })
  assert.equal(typeof result.seconds, 'number')
  assert.ok(result.qualification, 'qualification outcome is always present')
  assert.equal(result.overBudget, true, 'a 1200-frame mobile video on lite is over budget')
  assert.equal(result.recommended, TIERS.LITE, 'over-budget requests are not auto-upgraded')
})

test('emotional read returns no signal without consent (never a guess)', () => {
  const out = readEmotionalState({
    userId: 'u1',
    messages: [{ role: 'user', id: 'm1', content: 'i am stuck' }],
    consent: null,
  })
  assert.equal(out.consent, false)
  assert.deepEqual(out.signals, [])
})

test('the cognitive core composes the three intelligences for a media request', () => {
  const brief = cognitiveCore.plan({
    tier: TIERS.PRO,
    text: 'render a picture of a coast',
    hardwareClass: 'desktop',
    params: {},
    messages: [],
    consent: null,
  })
  assert.equal(brief.kind, TASK_KIND.IMAGE)
  assert.ok(['predict', 'adapt', 'feel'].every((k) => cognitiveCore[k]), 'all three intelligences are exposed')
})

test('planRequest honours an explicit kind override from the media path', () => {
  // A bare prompt with no image verbs still plans as an image when the caller knows the modality.
  const brief = cognitiveCore.plan({
    tier: TIERS.PRO, text: 'a coast', hardwareClass: 'desktop', kind: TASK_KIND.IMAGE, params: {}, messages: [], consent: null,
  })
  assert.equal(brief.kind, TASK_KIND.IMAGE)
  assert.equal(brief.strategy, 'hsg_image_default')
})

test('deriveHardwareClass maps a RAM/GPU snapshot to a throughput class', () => {
  assert.equal(deriveHardwareClass({ totalRamBytes: 2 * 1024 ** 3 }), 'mobile')
  assert.equal(deriveHardwareClass({ totalRamBytes: 8 * 1024 ** 3 }), 'laptop')
  assert.equal(deriveHardwareClass({ totalRamBytes: 24 * 1024 ** 3 }), 'desktop')
  assert.equal(deriveHardwareClass({ totalRamBytes: 64 * 1024 ** 3, gpus: [{ id: '0', name: 'cuda' }] }), 'workstation')
})

test('tierFromModelTags reads the routed model tier, falling back to pro', () => {
  assert.equal(tierFromModelTags(['first_party', 'tier:max']), 'max')
  assert.equal(tierFromModelTags(['tier:lite']), 'lite')
  assert.equal(tierFromModelTags(['base_completion']), TIERS.PRO, 'no readable tier falls back to pro')
})

test('buildBrief gates and annotates a real image request without consent', () => {
  const brief = buildBrief({
    tier: TIERS.PRO, kind: TASK_KIND.IMAGE, text: 'a house on a coast', params: {},
    messages: [{ role: 'user', content: 'a house on a coast' }], consent: null,
    hardwareClass: 'desktop',
  })
  assert.equal(brief.error, null, 'a supported request must not be refused')
  assert.equal(brief.kind, TASK_KIND.IMAGE)
  assert.equal(brief.strategy, 'hsg_image_default')
  assert.equal(brief.emotionalConsent, false, 'no emotional guess without consent')
  assert.ok('overBudget' in brief && 'estimate' in brief, 'predictive budget is reported')
})

test('buildBrief returns a safe error shape when the core refuses (never throws on the live path)', () => {
  // Lite cannot serve video; the core refuses, and buildBrief carries the reason instead of crashing.
  const brief = buildBrief({ tier: TIERS.LITE, kind: TASK_KIND.VIDEO, text: 'a clip', params: {}, messages: [], consent: null, hardwareClass: 'desktop' })
  assert.ok(brief.error, 'the refusal reason is captured')
  assert.equal(brief.emotionalConsent, false)
  assert.equal(brief.strategy, null)
})

// ============================================================================
// Contract / property harness: locks the honesty invariants the live wiring depends
// on, so the deterministic stubs cannot regress (or be "deepened") into overclaims.
// ============================================================================

test('CONTRACT: emotional intelligence abstains without explicit user consent — never a guess', () => {
  // No consent record at all.
  const none = readEmotionalState({ userId: 'u1', messages: [{ id: 'm1', role: 'user', text: 'i am so frustrated and stuck' }], consent: null })
  assert.equal(none.consent, false)
  assert.deepEqual(none.signals, [])
  // Wrong approver: an agent cannot approve reading the user.
  const wrongApprover = readEmotionalState({ userId: 'u1', messages: [{ id: 'm1', role: 'user', text: 'i am stuck' }], consent: { approvedBy: 'agent', purpose: 'personal_context', createdAt: Date.now() } })
  assert.equal(wrongApprover.consent, false)
  // Wrong purpose: only 'personal_context' is permitted.
  const wrongPurpose = readEmotionalState({ userId: 'u1', messages: [{ id: 'm1', role: 'user', text: 'i am stuck' }], consent: { approvedBy: 'user', purpose: 'marketing', createdAt: Date.now() } })
  assert.equal(wrongPurpose.consent, false)
})

test('CONTRACT: emotional read only cites the user\'s own words and never diagnoses', () => {
  const consent = { approvedBy: 'user', purpose: 'personal_context', createdAt: Date.now() }
  const out = readEmotionalState({
    userId: 'u1',
    messages: [
      { id: 'm1', role: 'user', text: 'i am stuck and frustrated' },
      { id: 'm2', role: 'assistant', text: 'you sound frustrated' }, // assistant words are never evidence
      { id: 'm3', role: 'user', text: 'i am worried about the exam' },
    ],
    consent,
  })
  assert.equal(out.consent, true)
  // The assistant turn produced no signal.
  assert.ok(out.signals.every((s) => s.messageId !== 'm2'), 'assistant messages are never read as evidence about the user')
  // Every state is an ordinary word, never a clinical/diagnosis term.
  for (const s of out.signals) {
    assert.ok(!DIAGNOSIS_TERMS.includes(s.state), `must not emit a diagnosis term: ${s.state}`)
    assert.ok(typeof s.phrase === 'string' && s.phrase.length > 0, 'every signal must cite the phrase it came from')
  }
})

test('CONTRACT: predictive readiness is honest — never qualified without an artifact or on unsupported hardware', () => {
  // Mobile may only run Lite; Max on mobile is unsupported hardware.
  assert.equal(
    predictQualification({ tier: TIERS.MAX, hardwareClass: HARDWARE_CLASS.MOBILE }),
    RUNTIME_READINESS_STATES.UNSUPPORTED_HARDWARE,
  )
  // No artifact present, even on a supported desktop, is missing_artifact — not qualified.
  assert.equal(
    predictQualification({ tier: TIERS.PRO, hardwareClass: HARDWARE_CLASS.DESKTOP, artifactPresent: false }),
    RUNTIME_READINESS_STATES.MISSING_ARTIFACT,
  )
  // The honest, fully-backed case.
  assert.equal(
    predictQualification({ tier: TIERS.PRO, hardwareClass: HARDWARE_CLASS.DESKTOP, artifactPresent: true, digestVerified: true, qualification: { qualified: true } }),
    RUNTIME_READINESS_STATES.READY,
  )
})

test('CONTRACT: budget evaluation flags over-budget and never auto-upgrades the tier', () => {
  const heavy = evaluateBudget({ tier: TIERS.LITE, kind: TASK_KIND.VIDEO, hardwareClass: HARDWARE_CLASS.MOBILE, params: { frames: 1200 } })
  assert.equal(heavy.overBudget, true)
  assert.equal(heavy.recommended, TIERS.LITE, 'over-budget requests are reported, never auto-upgraded')
  const normal = evaluateBudget({ tier: TIERS.PRO, kind: TASK_KIND.IMAGE, hardwareClass: HARDWARE_CLASS.DESKTOP })
  assert.equal(normal.overBudget, false)
  assert.equal(normal.recommended, TIERS.PRO)
})

test('CONTRACT: adaptive strategy selection is deterministic and prefers a promoted skill', () => {
  assert.equal(selectStrategy({ shape: 'media.image' }), 'hsg_image_default')
  assert.equal(selectStrategy({ shape: 'media.video' }), 'hsg_video_default')
  assert.equal(selectStrategy({ shape: 'reasoning.plan' }), 'decompose_steps')
  assert.equal(selectStrategy({ shape: 'weird.unknown' }), 'default', 'unknown shapes fall back to default')
  // A promoted skill from the episode store wins over the frozen table.
  const promoted = selectStrategy({ shape: 'media.image', episodeStore: { lookup: (s) => (s === 'media.image' ? 'learned_strategy' : null) } })
  assert.equal(promoted, 'learned_strategy')
})

test('CONTRACT: every Lite/Pro/Max tier is consent-gated and spans reasoning + media', () => {
  for (const tier of Object.values(TIERS)) {
    const p = tierProfile(tier)
    assert.equal(p.emotional.consentRequired, true, `${tier} must require consent for emotional intelligence`)
    assert.ok(p.media.modalities.length >= 1, `${tier} must serve at least one media modality`)
    assert.ok(p.reasoning && p.reasoning.maxSteps > 0, `${tier} must carry a reasoning budget`)
  }
})

test('CONTRACT: the live brief never infers emotion without consent yet always reports strategy + estimate', () => {
  const brief = buildBrief({
    tier: TIERS.PRO, kind: TASK_KIND.IMAGE, text: 'a coast', params: {},
    messages: [{ id: 'm1', role: 'user', text: 'i am stuck' }], consent: null, hardwareClass: 'desktop',
  })
  assert.equal(brief.error, null)
  assert.equal(brief.emotionalConsent, false, 'no consent -> no emotional inference')
  assert.ok(brief.strategy, 'a deterministic strategy is always selected')
  assert.ok(brief.estimate && typeof brief.estimate.seconds === 'number', 'a predictive estimate is always present')
  assert.ok('overBudget' in brief, 'the budget gate is always evaluated')
})
