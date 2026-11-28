import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { failure } from '../online/failure.mjs'

const execFileAsync = promisify(execFile)
const PROFILE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const ACCESS_KEY = /^ASIA[A-Z0-9]{16}$/
const SECRET_KEY = /^[A-Za-z0-9/+=]{32,128}$/
const SESSION_TOKEN = /^[A-Za-z0-9/+=_.-]{20,8192}$/

/**
 * AWS IAM Identity Center bridge for the Bedrock SigV4 wire.
 *
 * The operator configures and signs in to a named AWS CLI SSO profile on the Core host
 * (aws configure sso; aws sso login --profile <name>). Core verifies that the profile
 * has an SSO session declaration, then asks the AWS CLI to export short-lived credentials
 * in the SDK process format. The CLI owns SSO session refresh; Core never runs an interactive
 * login, reads an arbitrary shell command, persists the exported keys or returns them to UI.
 */
export class AWSIdentityCenterAdapter {
  constructor({ run = execFileAsync, binary = 'aws', timeoutMs = 8_000, now = Date.now } = {}) {
    if (typeof run !== 'function') throw new TypeError('AWS CLI runner must be a function.')
    if (typeof binary !== 'string' || !binary.trim() || binary.length > 512) throw new TypeError('AWS CLI binary path is invalid.')
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 15_000) throw new TypeError('AWS CLI timeout must be between 1 and 15 seconds.')
    this.run = run
    this.binary = binary
    this.timeoutMs = timeoutMs
    this.now = now
  }

  validateProfile(profileName) {
    if (typeof profileName !== 'string' || !PROFILE.test(profileName)) {
      throw failure('aws_profile_invalid', 'Choose a named AWS CLI profile using letters, digits, dots, underscores or hyphens.', 400)
    }
    return profileName
  }

  commandEnv() {
    const env = { ...process.env }
    // An inherited key or web-identity setting must not silently replace the selected SSO
    // profile. The explicit --profile is still supplied to every command.
    for (const key of [
      'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN',
      'AWS_SECURITY_TOKEN', 'AWS_PROFILE', 'AWS_DEFAULT_PROFILE',
      'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_ROLE_ARN',
      'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_CONTAINER_CREDENTIALS_FULL_URI',
      'AWS_CONTAINER_AUTHORIZATION_TOKEN', 'AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE',
    ]) delete env[key]
    for (const key of Object.keys(env)) {
      if (key === 'AWS_ENDPOINT_URL' || key.startsWith('AWS_ENDPOINT_URL_')) delete env[key]
    }
    const awsHome = process.env.AETHERIS_AWS_HOME?.trim() || homedir()
    env.HOME = awsHome
    env.AWS_CONFIG_FILE = join(awsHome, '.aws', 'config')
    env.AWS_SHARED_CREDENTIALS_FILE = process.platform === 'win32' ? 'NUL' : '/dev/null'
    env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS = 'true'
    env.AWS_PAGER = ''
    env.AWS_CLI_AUTO_PROMPT = 'off'
    env.AWS_EC2_METADATA_DISABLED = 'true'
    env.AWS_SDK_LOAD_CONFIG = '1'
    return env
  }

  async runCli(args) {
    try {
      return await this.run(this.binary, args, {
        timeout: this.timeoutMs,
        maxBuffer: 32 * 1024,
        windowsHide: true,
        shell: false,
        env: this.commandEnv(),
      })
    } catch {
      throw failure('aws_sso_unavailable', 'The AWS CLI could not use this IAM Identity Center profile. Configure the profile and run aws sso login on the Core host.', 503)
    }
  }

  async assertSsoProfile(profileName) {
    // Modern SSO profiles reference a named sso-session. Older profiles keep
    // sso_start_url directly in the profile. At least one declaration is required.
    const get = async (key) => {
      const result = await this.runCli(['configure', 'get', key, '--profile', profileName]).catch(() => null)
      return typeof result === 'string' ? result.trim() : typeof result?.stdout === 'string' ? result.stdout.trim() : ''
    }
    const modernName = await get('sso_session')
    const legacyUrl = modernName ? '' : await get('sso_start_url')
    if (!modernName && !/^https:\/\//i.test(legacyUrl)) {
      throw failure('aws_sso_profile_required', 'The selected AWS CLI profile is not configured for IAM Identity Center. Use aws configure sso and then aws sso login --profile <name>.', 409)
    }
    const accountId = await get('sso_account_id')
    const roleName = await get('sso_role_name')
    if (!/^[0-9]{12}$/.test(accountId) || !/^[A-Za-z0-9+=,.@_-]{1,64}$/.test(roleName)) {
      throw failure('aws_sso_profile_required', 'The selected profile must include an IAM Identity Center AWS account ID and permission-set role name.', 409)
    }
  }

  async getCredentials(profileName) {
    const profile = this.validateProfile(profileName)
    await this.assertSsoProfile(profile)
    const exported = await this.runCli(['configure', 'export-credentials', '--profile', profile, '--format', 'process'])
    const stdout = typeof exported === 'string' ? exported : exported?.stdout
    let value
    try { value = typeof stdout === 'string' ? JSON.parse(stdout) : null }
    catch { throw failure('aws_sso_invalid_response', 'AWS CLI returned invalid process-format credentials.', 502) }
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.Version !== 1
        || typeof value.AccessKeyId !== 'string' || !ACCESS_KEY.test(value.AccessKeyId)
        || typeof value.SecretAccessKey !== 'string' || !SECRET_KEY.test(value.SecretAccessKey)
        || typeof value.SessionToken !== 'string' || !SESSION_TOKEN.test(value.SessionToken)
        || typeof value.Expiration !== 'string' || !Number.isFinite(Date.parse(value.Expiration))) {
      throw failure('aws_sso_temporary_credentials_required', 'The selected SSO profile did not return valid temporary AWS credentials. Do not use long-lived IAM user keys in this mode.', 409)
    }
    const expiresAt = Date.parse(value.Expiration)
    if (expiresAt <= this.now() || expiresAt > this.now() + 48 * 60 * 60_000) {
      throw failure('aws_sso_credential_expired', 'The AWS CLI profile returned an expired or implausible temporary credential lifetime. Re-authenticate with IAM Identity Center.', 409)
    }
    return Object.freeze({
      accessKeyId: value.AccessKeyId,
      secretAccessKey: value.SecretAccessKey,
      sessionToken: value.SessionToken,
      expiration: new Date(expiresAt).toISOString(),
    })
  }

  async acquire(profileName) {
    const credentials = await this.getCredentials(profileName)
    return Object.freeze({
      providerId: 'bedrock',
      authenticated: true,
      source: 'aws_iam_identity_center_cli_profile',
      profileName,
      expiresAt: credentials.expiration,
      tokenReturned: false,
      qualification: 'credential_source_only',
      checkedAt: new Date(this.now()).toISOString(),
    })
  }
}
