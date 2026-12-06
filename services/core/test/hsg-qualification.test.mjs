// Hybrid Scene Generation — performance, security, release qualification tests
// (Phase 10).

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  HSG_QUALIFICATION_VERSION,
  PERFORMANCE_BUDGETS,
  qualifyHsgEngine,
  qualifySecurity,
  qualifyImagePerformance,
  qualifyVideoPerformance,
  qualificationDigest,
} from '../src/klyvaron/hsg/qualification.mjs'

// --- Report shape and overall status -----------------------------------------

test('qualifyHsgEngine returns a report that qualifies for release', () => {
  const report = qualifyHsgEngine()
  assert.equal(report.version, HSG_QUALIFICATION_VERSION)
  assert.equal(report.status, 'qualified')
  assert.equal(report.securityTotal, report.security.length)
  assert.equal(report.securityPassed, report.securityTotal)
  assert.equal(report.performanceTotal, report.performance.image.length + report.performance.video.length)
  assert.equal(report.performancePassed, report.performanceTotal)
})

test('the report carries an honest scope statement and an explicit not-established list', () => {
  const report = qualifyHsgEngine()
  assert.ok(report.scope.length > 0)
  assert.match(report.scope, /deterministic/)
  assert.match(report.scope, /no pretrained/)
  assert.match(report.scope, /no external generation API/)
  // The not-established list must not claim more than is measured.
  assert.match(report.notEstablished, /not a general-purpose/)
  assert.match(report.notEstablished, /local measurements/)
  assert.match(report.notEstablished, /Optional third-party Image\/Video adapters are separate from HSG/)
  assert.match(report.notEstablished, /revision-bound remote-media consent/)
  assert.match(report.notEstablished, /not live-qualified/)
})

test('native HSG qualification makes the optional provider boundary explicit', () => {
  const report = qualifyHsgEngine({ runPerformance: false })
  assert.match(report.scope, /no external generation API/)
  assert.match(report.notEstablished, /Optional third-party Image\/Video adapters are separate from HSG/)
  assert.match(report.notEstablished, /revision-bound remote-media consent/)
})

test('the report includes a timestamp and a digest', () => {
  const report = qualifyHsgEngine()
  assert.ok(report.generatedAt)
  assert.ok(!Number.isNaN(Date.parse(report.generatedAt)))
  assert.match(qualificationDigest(report), /^[0-9a-f]{64}$/)
})

test('the qualification digest is deterministic for the same report', () => {
  const report = qualifyHsgEngine()
  const a = qualificationDigest(report)
  const b = qualificationDigest({ ...report })
  assert.equal(a, b)
})

test('runPerformance:false produces a report with no performance data, still qualified', () => {
  const report = qualifyHsgEngine({ runPerformance: false })
  assert.equal(report.performance, null)
  assert.equal(report.performanceTotal, 0)
  assert.equal(report.performancePassed, 0)
  assert.equal(report.status, 'qualified')
})

// --- Security battery -------------------------------------------------------

test('the security battery has the expected checks, all passing', () => {
  const security = qualifySecurity()
  assert.equal(security.length, 10)
  const names = security.map((c) => c.name)
  assert.deepEqual(names, [
    'no pretrained generative weights',
    'no external generation API or network call',
    'core declares zero npm dependencies',
    'determinism (same prompt+seed reproduces output)',
    'temporal consistency (one motion, sampled consistently)',
    'no hardcoded demo output (varies with prompt and seed)',
    'bounded resources (resolution, frames, buffer)',
    'fail-closed validation (malformed input refused)',
    'plugin security (no elevated or forbidden scopes)',
    'MCP security (correct risk tiers, no external/system)',
  ])
  for (const check of security) {
    assert.equal(check.status, 'pass', `${check.name} should pass: ${check.detail}`)
    assert.ok(check.detail.length > 0)
  }
})

test('the no-weights check scans the engine but not the harness comments', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name === 'no pretrained generative weights')
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /no HSG module references/)
})

test('the no-external-calls check confirms the engines are local', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name === 'no external generation API or network call')
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /no HSG module performs a network/)
})

test('the zero-dependency check confirms services/core declares none', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name === 'core declares zero npm dependencies')
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /no npm dependencies/)
})

test('the determinism check confirms image and video digests reproduce', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name.startsWith('determinism'))
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /reproduce exactly/)
})

test('the temporal-consistency check confirms frames differ over time and reproduce', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name.startsWith('temporal consistency'))
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /differ over time and reproduce frame-for-frame/)
})

test('the no-hardcoded-demo check confirms output varies with prompt and seed', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name.startsWith('no hardcoded demo'))
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /changes with both prompt and seed/)
})

test('the bounded-resources check confirms resolution, frames and buffer are bounded', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name.startsWith('bounded resources'))
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /buffer exact/)
})

test('the fail-closed check confirms malformed input is refused', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name.startsWith('fail-closed'))
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /refused/)
})

test('the plugin-scopes check confirms no elevated or forbidden scope', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name.startsWith('plugin security'))
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /no elevated or forbidden scope/)
})

test('the MCP-risk check confirms correct risk tiers, no external/system', () => {
  const security = qualifySecurity()
  const check = security.find((c) => c.name.startsWith('MCP security'))
  assert.equal(check.status, 'pass')
  assert.match(check.detail, /no external/)
})

// --- Performance ------------------------------------------------------------

test('PERFORMANCE_BUDGETS is defined for every image and video tier', () => {
  assert.deepEqual(Object.keys(PERFORMANCE_BUDGETS.imageRenderMs).sort(), ['lite', 'max', 'pro'])
  assert.deepEqual(Object.keys(PERFORMANCE_BUDGETS.videoFrameMs).sort(), ['lite', 'max', 'pro'])
})

test('qualifyImagePerformance measures all three tiers within budget', () => {
  const records = qualifyImagePerformance({ warmupRuns: 0, measuredRuns: 2 })
  assert.equal(records.length, 3)
  for (const r of records) {
    assert.ok(r.p50Ms > 0, `${r.tier} median render time should be positive`)
    assert.ok(r.p95Ms <= r.budgetMs, `${r.tier} p95 render ${r.p95Ms}ms should be within ${r.budgetMs}ms budget`)
    assert.ok(r.outputBytes > 100)
    assert.equal(r.pngSignatureValid, true)
    assert.equal(r.deterministic, true)
    assert.equal(r.withinBudget, true)
    assert.ok(r.width > 0 && r.height > 0)
  }
})

test('qualifyVideoPerformance measures all three tiers per-frame within budget', () => {
  const records = qualifyVideoPerformance({ warmupRuns: 0, measuredRuns: 2, sampleFrames: 3 })
  assert.equal(records.length, 3)
  for (const r of records) {
    assert.ok(r.p50TotalMs > 0)
    assert.ok(r.p50PerFrameMs > 0)
    assert.ok(r.p95PerFrameMs <= r.budgetMsPerFrame, `${r.tier} p95 frame ${r.p95PerFrameMs}ms should be within ${r.budgetMsPerFrame}ms budget`)
    assert.ok(r.outputBytes > 100)
    assert.equal(r.mp4SignatureValid, true)
    assert.equal(r.deterministic, true)
    assert.equal(r.withinBudget, true)
  }
})
