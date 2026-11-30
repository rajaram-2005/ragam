// Hybrid Scene Generation — shared HSG core (Directive §3.2, Phase 1).
//
// The deterministic, seedable engine foundation shared by the Klyvaron Image
// and Video engines. It provides:
//   - a reproducible, seeded PRNG (stable across runs/engines)
//   - a scene builder that constructs a validated scene document from a
//     structured programmatic spec (the programmatic interface)
//   - a reference registry of the six model identities
//
// No neural weights, no diffusion, no external provider. Everything here is
// deterministic, bounded, and auditable. The seed makes a scene reproducible:
// the same spec + seed always yields the same scene document.

import { validateScene, SceneSchemaError } from './schema.mjs'

/**
 * The six Klyvaron HSG model identities (Directive §7). These are
 * *algorithmic engine identities* — they identify a deterministic procedural
 * generation engine, not a trained neural-network checkpoint. No weight files,
 * parameter counts or training histories are associated with them.
 */
export const HSG_MODEL_IDENTITIES = Object.freeze([
  'klyvaron-lite-image',
  'klyvaron-pro-image',
  'klyvaron-max-image',
  'klyvaron-lite-video',
  'klyvaron-pro-video',
  'klyvaron-max-video',
])

export function isHsgModelIdentity(id) {
  return HSG_MODEL_IDENTITIES.includes(id)
}

/**
 * SplitMix64 — a fast, seedable, deterministic PRNG. The same seed produces
 * the exact same stream on every run and every engine, which is the basis for
 * reproducible scene generation. Outputs are 53-bit doubles in [0, 1).
 */
export function createRng(seed = 0) {
  let state = (seed >>> 0) >>> 0
  if (state === 0) state = 0x9e3779b9 >>> 0
  return function next() {
    state = (state + 0x9e3779b9) >>> 0
    let z = state
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad) >>> 0
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97) >>> 0
    z = (z ^ (z >>> 15)) >>> 0
    return (z >>> 0) / 4294967296
  }
}

/**
 * Build a reproducible, seeded RNG bound to a scene seed. The seed is folded
 * with a string tag so different scene sections don't collide.
 */
export function createSceneRng(seed, tag = '') {
  let h = (seed >>> 0) ^ 0x9e3779b9
  for (let i = 0; i < tag.length; i++) {
    h = Math.imul(h ^ tag.charCodeAt(i), 0x85ebca6b) >>> 0
  }
  return createRng(h)
}

/** Generate a deterministic unit-gaussian from a seeded RNG. */
function gaussian(rng) {
  // Box–Muller transform.
  let u = 0
  let v = 0
  while (u === 0) u = rng()
  while (v === 0) v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/**
 * Scene builder — constructs a validated scene document from a structured
 * programmatic spec. This is the programmatic authoring interface: a caller
 * describes a scene in code (objects, lighting, camera, timeline, render) and
 * the builder normalises it deterministically and validates it fail-closed.
 *
 * @param {object} spec a structured scene spec
 * @returns {object} the validated, frozen scene document
 */
export function buildScene(spec = {}) {
  if (!spec || typeof spec !== 'object') {
    throw new SceneSchemaError('a scene spec is required', { field: 'spec' })
  }
  const seed = spec.seed ?? 0
  const rng = createSceneRng(seed, spec.world?.name ?? 'scene')

  // Apply a tiny, seeded jitter to object positions so the scene is not
  // visually quantized, but stays fully reproducible.
  const objects = Array.isArray(spec.objects) ? spec.objects.map((object, index) => {
    const transform = object.transform ?? {}
    const jitter = (scale) => +(gaussian(rng) * scale).toFixed(4)
    const jx = spec.jitter ? jitter(spec.jitter) : 0
    const jy = spec.jitter ? jitter(spec.jitter) : 0
    const jz = spec.jitter ? jitter(spec.jitter) : 0
    const base = Array.isArray(transform.position) ? transform.position : [transform.x ?? 0, transform.y ?? 0, transform.z ?? 0]
    return {
      ...object,
      transform: {
        position: [
          Math.round((base[0] + jx) * 10000) / 10000,
          Math.round((base[1] + jy) * 10000) / 10000,
          Math.round((base[2] + jz) * 10000) / 10000,
        ],
      },
    }
  }) : spec.objects

  const scene = {
    version: spec.version,
    world: spec.world,
    objects,
    lighting: spec.lighting,
    camera: spec.camera,
    timeline: spec.timeline,
    render: spec.render,
  }
  return validateScene(scene)
}

/**
 * Generate a deterministic, seeded scene from a high-level "kind" (e.g. a
 * landscape/terrain world or a product-on-stage world). This is a small,
 * curated, model-independent generator — not a neural generator. It produces a
 * structurally valid, reproducible scene document as the starting point for
 * the geometry, materials and rendering phases.
 *
 * @param {object} options
 * @param {string} options.kind scene kind ('landscape' | 'interior' | 'product' | 'abstract')
 * @param {number} options.seed reproducibility seed
 * @param {number} [options.objectCount] number of procedural objects
 */
export function generateScene(options = {}) {
  const { kind = 'landscape', seed = 0, objectCount } = options
  if (!['landscape', 'interior', 'product', 'abstract'].includes(kind)) {
    throw new SceneSchemaError(`unknown scene kind '${kind}'`, { field: 'kind' })
  }
  const rng = createSceneRng(seed, kind)
  const count = Number.isInteger(objectCount) ? Math.max(0, Math.min(512, objectCount)) : 12
  const pick = (arr) => arr[Math.floor(rng() * arr.length)]
  const range = (min, max) => +(min + rng() * (max - min)).toFixed(3)

  const objects = []
  for (let i = 0; i < count; i++) {
    const kind2 = kind === 'landscape' ? pick(['terrain', 'vegetation', 'structure']) : pick(['primitive', 'structure', 'vegetation'])
    const pos = [range(-30, 30), kind === 'landscape' ? range(0, 12) : range(-8, 8), range(-30, 30)]
    objects.push({
      id: `proc-${i}`,
      kind: kind2,
      name: `${kind}-${i}`,
      geometry: { type: pick(['sphere', 'box', 'cylinder', 'plane']), params: {} },
      material: { color: `hsl(${Math.floor(rng() * 360)}, 45%, 55%)` },
      transform: { x: pos[0], y: pos[1], z: pos[2] },
    })
  }

  return buildScene({
    seed,
    world: { name: `${kind} scene`, seed, environment: { type: kind } },
    objects,
    lighting: { ambient: 0.35, sun: { intensity: 1.0, direction: [0.4, -1, 0.3] } },
    camera: { transform: { x: 0, y: 6, z: 18 } },
    timeline: { durationMs: 0, tracks: [] },
    render: { width: 512, height: 512 },
  })
}
