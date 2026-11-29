// Hybrid Scene Generation — plugin + MCP integration tests (Phase 9).

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { PluginRegistry } from '../src/plugins/registry.mjs'
import { SCOPES, ELEVATED_SCOPES, FORBIDDEN_SCOPES } from '../src/plugins/manifest.mjs'
import { McpRegistry, RISK } from '../src/mcp/layer.mjs'

import {
  HSG_PLUGIN_ID,
  defineHsgPlugin,
  hsgPluginHandlers,
  hsgPlugin,
} from '../src/klyvaron/hsg/plugin.mjs'
import {
  HSG_MCP_SERVER_ID,
  hsgMcpTools,
  registerHsgMcpServer,
} from '../src/klyvaron/hsg/mcp.mjs'
import { IMAGE_TIER_IDS } from '../src/klyvaron/hsg/image-engine.mjs'
import { VIDEO_TIER_IDS } from '../src/klyvaron/hsg/video-engine.mjs'

const PROMPT = 'a house on a coast, wide shot'

// --- Plugin manifest --------------------------------------------------------

test('defineHsgPlugin returns a valid manifest with four capabilities', () => {
  const manifest = defineHsgPlugin()
  assert.equal(manifest.id, HSG_PLUGIN_ID)
  assert.equal(manifest.protocol, 'local_tool')
  assert.equal(manifest.capabilities.length, 4)
  const names = manifest.capabilities.map((c) => c.name)
  assert.deepEqual(names.sort(), [
    'klyvaron.generate_image',
    'klyvaron.generate_video',
    'klyvaron.list_image_tiers',
    'klyvaron.list_video_tiers',
  ])
})

test('the HSG plugin requests no elevated or forbidden scopes', () => {
  const manifest = defineHsgPlugin()
  // The plugin declares only media.write, for the generation capabilities.
  assert.deepEqual(manifest.scopes, [SCOPES.MEDIA_WRITE])
  for (const scope of manifest.scopes) {
    assert.ok(!ELEVATED_SCOPES.includes(scope), `plugin must not request elevated scope ${scope}`)
    assert.ok(!FORBIDDEN_SCOPES.includes(scope), `plugin must not request forbidden scope ${scope}`)
  }
  for (const capability of manifest.capabilities) {
    for (const scope of capability.requiredScopes ?? []) {
      assert.ok(!ELEVATED_SCOPES.includes(scope), `${capability.name} must not request elevated scope ${scope}`)
      assert.ok(!FORBIDDEN_SCOPES.includes(scope), `${capability.name} must not request forbidden scope ${scope}`)
    }
    // The generation capabilities use media.write; introspection uses none.
    const isGeneration = capability.name.includes('generate')
    if (isGeneration) {
      assert.deepEqual(capability.requiredScopes ?? [], [SCOPES.MEDIA_WRITE])
    } else {
      assert.deepEqual(capability.requiredScopes ?? [], [])
    }
  }
})

test('the HSG plugin metadata declares it native, with no weights or external provider', () => {
  const manifest = defineHsgPlugin()
  assert.equal(manifest.metadata.native, true)
  assert.equal(manifest.metadata.weights, false)
  assert.equal(manifest.metadata.externalProvider, false)
})

test('every capability declares an input and output schema', () => {
  const manifest = defineHsgPlugin()
  for (const capability of manifest.capabilities) {
    assert.ok(capability.inputSchema, `${capability.name} needs an inputSchema`)
    assert.ok(capability.outputSchema, `${capability.name} needs an outputSchema`)
  }
})

// --- Plugin install + invoke ------------------------------------------------

test('the HSG plugin installs and its capabilities invoke through the registry', async () => {
  const registry = new PluginRegistry()
  const { manifest, handlers } = hsgPlugin()
  registry.install(manifest, { handler: handlers })
  registry.enable(HSG_PLUGIN_ID)

  // List image tiers.
  const tiers = await registry.invoke(HSG_PLUGIN_ID, 'klyvaron.list_image_tiers', {})
  assert.equal(tiers.output.tiers.length, IMAGE_TIER_IDS.length)
  assert.equal(tiers.output.tiers[0].tier, 'lite')

  // List video tiers.
  const vTiers = await registry.invoke(HSG_PLUGIN_ID, 'klyvaron.list_video_tiers', {})
  assert.equal(vTiers.output.tiers.length, VIDEO_TIER_IDS.length)

  // Generate an image.
  const image = await registry.invoke(HSG_PLUGIN_ID, 'klyvaron.generate_image', {
    prompt: PROMPT, tier: 'lite', seed: 7,
  })
  assert.equal(image.output.tier, 'lite')
  assert.equal(image.output.modelId, 'klyvaron-lite-image')
  assert.equal(image.output.width, 256)
  assert.equal(image.output.height, 256)
  assert.match(image.output.pngBase64, /^[A-Za-z0-9+/=]+$/)
  assert.match(image.output.digest, /^[0-9a-f]{64}$/)

  // Generate a video.
  const video = await registry.invoke(HSG_PLUGIN_ID, 'klyvaron.generate_video', {
    prompt: PROMPT, tier: 'lite', seed: 7,
  })
  assert.equal(video.output.tier, 'lite')
  assert.equal(video.output.modelId, 'klyvaron-lite-video')
  assert.equal(video.output.frameCount, 12)
  assert.match(video.output.apngBase64, /^[A-Za-z0-9+/=]+$/)
  assert.match(video.output.digest, /^[0-9a-f]{64}$/)
})

test('the plugin generate capabilities are deterministic', async () => {
  const registry = new PluginRegistry()
  const { manifest, handlers } = hsgPlugin()
  registry.install(manifest, { handler: handlers })
  registry.enable(HSG_PLUGIN_ID)
  const a = await registry.invoke(HSG_PLUGIN_ID, 'klyvaron.generate_image', { prompt: PROMPT, tier: 'lite', seed: 3 })
  const b = await registry.invoke(HSG_PLUGIN_ID, 'klyvaron.generate_image', { prompt: PROMPT, tier: 'lite', seed: 3 })
  assert.equal(a.output.digest, b.output.digest)
  assert.equal(a.output.pngBase64, b.output.pngBase64)
})

test('the plugin refuses invalid input at the schema layer', async () => {
  const registry = new PluginRegistry()
  const { manifest, handlers } = hsgPlugin()
  registry.install(manifest, { handler: handlers })
  registry.enable(HSG_PLUGIN_ID)
  // Empty prompt violates the schema.
  await assert.rejects(
    () => registry.invoke(HSG_PLUGIN_ID, 'klyvaron.generate_image', { prompt: '', tier: 'lite' }),
    /invalid arguments/,
  )
  // Unknown tier violates the enum.
  await assert.rejects(
    () => registry.invoke(HSG_PLUGIN_ID, 'klyvaron.generate_image', { prompt: PROMPT, tier: 'ultra' }),
    /invalid arguments/,
  )
})

test('hsgPluginHandlers binds exactly the declared capabilities', () => {
  const handlers = hsgPluginHandlers()
  const manifest = defineHsgPlugin()
  const declared = new Set(manifest.capabilities.map((c) => c.name))
  assert.deepEqual(Object.keys(handlers).sort(), [...declared].sort())
  for (const fn of Object.values(handlers)) {
    assert.equal(typeof fn, 'function')
  }
})

// --- MCP integration --------------------------------------------------------

test('hsgMcpTools declares four tools with correct risk tiers', () => {
  const tools = hsgMcpTools()
  assert.equal(tools.length, 4)
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]))
  assert.equal(byName.klyvaron_generate_image.risk, RISK.WRITE)
  assert.equal(byName.klyvaron_generate_video.risk, RISK.WRITE)
  assert.equal(byName.klyvaron_list_image_tiers.risk, RISK.READ_ONLY)
  assert.equal(byName.klyvaron_list_video_tiers.risk, RISK.READ_ONLY)
  for (const tool of tools) {
    assert.ok(tool.inputSchema, `${tool.name} needs an inputSchema`)
    assert.ok(tool.outputSchema, `${tool.name} needs an outputSchema`)
    assert.equal(typeof tool.handler, 'function')
  }
})

test('registerHsgMcpServer registers an in-process server on the registry', () => {
  const registry = new McpRegistry()
  const description = registerHsgMcpServer(registry)
  assert.equal(description.id, HSG_MCP_SERVER_ID)
  assert.equal(description.kind, 'in_process')
  assert.equal(description.tools.length, 4)
  // The server is retrievable.
  const server = registry.describeServer(HSG_MCP_SERVER_ID)
  assert.equal(server.tools.length, 4)
})

test('the MCP server refuses a duplicate registration', () => {
  const registry = new McpRegistry()
  registerHsgMcpServer(registry)
  assert.throws(() => registerHsgMcpServer(registry), /already registered/)
})

test('the MCP generate_image tool produces a valid image', async () => {
  const registry = new McpRegistry()
  registerHsgMcpServer(registry)
  const result = await registry.callTool(HSG_MCP_SERVER_ID, 'klyvaron_generate_image', {
    prompt: PROMPT, tier: 'lite', seed: 7,
  })
  assert.equal(result.output.tier, 'lite')
  assert.equal(result.output.modelId, 'klyvaron-lite-image')
  assert.equal(result.output.width, 256)
  assert.equal(result.output.height, 256)
  assert.match(result.output.pngBase64, /^[A-Za-z0-9+/=]+$/)
  assert.match(result.output.digest, /^[0-9a-f]{64}$/)
})

test('the MCP generate_video tool produces a valid video', async () => {
  const registry = new McpRegistry()
  registerHsgMcpServer(registry)
  const result = await registry.callTool(HSG_MCP_SERVER_ID, 'klyvaron_generate_video', {
    prompt: PROMPT, tier: 'lite', seed: 7,
  })
  assert.equal(result.output.tier, 'lite')
  assert.equal(result.output.modelId, 'klyvaron-lite-video')
  assert.equal(result.output.frameCount, 12)
  assert.match(result.output.apngBase64, /^[A-Za-z0-9+/=]+$/)
  assert.match(result.output.digest, /^[0-9a-f]{64}$/)
})

test('the MCP list-tiers tools return the tier catalogues', async () => {
  const registry = new McpRegistry()
  registerHsgMcpServer(registry)
  const imageTiers = await registry.callTool(HSG_MCP_SERVER_ID, 'klyvaron_list_image_tiers', {})
  assert.equal(imageTiers.output.tiers.length, IMAGE_TIER_IDS.length)
  const videoTiers = await registry.callTool(HSG_MCP_SERVER_ID, 'klyvaron_list_video_tiers', {})
  assert.equal(videoTiers.output.tiers.length, VIDEO_TIER_IDS.length)
})

test('the MCP tools validate input before reaching the engine', async () => {
  const registry = new McpRegistry()
  registerHsgMcpServer(registry)
  // Empty prompt.
  await assert.rejects(
    () => registry.callTool(HSG_MCP_SERVER_ID, 'klyvaron_generate_image', { prompt: '', tier: 'lite' }),
    /invalid arguments/,
  )
  // Unknown tier.
  await assert.rejects(
    () => registry.callTool(HSG_MCP_SERVER_ID, 'klyvaron_generate_image', { prompt: PROMPT, tier: 'ultra' }),
    /invalid arguments/,
  )
  // Unknown tool.
  await assert.rejects(
    () => registry.callTool(HSG_MCP_SERVER_ID, 'klyvaron_nope', {}),
    /has no tool/,
  )
})

test('the MCP generation tools are deterministic', async () => {
  const registry = new McpRegistry()
  registerHsgMcpServer(registry)
  const a = await registry.callTool(HSG_MCP_SERVER_ID, 'klyvaron_generate_image', { prompt: PROMPT, tier: 'lite', seed: 3 })
  const b = await registry.callTool(HSG_MCP_SERVER_ID, 'klyvaron_generate_image', { prompt: PROMPT, tier: 'lite', seed: 3 })
  assert.equal(a.output.digest, b.output.digest)
  assert.equal(a.output.pngBase64, b.output.pngBase64)
})
