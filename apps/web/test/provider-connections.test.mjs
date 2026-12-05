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

test('provider search is driven by the complete 45-entry Core catalogue', () => {
  assert.equal(PROVIDERS.length, 45)
  assert.equal(filterConnections(providers).length, 45)
  assert.ok(filterConnections(providers, { search: '  OPENAI ' }).every((provider) => provider.label.includes('OpenAI')))
  assert.deepEqual(filterConnections(providers, { search: 'diffusers' }).map((provider) => provider.id), [])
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
  assert.deepEqual(filterConnections(providers, { authentication: 'adapter_pending', status: 'adapter_pending' }).map((provider) => provider.id), [])
  assert.equal(PROVIDERS.some((entry) => entry.id === 'diffusers'), false)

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


test('WhatsApp contact accepts only a fixed HTTPS destination without prefilled data', async () => {
  const { safeWhatsAppContact } = await import('../src/payment-contact.js')
  assert.equal(safeWhatsAppContact('https://wa.me/12025550123'), 'https://wa.me/12025550123')
  for (const input of [null, '', 'javascript:alert(1)', '//wa.me/12025550123', 'http://wa.me/12025550123', 'https://wa.me.evil.test/12025550123', 'https://user:secret@wa.me/12025550123', 'https://wa.me/12025550123?text=account-data', 'https://wa.me/12025550123#secret', 'https://wa.me/%31%32%30%32%35%35%35%30%31%32%33', 'https://wa.me/0123456789']) assert.equal(safeWhatsAppContact(input), null)
})

test('contact numbers normalize international digits but never accept links or extensions', async () => {
  const { normaliseContactPhone } = await import('../src/payment-contact.js')
  assert.equal(normaliseContactPhone('+12025550123'), '12025550123')
  for (const value of [null, '', '123', '0123456789', '1'.repeat(16), '12025550123 ext 4', 'https://wa.me/12025550123', '1202 5550123', '12025550123?text=message']) assert.throws(() => normaliseContactPhone(value))
})

test('Chat setup advances only from saved evidence and exact active model selection', async () => {
  const { chatConnectionSetup } = await import('../src/provider-connections.js')
  assert.equal(chatConnectionSetup(null).nextStep, 'save')
  const provider = { id: 'openai', connection: { configured: true, models: [], verified: {} }, health: {} }
  assert.equal(chatConnectionSetup(provider).nextStep, 'test')
  provider.connection.models = ['exact-model', 'other-model']
  assert.equal(chatConnectionSetup(provider, { active: 'other' }).nextStep, 'activate')
  assert.equal(chatConnectionSetup(provider, { active: 'openai', selectedModel: 'not-listed' }).nextStep, 'select')
  const selected = chatConnectionSetup(provider, { active: 'openai', selectedModel: 'exact-model' })
  assert.equal(selected.readyForApproval, true)
  assert.equal(selected.verified, false)
  provider.connection.verified['other-model'] = '2026-12-01T00:00:00Z'
  assert.equal(chatConnectionSetup(provider, { active: 'openai', selectedModel: 'exact-model' }).verified, false)
  provider.connection.verified['exact-model'] = '2026-12-01T00:00:00Z'
  assert.equal(chatConnectionSetup(provider, { active: 'openai', selectedModel: 'exact-model' }).verified, true)
})

test('setup diagnostics do not turn curated lists or failed/expired checks into live verification', async () => {
  const { chatConnectionSetup } = await import('../src/provider-connections.js')
  const provider = { id: 'openai', connection: { configured: true, models: ['model'], verified: { model: true } }, health: { state: 'expired', discovery: 'adapter_catalogue', errorCategory: 'secret-provider-text' } }
  const saved = { active: 'openai', selectedModel: 'model' }
  let setup = chatConnectionSetup(provider, saved)
  assert.equal(setup.verified, false); assert.equal(setup.readyForApproval, false)
  assert.match(setup.discoveryNote, /account access and inference are not established/)
  assert.doesNotMatch(JSON.stringify(setup), /secret-provider-text/)
  for (const category of ['authentication', 'quota', 'rate_limit', 'endpoint', 'timeout', 'invalid_response', 'configuration', 'cancelled', 'provider', 'unknown-secret']) {
    provider.health = { state: 'connection_failed', errorCategory: category }
    setup = chatConnectionSetup(provider, saved)
    assert.equal(setup.verified, false); assert.equal(setup.nextStep, 'recover')
    assert.ok(setup.recovery); assert.doesNotMatch(setup.recovery, /unknown-secret/)
  }
})

test('Connection Center credential saving and model selection never trigger implicit discovery or inference', () => {
  const source = readFileSync(new URL('../src/components/ProviderConnectionCenter.jsx', import.meta.url), 'utf8')
  const saveForm = source.slice(source.indexOf('<form key={selected.id}'), source.indexOf('<div className="cc-actions">'))
  assert.match(saveForm, /api\.saveProvider\(selected.id, body\)/)
  assert.doesNotMatch(saveForm, /api\.(testProvider|verifyProviderInference|chat)\(/)
  assert.match(source, /Test connection contacts your configured provider or local runtime/)
  assert.match(source, /api\.selectModel\(chosenModel, \{ providerId: selected.id, providerRevision: saved\?\.revision \}\)/)
  assert.match(source, /!setup\.active \|\| !setup\.models\.includes\(chosenModel\)/)
  assert.match(source, /initialConnection\?\.connection\?\.baseUrl/ )
  assert.doesNotMatch(source, /Save &amp; test|Save & test|Replace & test/)
})
