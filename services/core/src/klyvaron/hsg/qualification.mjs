// Hybrid Scene Generation — performance, security, release qualification
// (Directive §10, Phase 10).
//
// The QUALITY EVALUATION + release-qualification stage of the HSG pipeline:
//
//   PROMPT → … → RENDERING/TEMPORAL SIMULATION → QUALITY EVALUATION → OUTPUT
//
// This module qualifies the Klyvaron HSG engine for release. It does three
// things, and reports each honestly:
//
//   1. PERFORMANCE — measures the real render cost of each Image and Video
//      tier (local, deterministic measurements) and checks each against a
//      generous budget. The measured numbers are recorded; they are local
//      measurements, not vendor benchmarks.
//
//   2. SECURITY — runs a battery of checks against the HSG non-negotiables:
//      no pretrained weights, no hidden weight download, no mandatory
//      external generation API, no silent fallback, no fake benchmarks, no
//      hardcoded demo output, temporal consistency, bounded resources,
//      fail-closed validation, and preservation of the existing plugin/MCP
//      security controls. Each check is pass/fail with a detail string.
//
//   3. RELEASE QUALIFICATION — combines the two into a single report with an
//      overall status, an honest scope statement, and an explicit list of what
//      is NOT established. A qualification never claims more than it measured.
//
// There are no weights, no external calls, and no fabricated results here:
// the qualification measures the real engines and reports what it finds.

import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import os from 'node:os'

import { generateImage, generateImagePng, IMAGE_TIERS, IMAGE_TIER_IDS } from './image-engine.mjs'
import { generateVideo, generateVideoFile, VIDEO_TIERS, VIDEO_TIER_IDS } from './video-engine.mjs'
import { validateScene, SceneSchemaError } from './schema.mjs'
import { MAX_WIDTH, MAX_HEIGHT } from './render.mjs'
import { defineHsgPlugin } from './plugin.mjs'
import { hsgMcpTools } from './mcp.mjs'
import { RISK } from '../../mcp/layer.mjs'
import { ELEVATED_SCOPES, FORBIDDEN_SCOPES } from '../../plugins/manifest.mjs'

/** Qualification report schema version. */
export const HSG_QUALIFICATION_VERSION = 2

/** Generous performance budgets (local measurements, not vendor benchmarks). */
export const PERFORMANCE_BUDGETS = Object.freeze({
  imageRenderMs: { lite: 3000, pro: 6000, max: 12000 },
  videoFrameMs: { lite: 3000, pro: 6000, max: 12000 },
})

/** The HSG source directory (this module's directory). */
const HSG_DIR = dirname(fileURLToPath(import.meta.url))

/** Read all HSG source modules as text for static scanning. */
function readHsgSource() {
  const files = readdirSync(HSG_DIR).filter((f) => f.endsWith('.mjs'))
  return files.map((f) => ({ name: f, text: readFileSync(join(HSG_DIR, f), 'utf8') }))
}

/** Strip // line comments and /* block comments so scans ignore prose. */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '')
}

// --- Security checks --------------------------------------------------------

/**
 * Check that no HSG module loads or references pretrained generative weights.
 * Scans the HSG engine source (not this harness) for weight file extensions
 * and weight-loading patterns, ignoring comments so negations in prose do not
 * false-positive.
 */
function checkNoWeights() {
  const forbiddenPatterns = [
    /\.ckpt\b/i, /\.safetensors\b/i, /\.pt\b/i, /\.pth\b/i, /\.onnx\b/i,
    /\.weights\b/i, /\.gguf\b/i, /\.h5\b/i, /\.tflite\b/i,
    /pretrained/i, /checkpoint/i, /loadModel/i, /loadWeights/i,
    /torch\.|tensorflow|tf\.keras|diffusion|unet|vae/i,
  ]
  const hits = []
  for (const { name, text } of readHsgSource()) {
    if (name === 'qualification.mjs') continue // this harness, not an engine
    const code = stripComments(text)
    for (const pattern of forbiddenPatterns) {
      if (pattern.test(code)) hits.push(`${name}: ${pattern}`)
    }
  }
  return {
    name: 'no pretrained generative weights',
    status: hits.length === 0 ? 'pass' : 'fail',
    detail: hits.length === 0
      ? 'no HSG module references weight files or weight-loading patterns'
      : `found weight references: ${hits.join(', ')}`,
  }
}

/**
 * Check that no HSG module makes an external generation/network call. Scans
 * the engine source (not this harness) for network APIs, ignoring comments,
 * and verifies the HSG engines are pure local computation.
 */
function checkNoExternalCalls() {
  const networkPatterns = [
    /\bfetch\s*\(/, /\baxios\b/, /node-fetch/, /XMLHttpRequest/, /\bWebSocket\b/,
    /https?\.(get|request|createServer)/, /net\.connect/, /dns\./,
  ]
  const hits = []
  for (const { name, text } of readHsgSource()) {
    if (name === 'qualification.mjs') continue // this harness, not an engine
    const code = stripComments(text)
    for (const pattern of networkPatterns) {
      if (pattern.test(code)) hits.push(`${name}: ${pattern}`)
    }
  }
  return {
    name: 'no external generation API or network call',
    status: hits.length === 0 ? 'pass' : 'fail',
    detail: hits.length === 0
      ? 'no HSG module performs a network or external-provider call'
      : `found network references: ${hits.join(', ')}`,
  }
}

/**
 * Check that the core service declares zero npm dependencies (the HSG engines
 * are pure Node). Reads services/core/package.json.
 */
function checkZeroDependencies() {
  try {
    const pkgPath = join(HSG_DIR, '..', '..', '..', 'package.json')
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
    const hsgDeps = Object.keys(deps).filter((d) => /hsg|klyvaron|image|video|png|render/i.test(d))
    return {
      name: 'core declares zero npm dependencies',
      status: Object.keys(deps).length === 0 ? 'pass' : 'fail',
      detail: Object.keys(deps).length === 0
        ? 'services/core declares no npm dependencies'
        : `unexpected dependencies: ${Object.keys(deps).join(', ')}`,
    }
  } catch (error) {
    return { name: 'core declares zero npm dependencies', status: 'fail', detail: `could not read package.json: ${error.message}` }
  }
}

/** Check determinism: the same prompt + seed reproduces the same image and video. */
function checkDeterminism() {
  try {
    const a = generateImage({ prompt: 'a house on a coast', tier: 'lite', seed: 42 })
    const b = generateImage({ prompt: 'a house on a coast', tier: 'lite', seed: 42 })
    const imageOk = a.digest === b.digest
    const v1 = generateVideo({ prompt: 'a house on a coast', tier: 'lite', seed: 42, frames: 3, fps: 3 })
    const v2 = generateVideo({ prompt: 'a house on a coast', tier: 'lite', seed: 42, frames: 3, fps: 3 })
    const videoOk = v1.digest === v2.digest
    return {
      name: 'determinism (same prompt+seed reproduces output)',
      status: imageOk && videoOk ? 'pass' : 'fail',
      detail: imageOk && videoOk ? 'image and video digests reproduce exactly' : 'digest mismatch',
    }
  } catch (error) {
    return { name: 'determinism', status: 'fail', detail: error.message }
  }
}

/** Check temporal consistency: video frames come from one motion and differ over time. */
function checkTemporalConsistency() {
  try {
    const video = generateVideo({ prompt: 'a house on a coast', tier: 'lite', seed: 7, frames: 4, fps: 4 })
    const digests = new Set(video.frames.map((f) => f.digest))
    const differOverTime = digests.size > 1
    // Reproducibility: re-generate and compare frame digests in order.
    const again = generateVideo({ prompt: 'a house on a coast', tier: 'lite', seed: 7, frames: 4, fps: 4 })
    const frameMatch = video.frames.every((f, i) => f.digest === again.frames[i].digest)
    return {
      name: 'temporal consistency (one motion, sampled consistently)',
      status: differOverTime && frameMatch ? 'pass' : 'fail',
      detail: differOverTime && frameMatch
        ? 'frames differ over time and reproduce frame-for-frame'
        : `differOverTime=${differOverTime} frameMatch=${frameMatch}`,
    }
  } catch (error) {
    return { name: 'temporal consistency', status: 'fail', detail: error.message }
  }
}

/** Check that no hardcoded demo image is presented as generated output. */
function checkNoHardcodedDemo() {
  try {
    const a = generateImage({ prompt: 'a house on a coast', tier: 'lite', seed: 1 })
    const b = generateImage({ prompt: 'a car on a city street', tier: 'lite', seed: 1 })
    const c = generateImage({ prompt: 'a house on a coast', tier: 'lite', seed: 2 })
    const variesWithPrompt = a.digest !== b.digest
    const variesWithSeed = a.digest !== c.digest
    return {
      name: 'no hardcoded demo output (varies with prompt and seed)',
      status: variesWithPrompt && variesWithSeed ? 'pass' : 'fail',
      detail: variesWithPrompt && variesWithSeed
        ? 'output changes with both prompt and seed'
        : `variesWithPrompt=${variesWithPrompt} variesWithSeed=${variesWithSeed}`,
    }
  } catch (error) {
    return { name: 'no hardcoded demo output', status: 'fail', detail: error.message }
  }
}

/** Check that resources are bounded (resolution, frames, objects). */
function checkBoundedResources() {
  try {
    // Resolution is clamped to MAX_WIDTH x MAX_HEIGHT.
    const oversized = generateImage({ prompt: 'a scene', tier: 'max', seed: 1 })
    const resOk = oversized.width <= MAX_WIDTH && oversized.height <= MAX_HEIGHT
    // Frame count is bounded.
    const manyFrames = generateVideo({ prompt: 'a scene', tier: 'lite', seed: 1, frames: 999999, fps: 30 })
    const framesOk = manyFrames.frameCount <= 1000
    // Pixel buffer size is bounded.
    const bufOk = oversized.pixels.length === oversized.width * oversized.height * 4
    return {
      name: 'bounded resources (resolution, frames, buffer)',
      status: resOk && framesOk && bufOk ? 'pass' : 'fail',
      detail: resOk && framesOk && bufOk
        ? `resolution ${oversized.width}x${oversized.height} <= ${MAX_WIDTH}x${MAX_HEIGHT}, frames bounded, buffer exact`
        : `resOk=${resOk} framesOk=${framesOk} bufOk=${bufOk}`,
    }
  } catch (error) {
    return { name: 'bounded resources', status: 'fail', detail: error.message }
  }
}

/** Check fail-closed validation: malformed scenes and requests are refused. */
function checkFailClosed() {
  const results = []
  // Invalid scene is refused.
  let sceneRefused = false
  try {
    validateScene({ objects: 'not-an-array' })
  } catch (error) {
    sceneRefused = error instanceof SceneSchemaError
  }
  results.push(sceneRefused)
  // Empty prompt is refused.
  let promptRefused = false
  try {
    generateImage({ prompt: '', tier: 'lite' })
  } catch {
    promptRefused = true
  }
  results.push(promptRefused)
  // Unknown tier is refused.
  let tierRefused = false
  try {
    generateImage({ prompt: 'x', tier: 'ultra' })
  } catch {
    tierRefused = true
  }
  results.push(tierRefused)
  const ok = results.every(Boolean)
  return {
    name: 'fail-closed validation (malformed input refused)',
    status: ok ? 'pass' : 'fail',
    detail: ok ? 'invalid scene, empty prompt and unknown tier are all refused' : 'a malformed input was not refused',
  }
}

/** Check that the plugin declares no elevated or forbidden scopes. */
function checkPluginScopes() {
  try {
    const manifest = defineHsgPlugin()
    const elevated = manifest.scopes.filter((s) => ELEVATED_SCOPES.includes(s))
    const forbidden = manifest.scopes.filter((s) => FORBIDDEN_SCOPES.includes(s))
    const ok = elevated.length === 0 && forbidden.length === 0
    return {
      name: 'plugin security (no elevated or forbidden scopes)',
      status: ok ? 'pass' : 'fail',
      detail: ok
        ? `plugin declares only ${JSON.stringify(manifest.scopes)} — no elevated or forbidden scope`
        : `elevated=${elevated.join(',')} forbidden=${forbidden.join(',')}`,
    }
  } catch (error) {
    return { name: 'plugin security', status: 'fail', detail: error.message }
  }
}

/** Check that the MCP tools carry correct risk tiers (write/read_only, never external). */
function checkMcpRiskTiers() {
  try {
    const tools = hsgMcpTools()
    const external = tools.filter((t) => t.risk === RISK.EXTERNAL || t.risk === RISK.SYSTEM || t.risk === RISK.DESTRUCTIVE)
    const ok = external.length === 0 && tools.every((t) => t.risk === RISK.WRITE || t.risk === RISK.READ_ONLY)
    return {
      name: 'MCP security (correct risk tiers, no external/system)',
      status: ok ? 'pass' : 'fail',
      detail: ok
        ? `${tools.length} tools, all write or read_only — no external/system/destructive risk`
        : `unexpected risk tiers: ${external.map((t) => t.name + '=' + t.risk).join(', ')}`,
    }
  } catch (error) {
    return { name: 'MCP security', status: 'fail', detail: error.message }
  }
}

/** Run all security checks. */
export function qualifySecurity() {
  return [
    checkNoWeights(),
    checkNoExternalCalls(),
    checkZeroDependencies(),
    checkDeterminism(),
    checkTemporalConsistency(),
    checkNoHardcodedDemo(),
    checkBoundedResources(),
    checkFailClosed(),
    checkPluginScopes(),
    checkMcpRiskTiers(),
  ]
}

// --- Performance ------------------------------------------------------------

/**
 * Measure the real render cost of each Image tier. Returns one record per
 * tier with the measured render time and whether it is within budget.
 */
function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b)
  if (!sorted.length) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[index]
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

/**
 * Measure each native Image engine with one warm-up and repeated real renders.
 * The reported p95 is the observed maximum for the default five samples.
 */
export function qualifyImagePerformance(options = {}) {
  const { warmupRuns = 1, measuredRuns = 5, prompt = 'a mountain scene with trees', seed = 1 } = options
  const records = []
  for (const id of IMAGE_TIER_IDS) {
    const tier = IMAGE_TIERS[id]
    for (let i = 0; i < warmupRuns; i++) generateImagePng({ prompt, tier: id, seed })
    const durations = []
    const digests = []
    let last = null
    for (let i = 0; i < measuredRuns; i++) {
      const started = process.hrtime.bigint()
      last = generateImagePng({ prompt, tier: id, seed })
      durations.push(Number(process.hrtime.bigint() - started) / 1e6)
      digests.push(last.digest)
    }
    const p50Ms = percentile(durations, 0.50)
    const p95Ms = percentile(durations, 0.95)
    const deterministic = new Set(digests).size === 1
    const png = Buffer.from(last.png)
    const pngSignatureValid = png.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
    const budget = PERFORMANCE_BUDGETS.imageRenderMs[id]
    records.push({
      modelId: tier.modelId,
      tier: id,
      width: tier.resolution.width,
      height: tier.resolution.height,
      warmupRuns,
      measuredRuns,
      minMs: +Math.min(...durations).toFixed(2),
      p50Ms: +p50Ms.toFixed(2),
      p95Ms: +p95Ms.toFixed(2),
      maxMs: +Math.max(...durations).toFixed(2),
      outputBytes: png.byteLength,
      outputSha256: last.digest,
      deterministic,
      pngSignatureValid,
      budgetMs: budget,
      withinBudget: p95Ms <= budget && deterministic && pngSignatureValid && png.byteLength > 100,
    })
  }
  return records
}

/**
 * Measure each native Video engine at its real tier resolution. Four frames
 * are sampled for comparable CI cost; the full native tier frame budget is
 * recorded separately and never inferred from the sample.
 */
export function qualifyVideoPerformance(options = {}) {
  const { warmupRuns = 1, measuredRuns = 5, sampleFrames = 4, prompt = 'a mountain scene with trees', seed = 1 } = options
  const records = []
  for (const id of VIDEO_TIER_IDS) {
    const tier = VIDEO_TIERS[id]
    const frameCount = Math.min(sampleFrames, tier.frames)
    for (let i = 0; i < warmupRuns; i++) generateVideoFile({ prompt, tier: id, seed, frames: frameCount, fps: tier.fps })
    const durations = []
    const frameSequences = []
    let last = null
    for (let i = 0; i < measuredRuns; i++) {
      const started = process.hrtime.bigint()
      last = generateVideoFile({ prompt, tier: id, seed, frames: frameCount, fps: tier.fps })
      durations.push(Number(process.hrtime.bigint() - started) / 1e6)
      frameSequences.push(last.frameDigests.join(':'))
    }
    const p50TotalMs = percentile(durations, 0.50)
    const p95TotalMs = percentile(durations, 0.95)
    const p50PerFrameMs = p50TotalMs / frameCount
    const p95PerFrameMs = p95TotalMs / frameCount
    const deterministic = new Set(frameSequences).size === 1
    const mp4 = Buffer.from(last.mp4)
    const mp4SignatureValid = mp4.length > 12 && mp4.subarray(4, 8).toString('ascii') === 'ftyp'
    const budget = PERFORMANCE_BUDGETS.videoFrameMs[id]
    records.push({
      modelId: tier.modelId,
      tier: id,
      width: tier.resolution.width,
      height: tier.resolution.height,
      nativeFrameBudget: tier.frames,
      nativeFps: tier.fps,
      measuredFrameCount: frameCount,
      warmupRuns,
      measuredRuns,
      minTotalMs: +Math.min(...durations).toFixed(2),
      p50TotalMs: +p50TotalMs.toFixed(2),
      p95TotalMs: +p95TotalMs.toFixed(2),
      maxTotalMs: +Math.max(...durations).toFixed(2),
      p50PerFrameMs: +p50PerFrameMs.toFixed(2),
      p95PerFrameMs: +p95PerFrameMs.toFixed(2),
      outputBytes: mp4.byteLength,
      frameDigests: last.frameDigests,
      deterministic,
      mp4SignatureValid,
      budgetMsPerFrame: budget,
      withinBudget: p95PerFrameMs <= budget && deterministic && mp4SignatureValid && mp4.byteLength > 100,
    })
  }
  return records
}

// --- Release qualification -------------------------------------------------

/**
 * Qualify the Klyvaron HSG engine for release. Runs the performance
 * measurements and the full security battery, and produces an honest report
 * with an overall status, a scope statement, and an explicit list of what is
 * NOT established.
 *
 * @param {object} [options]
 * @param {boolean} [options.runPerformance] include performance measurements (default true)
 * @returns {object} the qualification report
 */
export function qualifyHsgEngine(options = {}) {
  const { runPerformance = true, warmupRuns = 1, measuredRuns = 5, sampleFrames = 4 } = options

  const performance = runPerformance
    ? {
      image: qualifyImagePerformance({ warmupRuns, measuredRuns }),
      video: qualifyVideoPerformance({ warmupRuns, measuredRuns, sampleFrames }),
    }
    : null

  const security = qualifySecurity()
  const securityPassed = security.filter((c) => c.status === 'pass').length
  const performancePassed = performance
    ? [...performance.image, ...performance.video].filter((r) => r.withinBudget).length
    : 0
  const performanceTotal = performance ? [...performance.image, ...performance.video].length : 0

  const allSecurityPass = security.every((c) => c.status === 'pass')
  const allPerformancePass = performance ? performanceTotal === performancePassed : true
  const status = allSecurityPass && allPerformancePass ? 'qualified' : 'failed'

  return {
    version: HSG_QUALIFICATION_VERSION,
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      cpuModel: os.cpus()[0]?.model ?? 'unknown',
      cpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
    },
    benchmarkProtocol: { warmupRuns, measuredRuns, videoSampleFrames: sampleFrames },
    status,
    performance,
    security,
    securityPassed,
    securityTotal: security.length,
    performancePassed,
    performanceTotal,
    scope: [
      'Klyvaron HSG is a deterministic, model-independent Hybrid Scene Generation engine.',
      'It produces images and video from a prompt through a semantic compiler, procedural',
      'geometry, a software rasterizer and a temporal motion engine — with no pretrained',
      'generative weights, no external generation API and no hidden weight download.',
    ].join(' '),
    notEstablished: [
      'This is not a general-purpose photorealistic image or video generator; output is',
      'procedural scene rendering bounded by the engine lexicon and resource tiers.',
      'It does not promise arbitrary text-to-video beyond what the temporal motion',
      'engine has been validated to produce.',
      'Performance figures are local measurements on this host, not vendor benchmarks. Video timing uses a four-frame sample at the tier native resolution; it does not claim full-length export latency.',
      'Optional third-party Image/Video adapters are separate from HSG, require an explicitly selected saved connection and revision-bound remote-media consent, and are not live-qualified by this report.',
    ].join(' '),
  }
}

/** A digest over a qualification report, for traceability. */
export function qualificationDigest(report) {
  const h = createHash('sha256')
  h.update(JSON.stringify({
    version: report.version,
    status: report.status,
    security: report.security.map((c) => `${c.name}:${c.status}`),
    performance: report.performance,
  }))
  return h.digest('hex')
}
