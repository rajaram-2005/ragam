import { createPrivateKey, createSign } from 'node:crypto'
import { failure } from './failure.mjs'

const GITHUB_API_ORIGIN = 'https://api.github.com'

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')

function reject(code, message, status = 400) { throw failure(code, message, status) }
function boundedSecret(value, label, maximum = 8192) {
  if (typeof value !== 'string' || !value || value.length > maximum || [...value].some((character) => { const code = character.codePointAt(0); return code <= 0x1f || code === 0x7f })) {
    reject('github_app_invalid_configuration', `${label} is missing or invalid.`)
  }
  return value
}
function privatePem(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 16_384 || !(/-----BEGIN (?:RSA )?PRIVATE KEY-----/.test(value)) || !(/-----END (?:RSA )?PRIVATE KEY-----/.test(value))) {
    reject('github_app_private_key_invalid', `${label} is missing or invalid.`)
  }
  return value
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
    this.revoking = new Set()
    this.closed = false
    // Parse the key at setup time; the raw private key remains in the process config only.
    githubAppJwt({ appId: this.appId, privateKey: this.privateKey, now })
  }

  async getInstallationToken(installationId, { ownerAccountId, repositories = null, repositoryIds = null, permissions = null } = {}) {
    if (this.closed) reject('github_app_closed', 'GitHub App adapter is closed.', 503)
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
    const prefix = `${ownerAccountId}:${installationId}:`
    if (this.revoking.has(prefix)) reject('github_app_revocation_in_progress', 'GitHub App installation token revocation is in progress.', 409)
    const cacheKey = `${prefix}${JSON.stringify({ repositories, repositoryIds, permissions })}`
    const cached = this.cache.get(cacheKey)
    if (cached && cached.expiresAt > this.now() + 60_000) return { ...cached, cacheHit: true }
    if (this.inFlight.has(cacheKey)) return this.inFlight.get(cacheKey)
    const task = this.#issue(installationId, { repositories, repositoryIds, permissions }).then((result) => {
      if (this.closed) reject('github_app_closed', 'GitHub App adapter closed during token acquisition.', 503)
      this.cache.set(cacheKey, result)
      return { ...result, cacheHit: false }
    }).finally(() => this.inFlight.delete(cacheKey))
    this.inFlight.set(cacheKey, task)
    return task
  }

  async #issue(installationId, filters) {
    if (this.closed) reject('github_app_closed', 'GitHub App adapter is closed.', 503)
    const jwt = githubAppJwt({ appId: this.appId, privateKey: this.privateKey, now: this.now })
    const path = `/app/installations/${installationId}/access_tokens`
    const body = {
      ...(filters.repositories ? { repositories: filters.repositories } : {}),
      ...(filters.repositoryIds ? { repository_ids: filters.repositoryIds } : {}),
      ...(filters.permissions ? { permissions: filters.permissions } : {}),
    }
    const result = await this.gateway.request({
      id: 'ollama', kind: 'ollama', label: 'GitHub App', baseUrl: GITHUB_API_ORIGIN, apiKey: null,
    }, path, {
      method: 'POST',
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

  async revokeInstallationTokens(installationId, ownerAccountId, { confirm = false } = {}) {
    if (this.closed) reject('github_app_closed', 'GitHub App adapter is closed.', 503)
    if (typeof ownerAccountId !== 'string' || !ownerAccountId || !this.installationIds.has(installationId)) {
      reject('github_app_installation_not_allowed', 'GitHub App installation is not allowlisted for this installation.', 403)
    }
    if (confirm !== true) reject('confirmation_required', 'Confirm revocation of all cached GitHub App installation tokens for this owner and installation.', 403)
    const prefix = `${ownerAccountId}:${installationId}:`
    if (this.revoking.has(prefix)) reject('github_app_revocation_in_progress', 'GitHub App installation token revocation is already in progress.', 409)
    this.revoking.add(prefix)
    try {
      const pending = [...this.inFlight.entries()].filter(([key]) => key.startsWith(prefix)).map(([, task]) => task)
      if (pending.length) await Promise.all(pending)
      const entries = [...this.cache.entries()].filter(([key]) => key.startsWith(prefix))
      let revoked = 0
      for (const [key, grant] of entries) {
        if (this.closed) reject('github_app_closed', 'GitHub App adapter is closed.', 503)
        await this.gateway.request({
          id: 'ollama', kind: 'ollama', label: 'GitHub App token revocation', baseUrl: GITHUB_API_ORIGIN, apiKey: null,
        }, '/installation/token', {
          method: 'DELETE',
          headers: {
            authorization: `Bearer ${grant.token}`,
            accept: 'application/vnd.github+json',
            'x-github-api-version': '2026-03-10',
          },
          allowEmpty: true,
          maxResponseBytes: 65_536,
        })
        this.cache.delete(key)
        revoked += 1
      }
      return {
        installationId,
        revoked,
        scope: 'cached installation access tokens for this owner and installation',
        checkedAt: new Date(this.now()).toISOString(),
      }
    } finally {
      this.revoking.delete(prefix)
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

  close() { this.closed = true; this.cache.clear(); this.inFlight.clear(); this.revoking.clear(); this.privateKey = '' }
}
