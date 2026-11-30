// Plugin SDK tests (Directive §11).
//
// The SDK is an authoring helper that builds manifests the PluginRegistry
// accepts, validates them at authoring time, and binds local_tool handlers.
// These tests assert the helpers produce valid, installable plugins, reject
// forbidden scopes and malformed input fail-closed, and that a built plugin
// round-trips through a real registry invoke. No remote code is involved.

import test from 'node:test'
import assert from 'node:assert/strict'

import { PluginRegistry, PLUGIN_STATES } from '../src/plugins/registry.mjs'
import { AuditLedger } from '../src/audit/ledger.mjs'
import {
  definePlugin,
  capability,
  localToolPlugin,
  installPlugin,
  SCOPES,
  PROTOCOLS,
  FORBIDDEN_SCOPES,
  ManifestError,
} from '../src/plugins/sdk.mjs'

function makeRegistry(options = {}) {
  const ledger = new AuditLedger(':memory:')
  return { ledger, registry: new PluginRegistry({ ledger, ...options }) }
}

test('capability() builds a well-formed capability and rejects bad input', () => {
  const cap = capability('summarize', {
    description: 'Summarise a path.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    requiredScopes: [SCOPES.FS_READ],
  })
  assert.equal(cap.name, 'summarize')
  assert.deepEqual(cap.requiredScopes, [SCOPES.FS_READ])

  assert.throws(() => capability('Bad Name', { description: 'x', inputSchema: {} }), ManifestError)
  assert.throws(() => capability('ok', { description: '', inputSchema: {} }), ManifestError)
  assert.throws(() => capability('ok', { description: 'x', inputSchema: null }), ManifestError)
  assert.throws(() => capability('ok', { description: 'x', inputSchema: {}, requiredScopes: [FORBIDDEN_SCOPES[0]] }), /forbidden/)
  assert.throws(() => capability('ok', { description: 'x', inputSchema: {}, requiredScopes: ['nope.scope'] }), /unknown scope/)
})

test('definePlugin() returns a validated manifest with defaults filled', () => {
  const manifest = definePlugin({
    id: 'acme.notes',
    name: 'Notes',
    version: '1.0.0',
    capabilities: [capability('echo', { description: 'Echo text.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } })],
  })
  assert.equal(manifest.manifestVersion, 1)
  assert.equal(manifest.protocol, PROTOCOLS.LOCAL_TOOL)
  assert.deepEqual(manifest.scopes, [])
  assert.equal(manifest.capabilities.length, 1)
})

test('definePlugin() rejects forbidden and unknown scopes fail-closed', () => {
  assert.throws(
    () => definePlugin({ id: 'a.b', name: 'x', version: '1.0.0', scopes: [FORBIDDEN_SCOPES[0]], capabilities: [capability('echo', { description: 'd', inputSchema: {} })] }),
    /forbidden scope/,
  )
  assert.throws(
    () => definePlugin({ id: 'a.b', name: 'x', version: '1.0.0', scopes: ['bogus.scope'], capabilities: [capability('echo', { description: 'd', inputSchema: {} })] }),
    /unknown scope/,
  )
})

test('definePlugin() propagates manifest validation errors', () => {
  assert.throws(
    () => definePlugin({ id: 'Bad Id', name: 'x', version: 'not-semver', capabilities: [] }),
    ManifestError,
  )
  let caught = null
  try {
    definePlugin({ id: 'a.b', name: 'x', version: '1.0.0', capabilities: [] })
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof ManifestError)
  assert.ok(caught.errors.some((e) => /at least one callable capability/.test(e)), `errors: ${JSON.stringify(caught.errors)}`)
})

test('localToolPlugin() builds a manifest and handler map that install and invoke', async () => {
  const { registry } = makeRegistry({ grantedScopes: [SCOPES.FS_READ] })
  const built = localToolPlugin(
    {
      id: 'acme.summarizer',
      name: 'Summarizer',
      version: '1.0.0',
      scopes: [SCOPES.FS_READ],
      capabilities: [
        capability('summarize', {
          description: 'Summarise a path.',
          inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
          requiredScopes: [SCOPES.FS_READ],
        }),
      ],
    },
    {
      summarize: async (input) => ({ files: 7, summary: `${input.path} has 7 files` }),
    },
  )
  const installed = installPlugin(registry, built)
  assert.equal(installed.state, PLUGIN_STATES.INSTALLED)
  registry.enable(installed.id)
  const result = await registry.invoke(installed.id, 'summarize', { path: '/repo' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.output, { files: 7, summary: '/repo has 7 files' })
})

test('localToolPlugin() refuses handlers that do not match a capability', () => {
  assert.throws(
    () => localToolPlugin(
      { id: 'a.b', name: 'x', version: '1.0.0', capabilities: [capability('echo', { description: 'd', inputSchema: {} })] },
      { nope: () => 'x' },
    ),
    /no matching capability/,
  )
  assert.throws(
    () => localToolPlugin(
      { id: 'a.b', name: 'x', version: '1.0.0', capabilities: [capability('echo', { description: 'd', inputSchema: {} })] },
      {},
    ),
    /without a handler/,
  )
  assert.throws(
    () => localToolPlugin(
      { id: 'a.b', name: 'x', version: '1.0.0', capabilities: [capability('echo', { description: 'd', inputSchema: {} })] },
      { echo: 'not a function' },
    ),
    /must be a function/,
  )
})

test('the SDK re-exports the manifest contract constants', () => {
  assert.deepEqual([...FORBIDDEN_SCOPES].sort(), ['audit.erase', 'credentials.write', 'godcore.bypass', 'policy.override'].sort())
  assert.equal(PROTOCOLS.LOCAL_TOOL, 'local_tool')
  assert.equal(SCOPES.FS_READ, 'fs.read')
})
