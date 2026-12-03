import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { filterConnections, officialLink, readableState } from '../src/provider-connections.js'
import { PROVIDERS, describeProvider } from '../../../services/core/src/providers/catalog.mjs'
import { authenticationManifest } from '../../../services/core/src/providers/auth-manifest.mjs'

const providers = PROVIDERS.map((provider) => ({ ...describeProvider(provider.id), authentication: authenticationManifest(provider), health: { state: provider.status === 'pending' ? 'adapter_pending' : 'not_configured' } }))

test('provider search covers the complete Core catalogue without a frontend list', () => {
  assert.equal(filterConnections(providers).length, PROVIDERS.length)
  assert.ok(filterConnections(providers, { search: '  OPENAI ' }).every((provider) => provider.label.includes('OpenAI')))
  assert.deepEqual(filterConnections(providers, { search: 'diffusers' }).map((provider) => provider.id), [])
  assert.deepEqual(filterConnections(providers, { search: 'not-a-real-provider' }), [])
})
test('Chat and Local filters compose with authentication and status after media-provider retirement', () => {
  for (const category of ['chat', 'local']) {
    const actual = filterConnections(providers, { category })
    assert.ok(actual.length > 0)
    assert.ok(actual.every((entry) => entry.authentication.category === category || entry.authentication.modality === category))
  }
  assert.deepEqual(filterConnections(providers, { category: 'local', authentication: 'adapter_pending', status: 'adapter_pending' }).map((provider) => provider.id), [])
  assert.ok(!PROVIDERS.some((provider) => ['image', 'video'].includes(authenticationManifest(provider).modality)), 'media generation providers must not remain in the active catalogue')
  const settings = readFileSync(new URL('../src/components/ProviderSettings.jsx', import.meta.url), 'utf8')
  assert.match(settings, /External provider connections are Chat-only/)
  assert.doesNotMatch(settings, /ComfyUI|comfyui_images|providerHardware|Adobe client JSON|Firefly/,
    'Provider Settings must not retain retired media-provider or checkpoint controls')
  const oauth = filterConnections(providers, { authentication: 'oauth_supported' })
  assert.deepEqual(oauth.map((provider) => provider.id), ['openrouter'])
})
test('official link rendering refuses script, relative, HTTP and credential-bearing links', () => {
  for (const value of ['javascript:alert(1)', '/relative', 'http://insecure.example.test', 'https://user:password@example.test/', null, undefined]) assert.equal(officialLink(value), null)
  assert.equal(officialLink('https://developer.example.test/docs'), 'https://developer.example.test/docs')
  assert.equal(readableState('models_discovered'), 'models discovered')
})
