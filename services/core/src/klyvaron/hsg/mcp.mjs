// Hybrid Scene Generation — Klyvaron HSG MCP integration (Directive §9, Phase 9).
//
// The MCP integration for the Klyvaron HSG engines. This module registers an
// in-process MCP server on an existing McpRegistry that exposes the native
// HSG Image and Video engines as MCP tools:
//
//   - klyvaron_generate_image  — generate a Klyvaron image (PNG) from a prompt
//   - klyvaron_generate_video  — generate a Klyvaron video (APNG) from a prompt
//   - klyvaron_list_image_tiers — list the Image engine tiers
//   - klyvaron_list_video_tiers — list the Video engine tiers
//
// The server is in-process: its handlers are functions already running inside
// this service, so hosting it is governed by risk tiers and approval gates,
// not by a host allowlist. The generation tools are risk=write (they produce
// media output); the introspection tools are risk=read_only. Every tool
// declares an input schema (validated before the handler runs) and an output
// schema (validated after), so an untrusted caller cannot reach the engine
// with malformed input, and the output is schema-checked before it is returned.
//
// This is native Klyvaron: the handlers call the deterministic HSG engines
// directly. There is no external model integration, no weights, and no
// network call. Optional external integration remains disabled by default and
// is not part of this server.

import { RISK } from '../../mcp/layer.mjs'
import { generateImagePng, IMAGE_TIERS, IMAGE_TIER_IDS } from './image-engine.mjs'
import { generateVideoFile, VIDEO_TIERS, VIDEO_TIER_IDS } from './video-engine.mjs'

/** The MCP server id for the HSG engine. */
export const HSG_MCP_SERVER_ID = 'klyvaron-hsg'

/** JSON Schema for the shared generation input. */
const GENERATION_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    prompt: { type: 'string', minLength: 1, maxLength: 2000 },
    tier: { type: 'string', enum: [...IMAGE_TIER_IDS, ...VIDEO_TIER_IDS] },
    seed: { type: 'integer', minimum: 0, maximum: 2 ** 31 - 1 },
    frames: { type: 'integer', minimum: 1, maximum: 1000 },
    fps: { type: 'integer', minimum: 1, maximum: 1000 },
  },
  required: ['prompt'],
  additionalProperties: false,
}

/** JSON Schema for the image generation output. */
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

/** JSON Schema for the video generation output. */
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
 * Build the tool list for the HSG MCP server. Each tool carries its name,
 * description, input/output schemas, risk tier and an in-process handler that
 * calls the native HSG engine.
 *
 * @returns {Array<object>} the MCP tool definitions
 */
export function hsgMcpTools() {
  return [
    {
      name: 'klyvaron_generate_image',
      description: 'Generate a Klyvaron image (PNG) from a prompt through the native HSG Image engine.',
      inputSchema: GENERATION_INPUT_SCHEMA,
      outputSchema: IMAGE_OUTPUT_SCHEMA,
      risk: RISK.WRITE,
      handler: (args) => {
        const image = generateImagePng(args)
        return {
          tier: image.tier,
          modelId: image.modelId,
          width: image.width,
          height: image.height,
          pngBase64: image.png.toString('base64'),
          digest: image.digest,
        }
      },
    },
    {
      name: 'klyvaron_generate_video',
      description: 'Generate a Klyvaron video (single-file APNG) from a prompt through the native HSG Video engine.',
      inputSchema: GENERATION_INPUT_SCHEMA,
      outputSchema: VIDEO_OUTPUT_SCHEMA,
      risk: RISK.WRITE,
      handler: (args) => {
        const video = generateVideoFile(args)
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
    },
    {
      name: 'klyvaron_list_image_tiers',
      description: 'List the Klyvaron Image engine tiers and their bounded resource profiles.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: TIER_LIST_OUTPUT_SCHEMA,
      risk: RISK.READ_ONLY,
      handler: () => ({
        tiers: IMAGE_TIER_IDS.map((id) => ({
          tier: id,
          modelId: IMAGE_TIERS[id].modelId,
          resolution: IMAGE_TIERS[id].resolution,
          shadows: IMAGE_TIERS[id].shadows,
          description: IMAGE_TIERS[id].description,
        })),
      }),
    },
    {
      name: 'klyvaron_list_video_tiers',
      description: 'List the Klyvaron Video engine tiers and their bounded resource profiles.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: TIER_LIST_OUTPUT_SCHEMA,
      risk: RISK.READ_ONLY,
      handler: () => ({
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
    },
  ]
}

/**
 * Register the Klyvaron HSG MCP server on an McpRegistry. The server is
 * in-process: its tools carry in-process handlers that call the native HSG
 * engines. Returns the server description from the registry.
 *
 * @param {import('../mcp/layer.mjs').McpRegistry} registry an McpRegistry
 * @param {object} [options]
 * @param {string} [options.serverId] override the server id
 * @returns {object} the registered server description
 */
export function registerHsgMcpServer(registry, { serverId = HSG_MCP_SERVER_ID } = {}) {
  return registry.registerServer({
    id: serverId,
    name: 'Klyvaron HSG',
    kind: 'in_process',
    version: '1.0.0',
    tools: hsgMcpTools(),
  })
}
