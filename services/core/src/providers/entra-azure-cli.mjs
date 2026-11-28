import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { failure } from '../online/failure.mjs'

const execFileAsync = promisify(execFile)
const TOKEN = /^[A-Za-z0-9._~-]{20,16384}$/
const TENANT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Azure CLI token source for a pre-authenticated user, service principal, or managed identity. */
export class EntraAzureCLIAdapter {
  constructor({ run = execFileAsync, binary = 'az', timeoutMs = 8_000, now = Date.now } = {}) {
    if (typeof run !== 'function') throw new TypeError('Azure CLI runner must be a function.')
    if (typeof binary !== 'string' || !binary.trim() || binary.length > 512) throw new TypeError('Azure CLI binary path is invalid.')
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 15_000) throw new TypeError('Azure CLI timeout must be between 1 and 15 seconds.')
    this.run = run
    this.binary = binary
    this.timeoutMs = timeoutMs
    this.now = now
  }

  async getAccessToken({ resource = 'https://graph.microsoft.com/' } = {}) {
    if (!['https://graph.microsoft.com/', 'https://cognitiveservices.azure.com/'].includes(resource)) throw failure('entra_invalid_resource', 'Unsupported Azure token audience.', 400)
    let result
    try {
      result = await this.run(this.binary, [
        'account', 'get-access-token',
        '--resource', resource,
        '--output', 'json',
        '--only-show-errors',
      ], {
        timeout: this.timeoutMs,
        maxBuffer: 32 * 1024,
        windowsHide: true,
        shell: false,
        env: { ...process.env, AZURE_CORE_ONLY_SHOW_ERRORS: 'true', AZURE_CORE_COLLECT_TELEMETRY: 'false' },
      })
    } catch {
      throw failure('entra_azure_cli_unavailable', 'Azure CLI could not obtain a token for the approved resource. Configure an Azure CLI user, service principal, workload identity, or managed identity login first.', 503)
    }
    const stdout = typeof result === 'string' ? result : result?.stdout
    let parsed
    try { parsed = typeof stdout === 'string' ? JSON.parse(stdout) : null }
    catch { throw failure('entra_azure_cli_invalid_response', 'Azure CLI returned an invalid token response.', 502) }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
        || typeof parsed.accessToken !== 'string' || !TOKEN.test(parsed.accessToken)) {
      throw failure('entra_azure_cli_invalid_response', 'Azure CLI returned an incomplete or malformed token response.', 502)
    }
    const rawExpiry = parsed.expiresOnTimestamp ?? parsed.expires_on ?? parsed.expiresOn
    let expiresAt = NaN
    if (typeof rawExpiry === 'number' && Number.isSafeInteger(rawExpiry)) {
      expiresAt = rawExpiry > 100_000_000_000 ? rawExpiry : rawExpiry * 1000
    } else if (typeof rawExpiry === 'string') {
      expiresAt = /^[0-9]{10}$/.test(rawExpiry) ? Number(rawExpiry) * 1000 : Date.parse(rawExpiry)
    }
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= this.now() || expiresAt > this.now() + 36 * 60 * 60_000) {
      throw failure('entra_azure_cli_invalid_response', 'Azure CLI returned an invalid or expired token lifetime.', 502)
    }
    const tenant = typeof parsed.tenant === 'string' && TENANT.test(parsed.tenant) ? parsed.tenant : null
    return Object.freeze({ accessToken: parsed.accessToken, expiresAt, tenant })
  }

  async acquire() {
    const token = await this.getAccessToken()
    return Object.freeze({
      providerId: 'microsoft-entra',
      authenticated: true,
      source: 'azure_cli_credential_chain',
      tenant: token.tenant,
      expiresAt: token.expiresAt,
      tokenReturned: false,
      qualification: 'credential_source_only',
      checkedAt: new Date(this.now()).toISOString(),
    })
  }
}
