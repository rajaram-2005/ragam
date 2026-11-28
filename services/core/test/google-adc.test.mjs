import test from 'node:test'
import assert from 'node:assert/strict'
import { GoogleADCAdapter } from '../src/providers/google-adc.mjs'

const token = `ya29.${'A'.repeat(48)}`

test('Google ADC executes the fixed CLI argument vector without a shell and returns no token in metadata', async () => {
  const calls = []
  const adapter = new GoogleADCAdapter({
    binary: '/opt/google-cloud-sdk/bin/gcloud',
    run: async (file, args, options) => {
      calls.push({ file, args, options })
      return { stdout: `${token}\n`, stderr: '' }
    },
  })
  const result = await adapter.acquire()
  assert.deepEqual(calls[0].args, ['auth', 'application-default', 'print-access-token'])
  assert.equal(calls[0].file, '/opt/google-cloud-sdk/bin/gcloud')
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.timeout, 8000)
  assert.equal(calls[0].options.env.CLOUDSDK_CORE_DISABLE_PROMPTS, '1')
  assert.equal(result.authenticated, true)
  assert.equal(result.source, 'application_default_credentials')
  assert.equal(result.tokenReturned, false)
  assert.equal(result.qualification, 'credential_source_only')
  assert.equal(JSON.stringify(result).includes(token), false)
})

test('Google ADC returns the token only to internal callers and validates its bounded format', async () => {
  const adapter = new GoogleADCAdapter({ run: async () => ({ stdout: `  ${token}  ` }) })
  assert.equal(await adapter.getAccessToken(), token)
  const malformed = new GoogleADCAdapter({ run: async () => ({ stdout: 'error: no credentials' }) })
  await assert.rejects(malformed.getAccessToken(), { code: 'google_adc_invalid_response' })
})

test('Google ADC sanitizes CLI errors and never exposes stderr or credential details', async () => {
  const adapter = new GoogleADCAdapter({ run: async () => { throw Object.assign(new Error('private path and secret'), { stderr: 'sensitive stderr' }) } })
  await assert.rejects(adapter.getAccessToken(), (error) => {
    assert.equal(error.code, 'google_adc_unavailable')
    assert.equal(error.message.includes('private path'), false)
    assert.equal(error.message.includes('sensitive stderr'), false)
    return true
  })
})

test('Google ADC enforces bounded timeout and command configuration', () => {
  assert.throws(() => new GoogleADCAdapter({ timeoutMs: 100 }), /timeout/)
  assert.throws(() => new GoogleADCAdapter({ binary: '' }), /binary/)
  assert.throws(() => new GoogleADCAdapter({ run: null }), /command runner/)
})

test('guarded gateway permits only validated wire-bound identity sources, without requiring a dummy stored key', async () => {
  const { OnlineGateway } = await import('../src/online/gateway.mjs')
  const gateway = new OnlineGateway()
  const adc = { id: 'vertex', kind: 'vertex', authMode: 'google_adc', baseUrl: 'https://aiplatform.googleapis.com', options: { projectId: 'demo-project', location: 'global' }, getAccessToken: async () => token }
  const signal = AbortSignal.abort()
  await assert.rejects(gateway.request(adc, '/v1beta1/publishers/google/models', { signal }), { code: 'cancelled' })
  await assert.rejects(gateway.request({ ...adc, getAccessToken: undefined }, '/models', { signal }), { code: 'provider_not_configured' })
  await assert.rejects(gateway.request({ ...adc, baseUrl: 'https://evil.example.test' }, '/models', { signal }), { code: 'invalid_provider_config' })
  await assert.rejects(gateway.request({ ...adc, id: 'openai', kind: 'openai' }, '/models', { signal }), { code: 'provider_not_configured' })
  const entra = { id: 'azure-openai', kind: 'azure-openai', authMode: 'entra_azure_cli', baseUrl: 'https://example-resource.openai.azure.com', options: { tenantId: '11111111-1111-1111-1111-111111111111' }, getAccessToken: async () => token }
  await assert.rejects(gateway.request(entra, '/openai/v1/models', { signal }), { code: 'cancelled' })
})

test('Vertex ADC sends the acquired bearer token through the real guarded gateway request implementation', async (t) => {
  const https = (await import('node:https')).default
  const { EventEmitter } = await import('node:events')
  const { Readable } = await import('node:stream')
  const { OnlineGateway } = await import('../src/online/gateway.mjs')
  const vertex = await import('../src/providers/wires/vertex.mjs')
  let sent = 0
  t.mock.method(https, 'request', (url, options, onResponse) => {
    sent++
    assert.equal(url.origin, 'https://aiplatform.googleapis.com')
    assert.equal(url.pathname, '/v1beta1/publishers/google/models')
    assert.equal(options.headers.authorization, `Bearer ${token}`)
    assert.equal(typeof options.lookup, 'function') // DNS/SSRF policy remains installed.
    const req = new EventEmitter()
    req.destroy = () => {}
    req.end = () => queueMicrotask(() => {
      const res = Readable.from([JSON.stringify({ publisherModels: [{ name: 'publishers/google/models/gemini-fixture' }] })])
      res.statusCode = 200
      res.headers = { 'content-type': 'application/json' }
      onResponse(res)
    })
    return req
  })
  const gateway = new OnlineGateway()
  const adapter = new GoogleADCAdapter({ run: async () => ({ stdout: token }) })
  const result = await vertex.models(gateway.request.bind(gateway), { id: 'vertex', kind: 'vertex', authMode: 'google_adc', baseUrl: 'https://aiplatform.googleapis.com', options: { projectId: 'demo-project', location: 'global' }, getAccessToken: () => adapter.getAccessToken() })
  assert.deepEqual(result, ['gemini-fixture'])
  assert.equal(sent, 1)
})
