// Hybrid Scene Generation — Klyvaron Image engine (Directive §4, Phase 4).
//
// The Klyvaron Image Lite/Pro/Max tiers. These are *algorithmic engine
// identities*: each tier is a deterministic resource/quality profile over the
// shared HSG renderer (Phase 3), not a trained neural checkpoint. There are no
// image weights, no parameter counts and no training history. The three tiers
// differ only in bounded resource settings: output resolution, geometry
// detail and shadow sampling. The same prompt + seed produces the same image
// at every tier, scaled to that tier's quality budget.
//
// Pipeline: PROMPT → semantic compiler → scene spec → world representation →
// procedural construction → rendering → quality evaluation → OUTPUT.

import { compilePrompt } from './semantic-compiler.mjs'
import { createHash } from 'node:crypto'
import { createSceneRng } from './core.mjs'
import { validateScene } from './schema.mjs'
import { renderScene } from './render.mjs'
import { encodePng } from './png.mjs'

/**
 * The three Klyvaron Image engine tiers. Each is a bounded resource profile:
 * resolution, geometry detail (segment/grid counts) and shadow sampling. No tier
 * claims a model size or trained weights — the difference is purely the
 * deterministic quality budget applied to the shared engine.
 */
export const IMAGE_TIERS = Object.freeze({
  lite: Object.freeze({
    tier: 'lite',
    modelId: 'klyvaron-lite-image',
    resolution: { width: 256, height: 256 },
    geometryDetail: { segments: 12, terrainGrid: 24 },
    shadows: false,
    maxObjects: 12,
    description: 'Fast, low-resolution render with simplified geometry and no shadows.',
  }),
  pro: Object.freeze({
    tier: 'pro',
    modelId: 'klyvaron-pro-image',
    resolution: { width: 512, height: 512 },
    geometryDetail: { segments: 24, terrainGrid: 48 },
    shadows: true,
    maxObjects: 24,
    description: 'Medium-resolution render with finer geometry and shadow testing.',
  }),
  max: Object.freeze({
    tier: 'max',
    modelId: 'klyvaron-max-image',
    resolution: { width: 1024, height: 1024 },
    geometryDetail: { segments: 48, terrainGrid: 96 },
    shadows: true,
    maxObjects: 48,
    description: 'High-resolution render with the finest geometry and shadows.',
  }),
})

export const IMAGE_TIER_IDS = Object.freeze(['lite', 'pro', 'max'])

/**
 * Look up a tier by id. Fail-closed: an unknown tier is refused.
 */
export function imageTier(id) {
  const tier = IMAGE_TIERS[id]
  if (!tier) throw new Error('unknown image tier: ' + id)
  return tier
}

/**
 * Generate a Klyvaron image from a prompt at a given tier.
 *
 * Compiles the prompt to a scene specification, builds and validates the
 * scene, applies the tier's geometry detail, renders it, and returns the image
 * (RGBA pixel buffer) plus metadata. Deterministic: the same prompt + seed at
 * the same tier yields the same image.
 *
 * @param {object} options
 * @param {string} options.prompt the image prompt
 * @param {string} [options.tier] 'lite' | 'pro' | 'max' (default 'pro')
 * @param {number} [options.seed] reproducibility seed
 * @returns {{ tier, modelId, width, height, pixels: Uint8ClampedArray, digest: string, sceneDigest: string }}
 */
export function generateImage(options = {}) {
  const { prompt, tier = 'pro', seed = 0 } = options
  if (typeof prompt !== 'string' || !prompt.trim()) {
    throw new Error('a non-empty prompt is required')
  }
  const tierProfile = imageTier(tier)

  // PROMPT → SCENE SPECIFICATION, optionally composed with the edited workspace.
  let scene
  let report
  if (options.scene !== undefined && options.scene !== null) {
    const workspace = validateScene(options.scene)
    if (workspace.objects.length >= tierProfile.maxObjects) {
      throw new Error(`The ${tier} image tier needs at least one free scene slot to combine your edited workspace with the text prompt.`)
    }
    const remaining = tierProfile.maxObjects - workspace.objects.length
    const compiled = compilePrompt(prompt, { seed, maxObjects: remaining })
    applyGeometryDetail(compiled.spec, tierProfile.geometryDetail)
    applySeededJitter(compiled.spec, seed)
    const occupiedIds = new Set(workspace.objects.map((object) => object.id))
    const promptObjects = compiled.spec.objects.map((object, index) => {
      let id = `prompt-${object.id}`
      while (occupiedIds.has(id)) id = `prompt-${index}-${id}`
      occupiedIds.add(id)
      const transform = object.transform ?? {}
      const position = Array.isArray(transform.position) ? transform.position : [0, 0, 0]
      return {
        ...object,
        id,
        transform: {
          ...transform,
          // Keep prompt-generated objects beside the user's edited objects so
          // the workspace scene is retained without hiding the prompt result.
          position: [position[0] + 2.5 + (index % 3) * 1.5, position[1], position[2]],
        },
      }
    })
    scene = validateScene({
      ...compiled.spec,
      ...workspace,
      objects: [...workspace.objects, ...promptObjects],
      camera: workspace.camera ?? compiled.spec.camera,
    })
    report = {
      source: 'prompt_plus_workspace_scene',
      workspaceObjectCount: workspace.objects.length,
      promptObjectCount: promptObjects.length,
      objectCount: scene.objects.length,
      promptCompilation: compiled.report,
    }
  } else {
    const compiled = compilePrompt(prompt, { seed, maxObjects: tierProfile.maxObjects })
    applyGeometryDetail(compiled.spec, tierProfile.geometryDetail)
    applySeededJitter(compiled.spec, seed)
    scene = validateScene(compiled.spec)
    report = compiled.report
  }

  // WORLD REPRESENTATION → PROCEDURAL CONSTRUCTION → RENDERING → OUTPUT
  const rendered = renderScene(scene, {
    width: tierProfile.resolution.width,
    height: tierProfile.resolution.height,
    shadows: tierProfile.shadows,
  })

  return {
    tier: tierProfile.tier,
    modelId: tierProfile.modelId,
    width: rendered.width,
    height: rendered.height,
    pixels: rendered.pixels,
    digest: rendered.digest,
    sceneDigest: sceneDigest(scene),
    compilation: report,
  }
}

/** Apply a tier's geometry detail (segment/grid counts) to a scene spec. */
function applyGeometryDetail(spec, detail) {
  for (const object of spec.objects) {
    const params = object.geometry?.params ?? {}
    const type = object.geometry?.type
    if (type === 'sphere' || type === 'cylinder') {
      params.segments = detail.segments
    } else if (type === 'terrain') {
      params.grid = detail.terrainGrid
    }
    object.geometry = { ...object.geometry, params: { ...params } }
  }
}

/**
 * Apply a seeded position jitter to a scene spec's objects. The jitter is drawn
 * from a seeded RNG bound to the scene seed, so it is fully reproducible and
 * makes the seed a real input to the rendered output (not just a metadata field).
 */
function applySeededJitter(spec, seed) {
  const rng = createSceneRng(seed, spec.world?.name ?? 'image')
  const jitter = 2.5
  for (const object of spec.objects) {
    const transform = object.transform ?? { position: [0, 0, 0] }
    const base = Array.isArray(transform.position) ? transform.position : [transform.x ?? 0, transform.y ?? 0, transform.z ?? 0]
    const jx = (rng() - 0.5) * 2 * jitter
    const jy = (rng() - 0.5) * 2 * jitter
    const jz = (rng() - 0.5) * 2 * jitter
    object.transform = {
      ...transform,
      position: [
        Math.round((base[0] + jx) * 1000) / 1000,
        Math.round((base[1] + jy) * 1000) / 1000,
        Math.round((base[2] + jz) * 1000) / 1000,
      ],
    }
  }
}

/** A digest over the validated scene for traceability. */
function sceneDigest(scene) {
  return createHash('sha256').update(JSON.stringify(scene)).digest('hex')
}

/**
 * Re-export the shared PNG encoder for convenience. The implementation lives
 * in `png.mjs` so the Image and Video engines share one dependency-free
 * encoder.
 */
export { encodePng }

/**
 * Generate a Klyvaron image and encode it to a PNG buffer in one step.
 *
 * @param {object} options same as generateImage
 * @returns {{ tier, modelId, width, height, png: Buffer, digest: string }}
 */
export function generateImagePng(options = {}) {
  const image = generateImage(options)
  return {
    tier: image.tier,
    modelId: image.modelId,
    width: image.width,
    height: image.height,
    png: encodePng(image.pixels, image.width, image.height),
    digest: image.digest,
  }
}
