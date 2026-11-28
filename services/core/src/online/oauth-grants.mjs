import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { failure } from './failure.mjs'
import { createOAuthRefreshRequest, normalizeOAuthScopes, validateOAuthTokenResponse } from './oauth2.mjs'

const PROVIDER_ID = /^[a-z][a-z0-9-]{0,63}$/
const OWNER_ID = /^[A-Za-z0-9._:-]{1,128}$/
const MAX_GRANTS_PER_PROVIDER = 20
const MAX_GRANTS_PER_INSTALLATION = 1000

function invalid(code, message, status = 400) { throw failure(code, message, status) }
function accountLabel(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\x00-\x1f\x7f]/.test(value)) {
    invalid('oauth_invalid_account_label', 'OAuth account label must be 1–80 printable characters.')
  }
  return value.trim()
}
function publicGrant(record) {
  return {
    id: record.id,
    providerId: record.providerId,
    accountLabel: record.accountLabel,
    issuer: record.issuer,
    scopes: [...record.scopes],
    expiresAt: record.expiresAt,
    refreshExpiresAt: record.refreshExpiresAt,
    hasRefreshToken: record.hasRefreshToken,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}
function validateTokens(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || typeof value.accessToken !== 'string' || !value.accessToken || value.accessToken.length > 16384
      || value.tokenType !== 'Bearer'
      || (value.refreshToken !== null && value.refreshToken !== undefined && (typeof value.refreshToken !== 'string' || !value.refreshToken || value.refreshToken.length > 32768))) {
    invalid('oauth_invalid_token_set', 'OAuth token set is invalid.')
  }
  const expiresAt = value.expiresAt === null || value.expiresAt === undefined
    ? null : Number.isSafeInteger(value.expiresAt) && value.expiresAt > 0 ? value.expiresAt : invalid('oauth_invalid_token_set', 'OAuth token expiry is invalid.')
  const refreshExpiresAt = value.refreshExpiresAt === null || value.refreshExpiresAt === undefined
    ? null : Number.isSafeInteger(value.refreshExpiresAt) && value.refreshExpiresAt > 0 ? value.refreshExpiresAt : invalid('oauth_invalid_token_set', 'OAuth refresh-token expiry is invalid.')
  return {
    accessToken: value.accessToken,
    tokenType: 'Bearer',
    refreshToken: value.refreshToken ?? null,
    expiresAt,
    refreshExpiresAt,
  }
}

/** Encrypted OAuth grant records, separate from inference-provider connections. */
export class OAuthGrantStore {
  constructor({ dir, vault }) {
    if (!vault || typeof vault.seal !== 'function' || typeof vault.unseal !== 'function') throw new TypeError('OAuthGrantStore requires the encrypted provider vault.')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.file = join(dir, 'oauth-grants.json')
    this.vault = vault
    const raw = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : null
    if (raw && raw.schema !== 1) throw failure('oauth_grant_schema_unsupported', 'OAuth grant store schema is unsupported.', 500)
    if (raw && (!raw.grants || typeof raw.grants !== 'object' || Array.isArray(raw.grants))) invalid('oauth_grant_store_corrupt', 'OAuth grant store records are malformed.', 500)
    const grants = {}
    for (const [id, record] of Object.entries(raw?.grants ?? {})) {
      if (!/^[0-9a-f-]{36}$/i.test(id) || !record || record.id !== id
          || !PROVIDER_ID.test(record.providerId ?? '') || !OWNER_ID.test(record.ownerAccountId ?? '')
          || !record.sealedTokens || typeof record.sealedTokens !== 'object' || Array.isArray(record.sealedTokens)) invalid('oauth_grant_store_corrupt', 'OAuth grant store contains an invalid record.', 500)
      grants[id] = {
        id,
        providerId: record.providerId,
        ownerAccountId: record.ownerAccountId,
        accountLabel: accountLabel(record.accountLabel ?? 'Account'),
        issuer: typeof record.issuer === 'string' ? record.issuer : null,
        scopes: normalizeOAuthScopes(record.scopes ?? []),
        expiresAt: Number.isSafeInteger(record.expiresAt) && record.expiresAt > 0 ? record.expiresAt : null,
        refreshExpiresAt: Number.isSafeInteger(record.refreshExpiresAt) && record.refreshExpiresAt > 0 ? record.refreshExpiresAt : null,
        hasRefreshToken: record.hasRefreshToken === true,
        sealedTokens: record.sealedTokens,
        createdAt: typeof record.createdAt === 'string' ? record.createdAt : new Date().toISOString(),
        updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : new Date().toISOString(),
      }
    }
    this.data = { schema: 1, revision: Number.isSafeInteger(raw?.revision) ? raw.revision : 0, grants }
    if (raw === null || Object.keys(raw.grants ?? {}).length !== Object.keys(grants).length) this.#persist()
    if (existsSync(this.file)) chmodSync(this.file, 0o600)
  }

  get revision() { return this.data.revision }

  #persist() {
    const temporary = `${this.file}.${randomBytes(8).toString('hex')}.tmp`
    writeFileSync(temporary, JSON.stringify(this.data), { mode: 0o600, flag: 'wx' })
    renameSync(temporary, this.file)
    chmodSync(this.file, 0o600)
  }

  #record(id, ownerAccountId) {
    if (typeof id !== 'string' || !Object.hasOwn(this.data.grants, id)) return null
    const record = this.data.grants[id]
    return record.ownerAccountId === ownerAccountId ? record : null
  }

  save({ providerId, ownerAccountId, accountLabel: label = 'Account', issuer = null, scopes = [], tokens }) {
    if (!PROVIDER_ID.test(providerId ?? '') || !OWNER_ID.test(ownerAccountId ?? '')) invalid('oauth_invalid_grant', 'OAuth provider or account identity is invalid.')
    if (issuer !== null) {
      let parsed
      try { parsed = new URL(issuer) } catch { invalid('oauth_invalid_grant', 'OAuth issuer is invalid.') }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.href !== issuer && parsed.origin !== issuer) invalid('oauth_invalid_grant', 'OAuth issuer must be a canonical HTTPS URL.')
    }
    const ownerGrants = Object.values(this.data.grants).filter((entry) => entry.ownerAccountId === ownerAccountId)
    if (ownerGrants.length >= MAX_GRANTS_PER_INSTALLATION || ownerGrants.filter((entry) => entry.providerId === providerId).length >= MAX_GRANTS_PER_PROVIDER) {
      invalid('oauth_grant_capacity', 'This installation has reached its OAuth account limit for this owner or provider.', 429)
    }
    const normalizedTokens = validateTokens(tokens)
    const now = new Date().toISOString()
    const id = randomUUID()
    const record = {
      id, providerId, ownerAccountId, accountLabel: accountLabel(label), issuer,
      scopes: normalizeOAuthScopes(scopes), expiresAt: normalizedTokens.expiresAt,
      refreshExpiresAt: normalizedTokens.refreshExpiresAt,
      hasRefreshToken: Boolean(normalizedTokens.refreshToken),
      sealedTokens: this.vault.seal(JSON.stringify(normalizedTokens)),
      createdAt: now, updatedAt: now,
    }
    this.data.grants[id] = record
    this.data.revision += 1
    this.#persist()
    return publicGrant(record)
  }

  list(providerId, ownerAccountId) {
    return Object.values(this.data.grants)
      .filter((record) => record.ownerAccountId === ownerAccountId && (!providerId || record.providerId === providerId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(publicGrant)
  }

  tokens(id, ownerAccountId) {
    const record = this.#record(id, ownerAccountId)
    if (!record) invalid('oauth_grant_not_found', 'No such OAuth grant for this account.', 404)
    try { return validateTokens(JSON.parse(this.vault.unseal(record.sealedTokens))) }
    catch (error) {
      if (error?.code) throw error
      invalid('oauth_grant_corrupt', 'OAuth grant could not be decrypted.', 500)
    }
  }

  replaceTokens(id, ownerAccountId, tokens, scopes = undefined) {
    const record = this.#record(id, ownerAccountId)
    if (!record) invalid('oauth_grant_not_found', 'No such OAuth grant for this account.', 404)
    const normalizedTokens = validateTokens(tokens)
    const nextScopes = scopes === undefined ? record.scopes : normalizeOAuthScopes(scopes)
    if (nextScopes.some((scope) => !record.scopes.includes(scope))) invalid('oauth_scope_escalation', 'OAuth token replacement cannot broaden an existing grant; authorize a new grant for additional scopes.', 409)
    const sealedTokens = this.vault.seal(JSON.stringify(normalizedTokens))
    record.sealedTokens = sealedTokens
    record.expiresAt = normalizedTokens.expiresAt
    record.refreshExpiresAt = normalizedTokens.refreshExpiresAt
    record.hasRefreshToken = Boolean(normalizedTokens.refreshToken)
    record.scopes = nextScopes
    record.updatedAt = new Date().toISOString()
    this.data.revision += 1
    this.#persist()
    return publicGrant(record)
  }

  remove(id, ownerAccountId) {
    const record = this.#record(id, ownerAccountId)
    if (!record) invalid('oauth_grant_not_found', 'No such OAuth grant for this account.', 404)
    const result = publicGrant(record)
    delete this.data.grants[id]
    this.data.revision += 1
    this.#persist()
    return result
  }
}
/** Refresh-token rotation with per-grant single-flight and exact scope preservation. */
export class OAuthTokenManager {
  constructor({ grants, providers, request, now = Date.now, refreshWindowMs = 60_000 }) {
    if (!grants || typeof grants.list !== 'function' || typeof grants.tokens !== 'function' || typeof grants.replaceTokens !== 'function') throw new TypeError('OAuthTokenManager requires an OAuthGrantStore.')
    if (!providers || typeof providers !== 'object' || typeof request !== 'function') throw new TypeError('OAuthTokenManager requires provider clients and a guarded request function.')
    this.grants = grants
    this.providers = providers
    this.request = request
    this.now = now
    this.refreshWindowMs = refreshWindowMs
    this.inFlight = new Map()
    this.generations = new Map()
  }

  // Mark only pending work; ordinary revocation must not grow an unbounded tombstone map.
  invalidate(grantId) {
    if (this.inFlight.has(grantId)) this.generations.set(grantId, (this.generations.get(grantId) ?? 0) + 1)
  }

  async accessToken(grantId, ownerAccountId, requiredScopes = [], { forceRefresh = false } = {}) {
    const required = normalizeOAuthScopes(requiredScopes)
    const grant = this.grants.list(null, ownerAccountId).find((item) => item.id === grantId)
    if (!grant) invalid('oauth_grant_not_found', 'No such OAuth grant for this account.', 404)
    const assertScopes = (actual) => {
      if (required.some((scope) => !actual.includes(scope))) invalid('oauth_scope_insufficient', 'OAuth grant does not include every required scope.', 403)
    }
    assertScopes(grant.scopes)
    const existing = this.inFlight.get(grantId)
    if (existing) {
      const refreshed = await existing
      assertScopes(refreshed.scopes)
      return refreshed.accessToken
    }
    const initial = this.grants.tokens(grantId, ownerAccountId)
    if (!forceRefresh && (initial.expiresAt === null || initial.expiresAt > this.now() + this.refreshWindowMs)) return initial.accessToken
    if (!initial.refreshToken) invalid(forceRefresh ? 'oauth_refresh_unavailable' : 'oauth_token_expired', forceRefresh ? 'This OAuth grant has no refresh token.' : 'OAuth access token expired and no refresh token is available.', 409)
    if (initial.refreshExpiresAt !== null && initial.refreshExpiresAt <= this.now()) invalid('oauth_refresh_token_expired', 'OAuth refresh token expired. Reauthorize this account.', 409)
    const task = this.#refresh(grant, initial, ownerAccountId)
    this.inFlight.set(grantId, task)
    try {
      const refreshed = await task
      assertScopes(refreshed.scopes)
      return refreshed.accessToken
    } finally {
      if (this.inFlight.get(grantId) === task) this.inFlight.delete(grantId)
      if (!this.inFlight.has(grantId)) this.generations.delete(grantId)
    }
  }

  async refreshNow(grantId, ownerAccountId, requiredScopes = []) {
    return this.accessToken(grantId, ownerAccountId, requiredScopes, { forceRefresh: true })
  }

  async #refresh(grant, current, ownerAccountId) {
    if (!Object.hasOwn(this.providers, grant.providerId)) invalid('oauth_provider_not_configured', 'OAuth client configuration is unavailable for this provider.', 409)
    const config = this.providers[grant.providerId]
    if (!config || config.providerId !== grant.providerId) invalid('oauth_provider_not_configured', 'OAuth client configuration does not match this grant.', 409)
    const request = createOAuthRefreshRequest(config, current.refreshToken)
    const generation = this.generations.get(grant.id) ?? 0
    const response = validateOAuthTokenResponse(await this.request(config, request), { scopeResponseSeparator: config.scopeResponseSeparator })
    const scopes = response.scopes ?? grant.scopes
    if (scopes.some((scope) => !grant.scopes.includes(scope))) invalid('oauth_scope_escalation', 'Provider attempted to expand OAuth scopes during refresh.', 502)
    const next = {
      accessToken: response.accessToken,
      tokenType: 'Bearer',
      refreshToken: response.refreshToken ?? current.refreshToken,
      expiresAt: response.expiresIn === null ? null : this.now() + response.expiresIn * 1000,
      refreshExpiresAt: response.refreshExpiresIn === null
        ? current.refreshExpiresAt
        : this.now() + response.refreshExpiresIn * 1000,
    }
    if (generation !== (this.generations.get(grant.id) ?? 0)) invalid('oauth_grant_revoked', 'OAuth grant was revoked during refresh.', 409)
    this.grants.replaceTokens(grant.id, ownerAccountId, next, scopes)
    return { ...next, scopes }
  }
}

