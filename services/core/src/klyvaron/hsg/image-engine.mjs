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

import zlib from 'node:zlib'

import { compilePrompt } from './semantic-compiler.mjs'
import { createSceneRng } from './core.mjs'
import { validateScene } from './schema.mjs'
import { renderScene } from './render.mjs'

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

  // PROMPT → SCENE SPECIFICATION
  const { spec, report } = compilePrompt(prompt, { seed, maxObjects: tierProfile.maxObjects })

  // Apply the tier's geometry detail and a seeded position jitter to the spec.
  // The jitter makes the seed genuinely affect the rendered layout: the same
  // prompt + seed reproduces the same image, and a different seed changes it.
  applyGeometryDetail(spec, tierProfile.geometryDetail)
  applySeededJitter(spec, seed)

  // SCENE SPECIFICATION → validated scene
  const scene = validateScene(spec)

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
  return JSON.stringify(scene)
}

/**
 * Encode an RGBA pixel buffer to a PNG file buffer. Uses Node's built-in
 * zlib — no external image library. Deterministic: the same pixels produce the
 * same PNG bytes.
 *
 * @param {Uint8ClampedArray|Uint8Array} pixels RGBA buffer
 * @param {number} width
 * @param {number} height
 * @returns {Buffer} a PNG file
 */
export function encodePng(pixels, width, height) {
  if (!pixels || pixels.length !== width * height * 4) {
    throw new Error('pixels must be an RGBA buffer of width*height*4 bytes')
  }
  // PNG signature.
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

  // IHDR chunk: width, height, 8-bit, colour type 6 (RGBA).
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // colour type RGBA
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  // IDAT: raw image data with a filter byte (0) per scanline, then zlib-compressed.
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0 // filter type none
    for (let x = 0; x < stride; x++) {
      raw[y * (stride + 1) + 1 + x] = pixels[y * stride + x]
    }
  }
  const compressed = zlib.deflateSync(raw)

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** Build a PNG chunk: length + type + data + CRC32. */
function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([length, typeBuf, data, crc])
}

/** CRC32 (PNG chunk checksum). */
function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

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
