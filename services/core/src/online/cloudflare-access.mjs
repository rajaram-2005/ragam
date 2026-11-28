import { failure } from './failure.mjs'
import { validateCloudflareAccessJWT, validateOIDCJwks } from './oauth2.mjs'

const ACCOUNT_ID = /^[0-9a-f]{32}$/i
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function reject(code, message, status = 400) { throw failure(code, message, status) }

function normaliseTeamDomain(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  let parsed
  try { parsed = new URL(value) } catch { throw new Error('Cloudflare Access team domain must be an HTTPS origin.') }
  if (parsed.protocol !== 'https:' || parsed.origin !== value || parsed.username || parsed.password
      || parsed.pathname !== '/' || parsed.port || parsed.search || parsed.hash
      || !parsed.hostname.endsWith('.cloudflareaccess.com')) {
    throw new Error('Cloudflare Access team domain must be an exact https://<team>.cloudflareaccess.com origin.')
  }
  return parsed.origin
}

/** Cloudflare Access SSO assertions and explicitly confirmed organization-wide session revocation. */
export class CloudflareAccessAuth {
  constructor(app, { teamDomain = null, audience = null, accountId = null, apiToken = null, now = Date.now } = {}) {
    this.app = app
    this.now = now
    this.issuer = normaliseTeamDomain(teamDomain)
    this.audience = typeof audience === 'string' && audience.trim() && audience.length <= 512 ? audience.trim() : null
    if (Boolean(this.issuer) !== Boolean(this.audience)) {
      throw new Error('Cloudflare Access login requires both AETHERIS_CLOUDFLARE_ACCESS_TEAM_DOMAIN and AETHERIS_CLOUDFLARE_ACCESS_AUD.')
    }
    this.jwksUrl = this.issuer ? `${this.issuer}/cdn-cgi/access/certs` : null
    if (accountId !== null && !ACCOUNT_ID.test(accountId)) throw new Error('AETHERIS_CLOUDFLARE_ACCOUNT_ID must be a 32-character hexadecimal account ID.')
    if (Boolean(accountId) !== Boolean(apiToken)) {
      throw new Error('Cloudflare Access session revocation requires both AETHERIS_CLOUDFLARE_ACCOUNT_ID and AETHERIS_CLOUDFLARE_API_TOKEN.')
    }
    if (apiToken !== null && (typeof apiToken !== 'string' || apiToken.length < 20 || apiToken.length > 4096 || /[\x00-\x20\x7f]/.test(apiToken))) {
      throw new Error('AETHERIS_CLOUDFLARE_API_TOKEN is invalid.')
    }
    this.accountId = accountId
    this.apiToken = apiToken
    this.jwks = null
    this.jwksFetchedAt = 0
    this.jwksPending = null
  }

  get enabled() { return Boolean(this.issuer && this.audience) }
  get revocationEnabled() { return Boolean(this.accountId && this.apiToken) }

  async #loadJwks({ force = false } = {}) {
    if (!this.enabled) reject('cloudflare_access_not_configured', 'Cloudflare Access SSO is not configured.', 409)
    if (!force && this.jwks && this.now() - this.jwksFetchedAt < 5 * 60_000) return this.jwks
    if (this.jwksPending) return this.jwksPending
    const task = (async () => {
      const document = await this.app.gateway.request({
        id: 'ollama',
        kind: 'ollama',
        label: 'Cloudflare Access signing keys',
        baseUrl: this.issuer,
        apiKey: null,
      }, '/cdn-cgi/access/certs', { headers: { accept: 'application/json' }, maxResponseBytes: 262_144 })
      const keys = validateOIDCJwks(document)
      this.jwks = keys
      this.jwksFetchedAt = this.now()
      return keys
    })()
    this.jwksPending = task
    try { return await task } finally { if (this.jwksPending === task) this.jwksPending = null }
  }

  async verifyRequest(req) {
    const assertion = req.headers['cf-access-jwt-assertion']
    if (typeof assertion !== 'string' || !assertion || assertion.length > 32768) {
      reject('cloudflare_access_assertion_missing', 'Cloudflare Access did not provide a valid application assertion.', 401)
    }
    let jwks = await this.#loadJwks()
    const options = { issuer: this.issuer, audience: this.audience, now: this.now() }
    try { return validateCloudflareAccessJWT(assertion, { ...options, jwks }) }
    catch (error) {
      if (error?.code !== 'cloudflare_access_signing_key_not_found') throw error
      jwks = await this.#loadJwks({ force: true })
      return validateCloudflareAccessJWT(assertion, { ...options, jwks })
    }
  }

  async login(req) {
    const identity = await this.verifyRequest(req)
    const account = await this.app.accounts.findByEmail(identity.email)
    if (!account) reject('cloudflare_access_account_not_provisioned', 'This Cloudflare Access identity has no pre-provisioned Ragam account. Ask the installation owner to create the account first.', 403)
    if (Number.isSafeInteger(account.lockedUntil) && account.lockedUntil > this.now()) reject('account_locked', 'This Ragam account is temporarily locked. Contact the installation owner.', 423)
    const token = await this.app.createSession(account)
    this.app.ledger.record({
      category: 'authentication',
      action: 'cloudflare_access_login',
      outcome: 'success',
      subject: account.id,
      detail: { provider: 'cloudflare-access', issuer: this.issuer },
    })
    return { token, account }
  }

  async revokeAllUserSessions(email, { confirmAllSessions = false, devices = false } = {}) {
    if (!this.revocationEnabled) reject('cloudflare_access_revocation_not_configured', 'Cloudflare Access admin revocation requires an account ID and an API token with Access: Organizations, Identity Providers, and Groups Write.', 409)
    if (confirmAllSessions !== true) reject('oauth_confirmation_required', 'Explicitly confirm that Cloudflare Access sessions will be revoked across every application for this user.', 403)
    if (typeof email !== 'string' || email.length > 320 || !EMAIL.test(email)) reject('invalid_email', 'Enter a valid account email for Cloudflare Access revocation.')
    const account = await this.app.accounts.findByEmail(email)
    if (!account) reject('account_not_found', 'No pre-provisioned Ragam account matches this email.', 404)
    if (typeof devices !== 'boolean') reject('invalid_arguments', 'Cloudflare Access devices option must be a boolean.')
    const result = await this.app.gateway.request({
      id: 'ollama',
      kind: 'ollama',
      label: 'Cloudflare Access administration',
      baseUrl: 'https://api.cloudflare.com',
      apiKey: null,
    }, `/client/v4/accounts/${this.accountId}/access/organizations/revoke_user`, {
      method: 'POST',
      body: { email: account.email, ...(devices ? { devices: true } : {}) },
      headers: {
        authorization: `Bearer ${this.apiToken}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      maxRequestBytes: 16_384,
      maxResponseBytes: 65_536,
    })
    if (result?.success !== true || result?.result !== true) reject('cloudflare_access_revocation_failed', 'Cloudflare did not confirm Access session revocation.', 502)
    const coreSessionsRevoked = typeof this.app.revokeSessions === 'function' ? await this.app.revokeSessions(account.id) : 0
    this.app.ledger.record({
      category: 'provider',
      action: 'cloudflare_access_revoke_all_sessions',
      outcome: 'success',
      subject: account.id,
      detail: { provider: 'cloudflare-access', scope: 'all_access_applications', devices },
    })
    return {
      removed: true,
      vendorRevocation: 'confirmed_all_access_applications',
      scope: 'all Cloudflare Access applications for this user',
      devicesRevoked: devices,
      coreSessionsRevoked,
    }
  }

  close() { this.jwks = null; this.jwksFetchedAt = 0; this.jwksPending = null; this.apiToken = '' }
}
