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
import { estimateCompute, estimateTime, estimateMemory, evaluateBudget } from '../src/cognition/predictive.mjs'
import { readEmotionalState } from '../src/cognition/emotional.mjs'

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
