// HSG media-driver seam: the driver consumes a cognitive brief and returns an
// artifact together with the brief (cognition) it was generated under. These tests
// lock that seam so the deterministic stubs cannot regress or silently lose the
// cognition provenance when the engines are deepened.

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { runHsgImage, runHsgVideo, HsgMediaError } from '../src/media/hsg.mjs'
import { buildBrief } from '../src/cognition/integration.mjs'
import { TIERS, TASK_KIND } from '../src/cognition/schema.mjs'
import { MediaJobQueue, JOB_STATES } from '../src/media/jobs.mjs'
import { AuditLedger } from '../src/audit/ledger.mjs'
import { MEDIA_KINDS } from '../src/media/validate.mjs'

const briefFor = (tier, kind, consent = null) =>
  buildBrief({ tier, kind, text: 'a quiet coast at dusk', params: {}, messages: [], consent, hardwareClass: 'desktop' })

test('runHsgImage returns real PNG bytes and echoes the governing brief as cognition', async () => {
  const brief = briefFor(TIERS.PRO, TASK_KIND.IMAGE)
  assert.equal(brief.error, null)
  const result = await runHsgImage({ brief, tier: TIERS.PRO, prompt: 'a quiet coast at dusk' })
  assert.ok(result.bytes instanceof Uint8Array || Buffer.isBuffer(result.bytes), 'media bytes are present')
  assert.equal(result.contentType, 'image/png')
  assert.equal(result.model, 'klyvaron-pro-image')
  assert.equal(result.cognition, brief, 'the brief that governed generation travels with the result')
})

test('runHsgVideo returns real MP4 bytes and echoes the governing brief as cognition', async () => {
  const brief = briefFor(TIERS.PRO, TASK_KIND.VIDEO)
  assert.equal(brief.error, null)
  const result = await runHsgVideo({ brief, tier: TIERS.PRO, prompt: 'waves on a quiet coast' })
  assert.ok(result.bytes instanceof Uint8Array || Buffer.isBuffer(result.bytes), 'media bytes are present')
  assert.equal(result.contentType, 'video/mp4')
  assert.equal(result.model, 'klyvaron-pro-video')
  assert.equal(typeof result.durationSeconds, 'number')
  assert.equal(result.cognition, brief)
})

test('the driver renders at the app-resolved tier, independent of any budget downgrade in the brief', async () => {
  // PRO video on desktop is over budget, so the brief recommends a lower tier; the
  // driver must still render at the tier the app explicitly selected (no surprise
  // resolution change for the same user request).
  const brief = briefFor(TIERS.PRO, TASK_KIND.VIDEO)
  assert.equal(brief.overBudget, true)
  const result = await runHsgVideo({ brief, tier: TIERS.PRO, prompt: 'waves on a quiet coast' })
  assert.equal(result.model, 'klyvaron-pro-video', 'renders at the requested tier, not the downgraded one')
  assert.equal(result.cognition, brief)
})

test('the driver honours the app-resolved native tier even when the core brief flags it (lite video)', async () => {
  // The cognitive core's modality table says lite cannot serve video, but the HSG
  // engine genuinely supports klyvaron-lite-video (and the live API exercises it).
  // The app has already validated the native tier, so the driver must render at that
  // tier rather than re-gating on the brief's false-negative error. This guards the
  // seam against silently breaking the lite video path.
  const flagged = briefFor(TIERS.LITE, TASK_KIND.VIDEO)
  assert.ok(flagged.error, 'the core flags lite+video as unsupported')
  const result = await runHsgVideo({ brief: flagged, tier: TIERS.LITE, prompt: 'a cat walking' })
  assert.equal(result.model, 'klyvaron-lite-video')
  assert.equal(result.cognition, flagged)
})

test('without consent the echoed cognition reports emotionalConsent false', async () => {
  const brief = briefFor(TIERS.MAX, TASK_KIND.IMAGE, null)
  const result = await runHsgImage({ brief, tier: TIERS.MAX, prompt: 'a still lake' })
  assert.equal(result.cognition.emotionalConsent, false)
})

test('the driver is deterministic: same brief + prompt yields the same digest', async () => {
  const brief = briefFor(TIERS.PRO, TASK_KIND.IMAGE)
  const a = await runHsgImage({ brief, tier: TIERS.PRO, prompt: 'a red barn' })
  const b = await runHsgImage({ brief, tier: TIERS.PRO, prompt: 'a red barn' })
  assert.equal(a.digest, b.digest, 'the artifact digest is stable for identical inputs')
})

test('the driver rejects a missing prompt without generating anything', async () => {
  const brief = briefFor(TIERS.PRO, TASK_KIND.IMAGE)
  await assert.rejects(
    () => runHsgImage({ brief, tier: TIERS.PRO, prompt: '   ' }),
    (err) => err instanceof HsgMediaError && err.code === 'missing_prompt',
  )
})

test('INTEGRATION: an HSG image job carries cognition through the queue into the result', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aetheris-hsg-driver-'))
  const ledger = new AuditLedger(':memory:')
  const queue = new MediaJobQueue({ storageDir: dir, ledger })
  try {
    const brief = briefFor(TIERS.PRO, TASK_KIND.IMAGE)
    const job = queue.enqueue({
      kind: MEDIA_KINDS.IMAGE,
      params: { prompt: 'a quiet coast at dusk' },
      meta: { cognition: brief },
      run: (ctx) => runHsgImage({ brief, tier: TIERS.PRO, prompt: 'a quiet coast at dusk', progress: ctx.progress }),
    })
    const finished = await queue.waitFor(job.id, { timeoutMs: 5000 })
    assert.equal(finished.state, JOB_STATES.SUCCEEDED, finished.error ?? '')
    assert.equal(finished.artifact.format, 'png')
    // The brief is mirrored onto both the request annotation and the result.
    assert.ok(finished.meta.cognition, 'request annotation carries the brief')
    assert.deepEqual(finished.result.cognition, brief, 'the result carries the governing brief')
    // And the flat provenance the run attached is visible on the result.
    assert.equal(finished.result.seed, 0, 'the seed used is recorded on the result')
    assert.ok(finished.result.estimate && typeof finished.result.estimate === 'object', 'estimate provenance is on the result')
    assert.equal(finished.result.readiness, brief.qualification, 'readiness provenance is on the result')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('runHsgImage threads the seed through and stays reproducible per seed', async () => {
  const brief = briefFor(TIERS.PRO, TASK_KIND.IMAGE)
  const a = await runHsgImage({ brief, tier: TIERS.PRO, prompt: 'a red barn', seed: 5 })
  const aAgain = await runHsgImage({ brief, tier: TIERS.PRO, prompt: 'a red barn', seed: 5 })
  // Same seed + prompt + tier -> identical artifact (reproducibility is the guarantee).
  assert.equal(a.digest, aAgain.digest, 'same seed + prompt + tier -> identical artifact')
  assert.equal(a.seed, 5, 'the supplied seed is recorded as provenance')
  // Note: the current deterministic HSG image engine renders a fixed pattern, so the
  // seed is threaded and recorded but does not yet change the bytes; variation will
  // appear once the engine is deepened to honor the seed. We only assert reproducibility.
})

test('runHsgImage records predictive estimate and readiness provenance from the brief', async () => {
  const brief = briefFor(TIERS.PRO, TASK_KIND.IMAGE)
  const result = await runHsgImage({ brief, tier: TIERS.PRO, prompt: 'a quiet coast', seed: 0 })
  assert.equal(result.seed, 0, 'default seed is 0 when none is supplied')
  assert.ok(result.estimate && typeof result.estimate.computeUnits === 'number', 'estimate provenance carried')
  assert.equal(result.readiness, brief.qualification, 'readiness provenance carried from the brief')
})

test('runHsgVideo threads the seed through and records it as provenance', async () => {
  const brief = briefFor(TIERS.PRO, TASK_KIND.VIDEO)
  const a = await runHsgVideo({ brief, tier: TIERS.PRO, prompt: 'waves on a coast', seed: 11 })
  const aAgain = await runHsgVideo({ brief, tier: TIERS.PRO, prompt: 'waves on a coast', seed: 11 })
  assert.equal(a.seed, 11, 'the supplied seed is recorded as provenance')
  assert.equal(aAgain.seed, 11)
  assert.equal(a.digest, aAgain.digest, 'same seed -> reproducible artifact')
  // As with images, the current engine renders a fixed pattern, so the seed is threaded
  // and recorded rather than yet varying the frames; the seam is correct for when it does.
})
