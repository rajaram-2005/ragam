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
