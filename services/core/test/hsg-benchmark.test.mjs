import test from 'node:test'
import assert from 'node:assert/strict'
import { qualifyHsgEngine } from '../src/klyvaron/hsg/qualification.mjs'

test('all six native HSG engine identities produce measured, valid, deterministic artifacts', () => {
  const report = qualifyHsgEngine({ runPerformance: true, warmupRuns: 0, measuredRuns: 2, sampleFrames: 3 })
  assert.equal(report.status, 'qualified', JSON.stringify(report, null, 2))
  assert.equal(report.performance.image.length, 3)
  assert.equal(report.performance.video.length, 3)
  assert.deepEqual(report.performance.image.map((record) => record.modelId), [
    'klyvaron-lite-image', 'klyvaron-pro-image', 'klyvaron-max-image',
  ])
  assert.deepEqual(report.performance.video.map((record) => record.modelId), [
    'klyvaron-lite-video', 'klyvaron-pro-video', 'klyvaron-max-video',
  ])
  for (const record of report.performance.image) {
    assert.ok(record.width > 0 && record.height > 0)
    assert.ok(record.outputBytes > 100)
    assert.ok(record.p50Ms >= 0 && record.p95Ms >= record.p50Ms)
    assert.equal(record.pngSignatureValid, true)
    assert.equal(record.deterministic, true)
    assert.equal(record.withinBudget, true)
  }
  for (const record of report.performance.video) {
    assert.ok(record.width > 0 && record.height > 0)
    assert.ok(record.measuredFrameCount > 0 && record.nativeFrameBudget >= record.measuredFrameCount)
    assert.ok(record.outputBytes > 100)
    assert.ok(record.p50PerFrameMs >= 0 && record.p95PerFrameMs >= record.p50PerFrameMs)
    assert.equal(record.mp4SignatureValid, true)
    assert.equal(record.deterministic, true)
    assert.equal(record.withinBudget, true)
  }
  assert.equal(report.performanceTotal, 6)
  assert.equal(report.performancePassed, 6)
  assert.equal(report.environment.node.startsWith('v'), true)
})
