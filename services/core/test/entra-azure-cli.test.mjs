import test from 'node:test'
import assert from 'node:assert/strict'
import { EntraAzureCLIAdapter } from '../src/providers/entra-azure-cli.mjs'

const NOW = 1_800_000_000_000
const TOKEN = `eyJ.fixture.${'a'.repeat(32)}`
const TENANT = '11111111-1111-4111-8111-111111111111'
const response = () => ({
  accessToken: TOKEN,
  expiresOnTimestamp: Math.floor(NOW / 1000) + 3600,
  expiresOn: '2027-01-01 00:00:00.000000',
  tenant: TENANT,
  tokenType: 'Bearer',
})

test('Entra Azure CLI invokes the safe Graph token command and returns metadata only', async () => {
  const calls = []
  const adapter = new EntraAzureCLIAdapter({
    now: () => NOW,
    run: async (binary, args, options) => {
      calls.push({ binary, args, options })
      return { stdout: JSON.stringify(response()) }
    },
  })
  const result = await adapter.acquire()
  assert.equal(result.providerId, 'microsoft-entra')
  assert.equal(result.authenticated, true)
  assert.equal(result.source, 'azure_cli_credential_chain')
  assert.equal(result.tenant, TENANT)
  assert.equal(result.expiresAt, NOW + 3600_000)
  assert.equal(result.tokenReturned, false)
  assert.equal(result.qualification, 'credential_source_only')
  assert.equal(JSON.stringify(result).includes(TOKEN), false)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].binary, 'az')
  assert.deepEqual(calls[0].args, [
    'account', 'get-access-token',
    '--resource', 'https://graph.microsoft.com/',
    '--output', 'json',
    '--only-show-errors',
  ])
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.timeout, 8000)
  assert.equal(calls[0].options.env.AZURE_CORE_COLLECT_TELEMETRY, 'false')
})

test('Entra Azure CLI keeps the bearer token internal and exposes only safe token metadata', async () => {
  const adapter = new EntraAzureCLIAdapter({ now: () => NOW, run: async () => ({ stdout: JSON.stringify(response()) }) })
  assert.deepEqual(await adapter.getAccessToken(), { accessToken: TOKEN, expiresAt: NOW + 3600_000, tenant: TENANT })
})

test('Entra Azure CLI rejects invalid JSON, weak tokens and invalid expiry without exposing CLI output', async () => {
  const invalidJson = new EntraAzureCLIAdapter({ run: async () => ({ stdout: 'private CLI error output' }) })
  await assert.rejects(invalidJson.getAccessToken(), (error) => {
    assert.equal(error.code, 'entra_azure_cli_invalid_response')
    assert.equal(error.message.includes('private CLI'), false)
    return true
  })
  const malformed = new EntraAzureCLIAdapter({ run: async () => ({ stdout: JSON.stringify({ ...response(), accessToken: 'short' }) }) })
  await assert.rejects(malformed.getAccessToken(), { code: 'entra_azure_cli_invalid_response' })
  const expired = new EntraAzureCLIAdapter({ now: () => NOW, run: async () => ({ stdout: JSON.stringify({ ...response(), expiresOnTimestamp: Math.floor(NOW / 1000) - 1 }) }) })
  await assert.rejects(expired.getAccessToken(), { code: 'entra_azure_cli_invalid_response' })
})

test('Entra Azure CLI sanitizes acquisition failures and bounds its configuration', async () => {
  const failed = new EntraAzureCLIAdapter({ run: async () => { throw Object.assign(new Error('private cache path'), { stderr: 'token material' }) } })
  await assert.rejects(failed.getAccessToken(), (error) => {
    assert.equal(error.code, 'entra_azure_cli_unavailable')
    assert.equal(error.message.includes('private cache'), false)
    assert.equal(error.message.includes('token material'), false)
    return true
  })
  assert.throws(() => new EntraAzureCLIAdapter({ binary: '' }), /binary/)
  assert.throws(() => new EntraAzureCLIAdapter({ timeoutMs: 100 }), /timeout/)
  assert.throws(() => new EntraAzureCLIAdapter({ run: null }), /runner/)
})


test('Entra Azure CLI accepts the expiresOn date-string compatibility field', async () => {
  const adapter = new EntraAzureCLIAdapter({
    now: () => NOW,
    run: async () => ({ stdout: JSON.stringify({
      accessToken: TOKEN,
      expiresOn: new Date(NOW + 30 * 60_000).toISOString(),
      tenant: TENANT,
    }) }),
  })
  const token = await adapter.getAccessToken()
  assert.deepEqual(token, { accessToken: TOKEN, expiresAt: NOW + 30 * 60_000, tenant: TENANT })
})
