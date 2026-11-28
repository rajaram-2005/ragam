import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { failure } from '../online/failure.mjs'

const execFileAsync = promisify(execFile)
const TOKEN = /^[A-Za-z0-9._~-]{20,8192}$/

/**
 * Google Application Default Credentials bridge.
 *
 * gcloud owns credential acquisition, refresh and workload-identity federation. Ragam invokes
 * the CLI without a shell, bounds execution/output, and never persists or returns the token.
 * ADC scopes are configured at the credential source (for example, during ADC login).
 */
export class GoogleADCAdapter {
  constructor({ run = execFileAsync, binary = 'gcloud', timeoutMs = 8_000 } = {}) {
    if (typeof run !== 'function') throw new TypeError('Google ADC command runner must be a function.')
    if (typeof binary !== 'string' || !binary.trim() || binary.length > 512) throw new TypeError('Google Cloud CLI binary path is invalid.')
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 15_000) throw new TypeError('Google ADC timeout must be between 1 and 15 seconds.')
    this.run = run
    this.binary = binary
    this.timeoutMs = timeoutMs
  }

  async getAccessToken() {
    let result
    try {
      result = await this.run(this.binary, ['auth', 'application-default', 'print-access-token'], {
        timeout: this.timeoutMs,
        maxBuffer: 16 * 1024,
        windowsHide: true,
        shell: false,
        env: { ...process.env, CLOUDSDK_CORE_DISABLE_PROMPTS: '1' },
      })
    } catch {
      throw failure('google_adc_unavailable', 'Google ADC could not obtain a token. Install the Google Cloud CLI and configure Application Default Credentials or workload identity.', 503)
    }
    const stdout = typeof result === 'string' ? result : result?.stdout
    const token = typeof stdout === 'string' ? stdout.trim() : ''
    if (!TOKEN.test(token)) throw failure('google_adc_invalid_response', 'Google ADC returned an empty or malformed access token.', 502)
    return token
  }

  async acquire() {
    await this.getAccessToken()
    return Object.freeze({
      providerId: 'google',
      authenticated: true,
      source: 'application_default_credentials',
      tokenReturned: false,
      scopeManagement: 'configured_at_adc_source',
      qualification: 'credential_source_only',
      checkedAt: new Date().toISOString(),
    })
  }
}
