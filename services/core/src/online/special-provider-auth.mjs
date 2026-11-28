import {
  createPrivateKey,
  createSign,
  createPublicKey,
  verify as cryptoVerify,
} from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { validateOIDCJwks } from './oauth2.mjs'
import { failure } from './failure.mjs'

const GOOGLE_TOKEN_ORIGIN = 'https://oauth2.googleapis.com'
const GOOGLE_STS_ORIGIN = 'https://sts.googleapis.com'
const GOOGLE_IMPERSONATION_ORIGIN = 'https://iamcredentials.googleapis.com'
const GOOGLE_METADATA_ORIGIN = 'http://metadata.google.internal'
const GITHUB_API_ORIGIN = 'https://api.github.com'
const MAX_CREDENTIAL_FILE = 1024 * 1024
const DEFAULT_SCOPE = 'https://www.googleapis.com/auth/cloud-platform'

function reject(code, message, status = 400) { throw failure(code, message, status) }
function b64(value) { return Buffer.from(JSON.stringify(value)).toString('base64url') }
function boundedSecret(value, label, maximum = 8192) {
  if (typeof value !== 'string' || !value || value.length > maximum || /[\x00-\x08\x0a-\x1f\x7f]/.test(value)) {
    reject('special_auth_invalid_configuration', `${label} is missing or invalid.`)
  }
  return value
}
function privatePem(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 16_384 || !value.includes('-----BEGIN PRIVATE KEY-----') || !value.includes('-----END PRIVATE KEY-----')) {
    reject('special_auth_invalid_configuration', `${label} is missing or invalid.`)
  }
  return value
}
function googleScopes(value = [DEFAULT_SCOPE]) {
  if (!Array.isArray(value) || !value.length || value.length > 32) reject('google_adc_invalid_scopes', 'Google ADC requires a bounded non-empty scope list.')
  const scopes = [...new Set(value)]
  if (scopes.some((scope) => typeof scope !== 'string' || scope.length > 512 || !/^https:\/\/[A-Za-z0-9.-]+\//.test(scope))) {
    reject('google_adc_invalid_scopes', 'Google ADC scopes must be explicit HTTPS API scopes.')
  }
  return scopes.sort()
}
function tokenLifetime(response, label, now = Date.now) {
  if (!response || typeof response !== 'object' || typeof response.access_token !== 'string'
      || !response.access_token || response.access_token.length > 16384
      || (response.token_type && response.token_type.toLowerCase() !== 'bearer')
      || !Number.isSafeInteger(response.expires_in) || response.expires_in < 1 || response.expires_in > 86400) {
    reject('special_auth_invalid_token_response', `${label} returned an invalid access token response.`, 502)
  }
  return { accessToken: response.access_token, expiresAt: now() + response.expires_in * 1000 }
}

export class GoogleADCAdapter {
  constructor({ gateway, env = process.env, now = Date.now, metadataEnabled = true } = {}) {
    if (!gateway || typeof gateway.request !== 'function') throw new TypeError('GoogleADCAdapter requires the guarded Core gateway.')
    this.gateway = gateway
    this.env = env
    this.now = now
    this.metadataEnabled = metadataEnabled
    this.cache = new Map()
    this.inFlight = new Map()
  }

  credentialPath() {
    const configured = this.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
    if (configured) return { path: resolve(configured), source: 'google_application_credentials' }
    const wellKnown = process.platform === 'win32'
      ? (this.env.APPDATA ? join(this.env.APPDATA, 'gcloud', 'application_default_credentials.json') : null)
      : join(this.env.HOME || homedir(), '.config', 'gcloud', 'application_default_credentials.json')
    if (wellKnown && existsSync(wellKnown)) return { path: resolve(wellKnown), source: 'gcloud_adc_file' }
    return null
  }

  async status() {
    const file = this.credentialPath()
    if (file) return { configured: true, source: file.source, qualification: 'not_probed' }
    return { configured: this.metadataEnabled, source: this.metadataEnabled ? 'attached_service_account_metadata' : 'not_configured', qualification: 'not_probed' }
  }

  readCredentialFile(path) {
    let stat
    try { stat = statSync(path) } catch { reject('google_adc_credential_file_unavailable', 'Configured Google ADC credential file is unavailable.', 409) }
    if (!stat.isFile() || stat.size < 2 || stat.size > MAX_CREDENTIAL_FILE) reject('google_adc_credential_file_invalid', 'Configured Google ADC credential file is invalid or oversized.')
    let raw
    try { raw = JSON.parse(readFileSync(path, 'utf8')) }
    catch { reject('google_adc_credential_file_invalid', 'Configured Google ADC credential file is not valid JSON.') }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('google_adc_credential_file_invalid', 'Configured Google ADC credential file must contain a JSON object.')
    return raw
  }

  async request(origin, path, { body, headers = {}, method, contentType, trustEndpoint = false } = {}) {
    return this.gateway.request({
      id: 'ollama', kind: 'ollama', label: 'Google ADC', baseUrl: origin, apiKey: null,
    }, path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      ...(body !== undefined ? { body } : {}),
      headers: { accept: 'application/json', ...headers },
      ...(contentType ? { contentType } : {}),
      trustEndpoint,
      maxRequestBytes: 65_536,
      maxResponseBytes: 262_144,
    })
  }

  async getAccessToken(scopes = [DEFAULT_SCOPE]) {
    scopes = googleScopes(scopes)
    const cacheKey = scopes.join(' ')
    const cached = this.cache.get(cacheKey)
    if (cached && cached.expiresAt > this.now() + 60_000) return { ...cached, source: cached.source }
    if (this.inFlight.has(cacheKey)) return this.inFlight.get(cacheKey)
    const task = this.#acquire(scopes).then((result) => {
      this.cache.set(cacheKey, result)
      return { ...result }
    }).finally(() => this.inFlight.delete(cacheKey))
    this.inFlight.set(cacheKey, task)
    return task
  }

  async #acquire(scopes) {
    const file = this.credentialPath()
    if (file) {
      const credential = this.readCredentialFile(file.path)
      let result
      if (credential.type === 'service_account') result = await this.#serviceAccount(credential, scopes)
      else if (credential.type === 'authorized_user') result = await this.#authorizedUser(credential)
      else if (credential.type === 'external_account') result = await this.#externalAccount(credential, scopes)
      else reject('google_adc_credential_type_unsupported', 'This Google ADC credential type is not supported by the zero-dependency Core adapter.', 409)
      return { ...result, source: file.source }
    }
    if (this.metadataEnabled) return { ...await this.#metadata(scopes), source: 'attached_service_account_metadata' }
    reject('google_adc_not_configured', 'No supported Google ADC source was found.', 409)
  }

  async #serviceAccount(credential, scopes) {
    const email = boundedSecret(credential.client_email, 'Google service-account email', 512)
    const privateKey = privatePem(credential.private_key, 'Google service-account private key')
    let key
    try { key = createPrivateKey(privateKey) } catch { reject('google_adc_private_key_invalid', 'Google service-account private key is invalid.') }
    if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) reject('google_adc_private_key_invalid', 'Google service-account key must be RSA 2048-bit or stronger.')
    const now = Math.floor(this.now() / 1000)
    const header = b64({ alg: 'RS256', typ: 'JWT' })
    const payload = b64({ iss: email, scope: scopes.join(' '), aud: `${GOOGLE_TOKEN_ORIGIN}/token`, iat: now, exp: now + 3600 })
    const signingInput = `${header}.${payload}`
    const signer = createSign('RSA-SHA256')
    signer.update(signingInput); signer.end()
    const assertion = `${signingInput}.${signer.sign(key).toString('base64url')}`
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString()
    return { ...tokenLifetime(await this.request(GOOGLE_TOKEN_ORIGIN, '/token', { body, contentType: 'application/x-www-form-urlencoded' }), 'Google OAuth token endpoint', this.now), source: 'service_account' }
  }

  async #authorizedUser(credential) {
    const tokenUri = credential.token_uri ?? `${GOOGLE_TOKEN_ORIGIN}/token`
    if (tokenUri !== `${GOOGLE_TOKEN_ORIGIN}/token`) reject('google_adc_endpoint_blocked', 'Google authorized-user token endpoint is not the pinned Google OAuth endpoint.', 403)
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: boundedSecret(credential.client_id, 'Google OAuth client ID', 512),
      client_secret: boundedSecret(credential.client_secret, 'Google OAuth client secret', 4096),
      refresh_token: boundedSecret(credential.refresh_token, 'Google OAuth refresh token', 8192),
    }).toString()
    return { ...tokenLifetime(await this.request(GOOGLE_TOKEN_ORIGIN, '/token', { body, contentType: 'application/x-www-form-urlencoded' }), 'Google OAuth refresh', this.now), source: 'authorized_user' }
  }

  async #externalAccount(credential, scopes) {
    if (credential.token_url !== `${GOOGLE_STS_ORIGIN}/v1/token` || typeof credential.audience !== 'string'
        || !credential.audience.startsWith('//iam.googleapis.com/projects/')) {
      reject('google_adc_wif_invalid', 'Google Workload Identity Federation audience or STS endpoint is invalid.')
    }
    if (!['urn:ietf:params:oauth:token-type:jwt', 'urn:ietf:params:oauth:token-type:access_token'].includes(credential.subject_token_type)) {
      reject('google_adc_wif_invalid', 'Google Workload Identity Federation subject-token type is unsupported.')
    }
    const source = credential.credential_source
    if (!source || typeof source.file !== 'string' || source.url || source.executable || source.environment_id) {
      reject('google_adc_wif_invalid', 'Only file-sourced Google workload identity subject tokens are accepted; URL/executable credential sources are disabled.')
    }
    const subjectPath = resolve(source.file)
    const stat = statSync(subjectPath)
    if (!stat.isFile() || stat.size < 2 || stat.size > 65_536) reject('google_adc_wif_invalid', 'Google workload identity subject-token file is invalid or oversized.')
    let subjectToken = readFileSync(subjectPath, 'utf8').trim()
    if (source.format?.type === 'json') {
      try {
        const parsed = JSON.parse(subjectToken)
        subjectToken = parsed[source.format.subject_token_field_name ?? 'id_token']
      } catch { reject('google_adc_wif_invalid', 'Google workload identity subject-token file is invalid JSON.') }
    } else if (source.format?.type && source.format.type !== 'text') {
      reject('google_adc_wif_invalid', 'Google workload identity file format is unsupported.')
    }
    subjectToken = boundedSecret(subjectToken, 'Google workload identity subject token', 16_384)
    const stsBody = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      audience: credential.audience,
      requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      scope: scopes.join(' '),
      subject_token_type: credential.subject_token_type,
      subject_token: subjectToken,
    }).toString()
    const federated = tokenLifetime(await this.request(GOOGLE_STS_ORIGIN, '/v1/token', {
      body: stsBody, contentType: 'application/x-www-form-urlencoded',
    }), 'Google Security Token Service', this.now)
    if (!credential.service_account_impersonation_url) return { ...federated, source: 'workload_identity_federation' }
    let impersonation
    try { impersonation = new URL(credential.service_account_impersonation_url) } catch { reject('google_adc_wif_invalid', 'Google service-account impersonation URL is invalid.') }
    if (impersonation.origin !== GOOGLE_IMPERSONATION_ORIGIN || impersonation.username || impersonation.password || impersonation.search || impersonation.hash
        || !/^\/v1\/projects\/[-A-Za-z0-9_.]+\/serviceAccounts\/[^/]+:generateAccessToken$/.test(impersonation.pathname)) {
      reject('google_adc_wif_invalid', 'Google service-account impersonation endpoint is not an approved IAM Credentials endpoint.')
    }
    const generated = await this.request(GOOGLE_IMPERSONATION_ORIGIN, `${impersonation.pathname}`, {
      body: { scope: scopes, lifetime: '3600s' },
      headers: { authorization: `Bearer ${federated.accessToken}` },
    })
    if (typeof generated?.accessToken !== 'string' || typeof generated?.expireTime !== 'string' || !Number.isFinite(Date.parse(generated.expireTime))) {
      reject('google_adc_invalid_token_response', 'Google IAM Credentials returned an invalid impersonated token.', 502)
    }
    return { accessToken: generated.accessToken, expiresAt: Date.parse(generated.expireTime), source: 'workload_identity_impersonation' }
  }

  async #metadata(scopes) {
    const query = new URLSearchParams({ scopes: scopes.join(' ') })
    const result = await this.request(GOOGLE_METADATA_ORIGIN, `/computeMetadata/v1/instance/service-accounts/default/token?${query}`, {
      headers: { 'metadata-flavor': 'Google' },
      trustEndpoint: true,
    })
    return tokenLifetime(result, 'Google metadata server', this.now)
  }
}

export function githubAppJwt({ appId, privateKey, now = Date.now }) {
  const issuer = boundedSecret(String(appId ?? ''), 'GitHub App ID', 128)
  if (!/^[0-9]{1,20}$/.test(issuer)) reject('github_app_invalid_configuration', 'GitHub App ID must be a positive integer.')
  let key
  try { key = createPrivateKey(privateKey) } catch { reject('github_app_private_key_invalid', 'GitHub App private key is invalid.') }
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) reject('github_app_private_key_invalid', 'GitHub App private key must be RSA 2048-bit or stronger.')
  const issuedAt = Math.floor(now() / 1000) - 60
  const header = b64({ alg: 'RS256', typ: 'JWT' })
  const payload = b64({ iat: issuedAt, exp: issuedAt + 600, iss: issuer })
  const input = `${header}.${payload}`
  const signer = createSign('RSA-SHA256')
  signer.update(input); signer.end()
  return `${input}.${signer.sign(key).toString('base64url')}`
}

/** GitHub App auth is intentionally distinct from user-authorized GitHub OAuth. */
export class GitHubAppAdapter {
  constructor({ gateway, appId, privateKey, installationIds = [], now = Date.now }) {
    if (!gateway || typeof gateway.request !== 'function') throw new TypeError('GitHubAppAdapter requires the guarded Core gateway.')
    if (!Array.isArray(installationIds) || !installationIds.length || installationIds.length > 1000
        || installationIds.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
      reject('github_app_invalid_configuration', 'GitHub App must have an explicit list of allowed installation IDs.')
    }
    this.gateway = gateway
    this.appId = String(appId)
    this.privateKey = privatePem(privateKey, 'GitHub App private key')
    this.installationIds = new Set(installationIds)
    this.now = now
    this.cache = new Map()
    this.inFlight = new Map()
    // Parse the key at setup time; the raw private key remains in the process config only.
    githubAppJwt({ appId: this.appId, privateKey: this.privateKey, now })
  }

  async getInstallationToken(installationId, { ownerAccountId, repositories = null, repositoryIds = null, permissions = null } = {}) {
    if (typeof ownerAccountId !== 'string' || !ownerAccountId || !this.installationIds.has(installationId)) {
      reject('github_app_installation_not_allowed', 'GitHub App installation is not allowlisted for this installation.', 403)
    }
    if (repositories !== null && (!Array.isArray(repositories) || repositories.length > 500 || repositories.some((repo) => typeof repo !== 'string' || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)))) {
      reject('github_app_invalid_repository_filter', 'GitHub App repository restriction is invalid.')
    }
    if (repositoryIds !== null && (!Array.isArray(repositoryIds) || repositoryIds.length > 500 || repositoryIds.some((id) => !Number.isSafeInteger(id) || id <= 0))) {
      reject('github_app_invalid_repository_filter', 'GitHub App repository ID restriction is invalid.')
    }
    if (repositories && repositoryIds) reject('github_app_invalid_repository_filter', 'Choose repository names or repository IDs, not both.')
    if (permissions !== null && (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)
        || Object.entries(permissions).length > 100
        || Object.entries(permissions).some(([key, value]) => !/^[a-z_]{1,64}$/.test(key) || !['read', 'write'].includes(value)))) {
      reject('github_app_invalid_permissions', 'GitHub App permissions must be explicit read/write restrictions.')
    }
    const cacheKey = `${ownerAccountId}:${installationId}:${JSON.stringify({ repositories, repositoryIds, permissions })}`
    const cached = this.cache.get(cacheKey)
    if (cached && cached.expiresAt > this.now() + 60_000) return { ...cached, cacheHit: true }
    if (this.inFlight.has(cacheKey)) return this.inFlight.get(cacheKey)
    const task = this.#issue(installationId, { repositories, repositoryIds, permissions }).then((result) => {
      this.cache.set(cacheKey, result)
      return { ...result, cacheHit: false }
    }).finally(() => this.inFlight.delete(cacheKey))
    this.inFlight.set(cacheKey, task)
    return task
  }

  async #issue(installationId, filters) {
    const jwt = githubAppJwt({ appId: this.appId, privateKey: this.privateKey, now: this.now })
    const path = `/app/installations/${installationId}/access_tokens`
    const body = Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== null))
    const result = await this.gateway.request({
      id: 'ollama', kind: 'ollama', label: 'GitHub App', baseUrl: GITHUB_API_ORIGIN, apiKey: null,
    }, path, {
      body,
      headers: {
        authorization: `Bearer ${jwt}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2026-03-10',
      },
      maxResponseBytes: 262_144,
    })
    if (!result || typeof result.token !== 'string' || !result.token || result.token.length > 8192
        || typeof result.expires_at !== 'string' || !Number.isFinite(Date.parse(result.expires_at))
        || Date.parse(result.expires_at) <= this.now() || Date.parse(result.expires_at) > this.now() + 2 * 60 * 60_000) {
      reject('github_app_invalid_token_response', 'GitHub returned an invalid installation token response.', 502)
    }
    return {
      token: result.token,
      expiresAt: Date.parse(result.expires_at),
      installationId,
      permissions: result.permissions && typeof result.permissions === 'object' ? { ...result.permissions } : {},
      repositorySelection: typeof result.repository_selection === 'string' ? result.repository_selection : null,
    }
  }

  async probe(installationId, ownerAccountId) {
    const grant = await this.getInstallationToken(installationId, { ownerAccountId })
    const result = await this.gateway.request({
      id: 'ollama', kind: 'ollama', label: 'GitHub App installation', baseUrl: GITHUB_API_ORIGIN, apiKey: null,
    }, '/installation/repositories', {
      headers: {
        authorization: `Bearer ${grant.token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2026-03-10',
      },
      maxResponseBytes: 262_144,
    })
    if (!Number.isSafeInteger(result?.total_count) || result.total_count < 0 || !Array.isArray(result.repositories) || result.repositories.length > 500) {
      reject('github_app_probe_invalid_response', 'GitHub returned an invalid installation repository response.', 502)
    }
    return { installationId, authenticated: true, repositoryCount: result.total_count, expiresAt: grant.expiresAt, checkedAt: new Date(this.now()).toISOString() }
  }
}

function jwtParts(token) {
  if (typeof token !== 'string' || token.length > 32_768) reject('cloudflare_access_invalid_token', 'Cloudflare Access token is missing or oversized.', 401)
  const parts = token.split('.')
  if (parts.length !== 3) reject('cloudflare_access_invalid_token', 'Cloudflare Access token is malformed.', 401)
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object' || Array.isArray(claims)) throw Error()
    return { parts, header, claims }
  } catch { reject('cloudflare_access_invalid_token', 'Cloudflare Access token is malformed.', 401) }
}

export function cloudflareServiceTokenHeaders(clientId, clientSecret) {
  clientId = boundedSecret(clientId, 'Cloudflare Access service token client ID', 4096)
  clientSecret = boundedSecret(clientSecret, 'Cloudflare Access service token client secret', 4096)
  return Object.freeze({ 'cf-access-client-id': clientId, 'cf-access-client-secret': clientSecret })
}

/** Validates the Cloudflare Access application JWT, not merely the presence of its header. */
export class CloudflareAccessAdapter {
  constructor({ gateway, teamDomain, audience, now = Date.now }) {
    if (!gateway || typeof gateway.request !== 'function') throw new TypeError('CloudflareAccessAdapter requires the guarded Core gateway.')
    let domain
    try { domain = new URL(teamDomain) } catch { reject('cloudflare_access_invalid_configuration', 'Cloudflare team domain is invalid.') }
    if (domain.protocol !== 'https:' || domain.username || domain.password || domain.pathname !== '/'
        || domain.search || domain.hash || !/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(domain.hostname)) {
      reject('cloudflare_access_invalid_configuration', 'Cloudflare Access team domain must be an exact https://<team>.cloudflareaccess.com origin.')
    }
    this.gateway = gateway
    this.teamDomain = domain.origin
    this.audience = boundedSecret(audience, 'Cloudflare Access application audience', 512)
    this.now = now
    this.jwks = null
    this.jwksFetchedAt = 0
    this.inFlight = null
  }

  async #loadJwks(force = false) {
    if (!force && this.jwks && this.jwksFetchedAt > this.now() - 5 * 60_000) return this.jwks
    if (this.inFlight) return this.inFlight
    const task = this.gateway.request({
      id: 'ollama', kind: 'ollama', label: 'Cloudflare Access JWKS', baseUrl: this.teamDomain, apiKey: null,
    }, '/cdn-cgi/access/certs', { method: 'GET', maxResponseBytes: 262_144 })
      .then((response) => {
        this.jwks = validateOIDCJwks(response)
        this.jwksFetchedAt = this.now()
        return this.jwks
      })
      .finally(() => { this.inFlight = null })
    this.inFlight = task
    return task
  }

  async validate(token) {
    let { parts, header, claims } = jwtParts(token)
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid
        || header.jku || header.x5u || header.jwk || header.x5c || header.crit) {
      reject('cloudflare_access_invalid_header', 'Cloudflare Access token uses an unsupported or external-key header.', 401)
    }
    let jwks = await this.#loadJwks()
    let keys = jwks.keys.filter((key) => key.kid === header.kid && key.kty === 'RSA')
    if (keys.length !== 1) {
      jwks = await this.#loadJwks(true)
      keys = jwks.keys.filter((key) => key.kid === header.kid && key.kty === 'RSA')
    }
    if (keys.length !== 1) reject('cloudflare_access_signing_key_not_found', 'Cloudflare Access signing key could not be resolved.', 401)
    let valid = false
    try {
      const key = createPublicKey({ key: keys[0], format: 'jwk' })
      valid = cryptoVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))
    } catch { valid = false }
    if (!valid) reject('cloudflare_access_invalid_signature', 'Cloudflare Access token signature verification failed.', 401)
    const now = Math.floor(this.now() / 1000)
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
    if (claims.iss !== this.teamDomain || !audience.includes(this.audience) || !Number.isSafeInteger(claims.exp)
        || claims.exp <= now || (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > now + 120))
        || (claims.iat !== undefined && (!Number.isSafeInteger(claims.iat) || claims.iat > now + 120))
        || typeof claims.sub !== 'string' || !claims.sub) {
      reject('cloudflare_access_invalid_claims', 'Cloudflare Access token issuer, audience, subject or time claims are invalid.', 401)
    }
    return { valid: true, expiresAt: claims.exp * 1000, checkedAt: new Date(this.now()).toISOString() }
  }

  clearCache() { this.jwks = null; this.jwksFetchedAt = 0 }
}
