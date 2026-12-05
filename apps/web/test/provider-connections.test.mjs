import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { filterConnections, officialLink, readableState } from '../src/provider-connections.js'
import { PROVIDERS, describeProvider } from '../../../services/core/src/providers/catalog.mjs'
import { authenticationManifest } from '../../../services/core/src/providers/auth-manifest.mjs'

const providers = PROVIDERS.map((provider) => ({
  ...describeProvider(provider.id),
  authentication: authenticationManifest(provider),
  health: { state: provider.status === 'pending' ? 'adapter_pending' : 'not_configured' },
}))
const modality = (kind) => providers.filter((provider) => provider.authentication.modality === kind)

test('provider search is driven by the complete 46-entry Core catalogue', () => {
  assert.equal(PROVIDERS.length, 46)
  assert.equal(filterConnections(providers).length, 46)
  assert.ok(filterConnections(providers, { search: '  OPENAI ' }).every((provider) => provider.label.includes('OpenAI')))
  assert.deepEqual(filterConnections(providers, { search: 'diffusers' }).map((provider) => provider.id), ['diffusers'])
  assert.deepEqual(filterConnections(providers, { search: 'not-a-real-provider' }), [])
})

test('Chat, local, Image and Video filters preserve separate provider modalities', () => {
  for (const category of ['chat', 'local', 'image', 'video']) {
    const actual = filterConnections(providers, { category })
    assert.ok(actual.length > 0, `expected providers for ${category}`)
    assert.ok(actual.every((entry) => entry.authentication.category === category || entry.authentication.modality === category))
  }
  assert.equal(modality('image').length, 10)
  assert.equal(modality('video').length, 5)
  assert.ok(modality('image').some((entry) => entry.id === 'comfyui'))
  assert.ok(modality('video').some((entry) => entry.id === 'veo'))
  assert.deepEqual(filterConnections(providers, { authentication: 'adapter_pending', status: 'adapter_pending' }).map((provider) => provider.id), ['diffusers'])
  const diffusers = providers.find((provider) => provider.id === 'diffusers')
  assert.equal(diffusers.authentication.modality, null)
  assert.equal(diffusers.authentication.classification, 'adapter_pending')

  const settings = readFileSync(new URL('../src/components/ProviderSettings.jsx', import.meta.url), 'utf8')
  assert.match(settings, /Chat, Image and Video use separate provider connections/)
  assert.match(settings, /ComfyUI/)
  assert.match(settings, /providerHardware/)
  assert.doesNotMatch(settings, /External provider connections are Chat-only/)
  const oauth = filterConnections(providers, { authentication: 'oauth_supported' })
  assert.deepEqual(oauth.map((provider) => provider.id), ['openrouter'])
})

test('official link rendering refuses script, relative, HTTP and credential-bearing links', () => {
  for (const value of ['javascript:alert(1)', '/relative', 'http://insecure.example.test', 'https://user:password@example.test/', null, undefined]) assert.equal(officialLink(value), null)
  assert.equal(officialLink('https://developer.example.test/docs'), 'https://developer.example.test/docs')
  assert.equal(readableState('models_discovered'), 'models discovered')
})


test('manual UPI INR amounts are converted to paise exactly without float rounding', async () => {
  const { manualAmountPaise } = await import('../src/manual-upi.js')
  assert.equal(manualAmountPaise('0.29'), 29)
  assert.equal(manualAmountPaise('12.3'), 1230)
  assert.equal(manualAmountPaise('1000000.00'), 100000000)
  for (const input of ['', '0', '-1', '1.005', 'NaN', 'Infinity', '1e3', '1000000.01', ' 1.00', null]) assert.throws(() => manualAmountPaise(input))
})

test('manual UPI status labels never infer payment success from a pending or unknown claim', async () => {
  const { manualPaymentState } = await import('../src/manual-upi.js')
  assert.match(manualPaymentState('pending_owner_review'), /not confirmed/)
  assert.match(manualPaymentState('paid'), /Unknown.*not confirmed/)
  assert.match(manualPaymentState('owner_confirmed'), /manually.*not gateway verified/)
  assert.match(manualPaymentState('owner_rejected'), /Rejected/)
})
