// Hybrid Scene Generation — Klyvaron HSG plugin (Directive §9, Phase 9).
//
// The plugin integration for the Klyvaron HSG engines. This module defines a
// Ragam plugin manifest (through the existing plugin SDK) that exposes the
// native HSG Image and Video engines as plugin capabilities, and provides the
// local_tool handler map that binds each capability to the engines.
//
// The plugin is native Klyvaron: every capability calls the deterministic HSG
// engines directly. There is no external model integration, no weights, and no
// network scope. The generation capabilities declare the `media.write` scope
// (they produce media output); the introspection capabilities are read-only.
// No elevated scope (network, credentials, terminal, filesystem, device) is
// requested, so the plugin's blast radius is exactly "produce a Klyvaron
// image or video from a prompt".

import { definePlugin, capability, SCOPES } from '../../plugins/sdk.mjs'
import { generateImagePng, IMAGE_TIERS, IMAGE_TIER_IDS } from './image-engine.mjs'
import { generateVideoFile, VIDEO_TIERS, VIDEO_TIER_IDS } from './video-engine.mjs'

/** Plugin identity. */
export const HSG_PLUGIN_ID = 'klyvaron-hsg'
export const HSG_PLUGIN_VERSION = '1.0.0'

/** JSON Schema for the shared prompt/tier/seed generation input. */
const GENERATION_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    prompt: { type: 'string', minLength: 1, maxLength: 2000, description: 'the image/video prompt' },
    tier: { type: 'string', enum: [...IMAGE_TIER_IDS, ...VIDEO_TIER_IDS], description: 'the engine tier' },
    seed: { type: 'integer', minimum: 0, maximum: 2 ** 31 - 1, description: 'reproducibility seed' },
  },
  required: ['prompt'],
  additionalProperties: false,
}

/** JSON Schema for a generated image output. */
const IMAGE_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    tier: { type: 'string' },
    modelId: { type: 'string' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    pngBase64: { type: 'string' },
    digest: { type: 'string' },
  },
  required: ['tier', 'modelId', 'width', 'height', 'pngBase64', 'digest'],
  additionalProperties: false,
}

/** JSON Schema for a generated video output. */
const VIDEO_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    tier: { type: 'string' },
    modelId: { type: 'string' },
    width: { type: 'integer' },
    height: { type: 'integer' },
    frameCount: { type: 'integer' },
    fps: { type: 'integer' },
    apngBase64: { type: 'string' },
    digest: { type: 'string' },
  },
  required: ['tier', 'modelId', 'width', 'height', 'frameCount', 'fps', 'apngBase64', 'digest'],
  additionalProperties: false,
}

/** JSON Schema for a tier-list output. */
const TIER_LIST_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    tiers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tier: { type: 'string' },
          modelId: { type: 'string' },
          resolution: { type: 'object', properties: { width: { type: 'integer' }, height: { type: 'integer' } } },
          frames: { type: 'integer' },
          fps: { type: 'integer' },
          shadows: { type: 'boolean' },
          description: { type: 'string' },
        },
        required: ['tier', 'modelId', 'description'],
        additionalProperties: false,
      },
    },
  },
  required: ['tiers'],
  additionalProperties: false,
}

/**
 * Define the Klyvaron HSG plugin manifest. The manifest declares four
 * capabilities: two generation capabilities (image, video) and two
 * introspection capabilities (list image tiers, list video tiers). The
 * manifest is validated at definition time by the plugin SDK.
 *
 * @returns {object} the validated plugin manifest
 */
export function defineHsgPlugin() {
  return definePlugin({
    id: HSG_PLUGIN_ID,
    name: 'Klyvaron HSG',
    version: HSG_PLUGIN_VERSION,
    protocol: 'local_tool',
    description: 'Native Klyvaron Hybrid Scene Generation: deterministic image and video generation from a prompt.',
    scopes: [SCOPES.MEDIA_WRITE],
    capabilities: [
      capability('klyvaron.generate_image', {
        description: 'Generate a Klyvaron image (PNG) from a prompt through the native HSG Image engine.',
        inputSchema: GENERATION_INPUT_SCHEMA,
        outputSchema: IMAGE_OUTPUT_SCHEMA,
        requiredScopes: [SCOPES.MEDIA_WRITE],
      }),
      capability('klyvaron.generate_video', {
        description: 'Generate a Klyvaron video (single-file APNG) from a prompt through the native HSG Video engine.',
        inputSchema: GENERATION_INPUT_SCHEMA,
        outputSchema: VIDEO_OUTPUT_SCHEMA,
        requiredScopes: [SCOPES.MEDIA_WRITE],
      }),
      capability('klyvaron.list_image_tiers', {
        description: 'List the Klyvaron Image engine tiers and their bounded resource profiles.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: TIER_LIST_OUTPUT_SCHEMA,
      }),
      capability('klyvaron.list_video_tiers', {
        description: 'List the Klyvaron Video engine tiers and their bounded resource profiles.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: TIER_LIST_OUTPUT_SCHEMA,
      }),
    ],
    metadata: {
      engine: 'klyvaron-hsg',
      native: true,
      weights: false,
      externalProvider: false,
    },
  })
}

/**
 * The local_tool handler map for the HSG plugin. Each handler receives the
 * validated input and a capability-limited sandbox, and returns a
 * serializable result. The handlers call the native HSG engines directly —
 * no external provider, no weights.
 *
 * @returns {object} capability name -> handler function
 */
export function hsgPluginHandlers() {
  return {
    'klyvaron.generate_image': (input) => {
      const image = generateImagePng(input)
      return {
        tier: image.tier,
        modelId: image.modelId,
        width: image.width,
        height: image.height,
        pngBase64: image.png.toString('base64'),
        digest: image.digest,
      }
    },
    'klyvaron.generate_video': (input) => {
      const video = generateVideoFile(input)
      return {
        tier: video.tier,
        modelId: video.modelId,
        width: video.width,
        height: video.height,
        frameCount: video.frameCount,
        fps: video.fps,
        apngBase64: video.apng.toString('base64'),
        digest: video.digest,
      }
    },
    'klyvaron.list_image_tiers': () => ({
      tiers: IMAGE_TIER_IDS.map((id) => ({
        tier: id,
        modelId: IMAGE_TIERS[id].modelId,
        resolution: IMAGE_TIERS[id].resolution,
        shadows: IMAGE_TIERS[id].shadows,
        description: IMAGE_TIERS[id].description,
      })),
    }),
    'klyvaron.list_video_tiers': () => ({
      tiers: VIDEO_TIER_IDS.map((id) => ({
        tier: id,
        modelId: VIDEO_TIERS[id].modelId,
        resolution: VIDEO_TIERS[id].resolution,
        frames: VIDEO_TIERS[id].frames,
        fps: VIDEO_TIERS[id].fps,
        shadows: VIDEO_TIERS[id].shadows,
        description: VIDEO_TIERS[id].description,
      })),
    }),
  }
}

/** Convenience: the manifest and handlers together, for install-time use. */
export function hsgPlugin() {
  return { manifest: defineHsgPlugin(), handlers: hsgPluginHandlers() }
}
