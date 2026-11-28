import { createHash, createPublicKey, randomBytes, verify as verifySignature } from 'node:crypto'
import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { failure } from './failure.mjs'

const execFileAsync = promisify(execFile)
const PROVIDER_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SCOPE = /^[A-Za-z0-9:._/-]{1,256}$/
const DEFAULT_ISSUER_HOSTS = Object.freeze(['accounts.google.com', 'login.microsoftonline.com', 'login.microsoft.com', 'auth.services.adobe.com'])
const DEFAULT_ENDPOINT_HOSTS = Object.freeze(['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'openidconnect.googleapis.com', 'login.microsoftonline.com', 'login.microsoft.com', 'graph.microsoft.com', 'auth.services.adobe.com'])
const CLOCK_SKEW_MS = 5 * 60 * 1000
const TRANSACTION_TTL_MS = 10 * 60 * 1000

function sha256(value) { return createHash('sha256').update(value).digest('base64url') }
function randomSecret(bytes = 32) { return randomBytes(bytes).toString('base64url') }

function scopesFor(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 128) throw failure('invalid_oauth_scopes', 'Choose one or more OAuth scopes.', 400)
  if (value.some((scope) => typeof scope !== 'string' || !SCOPE.test(scope))) throw failure('invalid_oauth_scopes', 'OAuth scopes contain an invalid value.', 400)
  return [...new Set(value)].sort()
}

function httpsUrl(value, label) {
  let url
  try { url = new URL(value) } catch { throw failure('invalid_oauth_metadata', label + ' must be an absolute HTTPS URL.', 400) }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || (url.port && url.port !== '443')) {
    throw failure('invalid_oauth_metadata', label + ' must use HTTPS without userinfo, fragments or custom ports.', 400)
  }
  return url
}

function publicAddress(address) {
  if (isIP(address) === 4) {
    const p = address.split('.').map(Number)
    return !(p[0] === 0 || p[0] === 10 || p[0] === 127
      || (p[0] === 169 && p[1] === 254)
      || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
      || (p[0] === 192 && p[1] === 168)
      || (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
      || p[0] >= 224)
  }
  if (isIP(address) === 6) {
    const normalized = address.toLowerCase()
    if (normalized.startsWith('::ffff:')) return publicAddress(normalized.slice(7))
    return !(normalized === '::' || normalized === '::1'
      || normalized.startsWith('fc') || normalized.startsWith('fd')
      || normalized.startsWith('fe8') || normalized.startsWith('fe9')
      || normalized.startsWith('fea') || normalized.startsWith('feb')
      || normalized.startsWith('ff'))
  }
  return false
}

async function assertPublicHost(hostname, resolveHost = lookup) {
  const host = hostname.toLowerCase()
  if (isIP(host) || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw failure('oauth_endpoint_blocked', 'OAuth endpoints must resolve to a public DNS host.', 400)
  }
  let addresses
  try { addresses = await resolveHost(host, { all: true, verbatim: true }) } catch {
    throw failure('oauth_endpoint_unreachable', 'The OAuth endpoint host could not be resolved.', 502)
  }
  if (!Array.isArray(addresses) || !addresses.length || addresses.some((entry) => !publicAddress(entry.address))) {
    throw failure('oauth_endpoint_blocked', 'OAuth endpoints resolving to private or reserved addresses are refused.', 400)
  }
}

async function fetchJson(fetchImpl, url, { method = 'GET', headers = {}, body, timeoutMs = 10_000 } = {}) {
  const response = await fetchImpl(url, {
    method, headers, ...(body === undefined ? {} : { body }),
    redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
  })
  let payload
  try { payload = await response.json() } catch { payload = null }
  if (!response.ok || !payload || typeof payload !== 'object' || Array.isArray(payload)) {
    const description = typeof payload?.error_description === 'string' ? payload.error_description.slice(0, 240) : 'The identity provider rejected the request.'
    throw failure('oauth_request_failed', 'OAuth endpoint returned HTTP ' + response.status + ': ' + description, 502)
  }
  return payload
}

export async function discoverOidcMetadata(issuer, {
  fetchImpl = globalThis.fetch, resolveHost = lookup,
  trustedIssuerHosts = DEFAULT_ISSUER_HOSTS, trustedEndpointHosts = DEFAULT_ENDPOINT_HOSTS,
  timeoutMs = 10_000,
} = {}) {
  const url = httpsUrl(issuer, 'OIDC issuer')
  const normalizedIssuer = issuer.replace(/\/+$/, '')
  const allowed = new Set(trustedIssuerHosts.map((host) => String(host).toLowerCase()))
  const endpointHosts = new Set(trustedEndpointHosts.map((host) => String(host).toLowerCase()))
  if (!allowed.has(url.hostname.toLowerCase())) throw failure('oauth_issuer_not_allowed', 'This OIDC issuer host is not allow-listed by the installation operator.', 403)
  await assertPublicHost(url.hostname, resolveHost)
  const discoveryUrl = normalizedIssuer + '/.well-known/openid-configuration'
  const metadata = await fetchJson(fetchImpl, discoveryUrl, { timeoutMs })
  if (metadata.issuer !== normalizedIssuer) throw failure('oauth_issuer_mismatch', 'OIDC discovery returned a different issuer.', 400)
  for (const field of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'userinfo_endpoint', 'revocation_endpoint']) {
    if (!metadata[field] && ['userinfo_endpoint', 'revocation_endpoint'].includes(field)) continue
    const endpoint = httpsUrl(metadata[field], field)
    if (!endpointHosts.has(endpoint.hostname.toLowerCase())) throw failure('oauth_endpoint_host_mismatch', 'OIDC ' + field + ' host is not allow-listed by the installation operator.', 400)
    await assertPublicHost(endpoint.hostname, resolveHost)
  }
  if (!Array.isArray(metadata.code_challenge_methods_supported) || !metadata.code_challenge_methods_supported.includes('S256')) {
    throw failure('oauth_pkce_unsupported', 'The identity provider must explicitly advertise S256 PKCE support.', 400)
  }
  return Object.freeze({
    issuer: normalizedIssuer, authorization_endpoint: metadata.authorization_endpoint,
    token_endpoint: metadata.token_endpoint, jwks_uri: metadata.jwks_uri,
    ...(metadata.userinfo_endpoint ? { userinfo_endpoint: metadata.userinfo_endpoint } : {}),
    ...(metadata.revocation_endpoint ? { revocation_endpoint: metadata.revocation_endpoint } : {}),
    token_endpoint_auth_methods_supported: Array.isArray(metadata.token_endpoint_auth_methods_supported) ? metadata.token_endpoint_auth_methods_supported : [],
    code_challenge_methods_supported: Array.isArray(metadata.code_challenge_methods_supported) ? metadata.code_challenge_methods_supported : [],
  })
}

export class OAuthTransactionRegistry {
  constructor({ now = Date.now, maxPending = 256, ttlMs = TRANSACTION_TTL_MS } = {}) {
    this.now = now
    this.maxPending = maxPending
    this.ttlMs = ttlMs
    this.pending = new Map()
  }

  #prune() {
    const now = this.now()
    for (const [key, transaction] of this.pending) if (transaction.expiresAt <= now) this.pending.delete(key)
    while (this.pending.size >= this.maxPending) this.pending.delete(this.pending.keys().next().value)
  }

  begin({ providerId, accountId, accountLabel = null, actorId = null, connectionId = null, baseUrl, sessionId, metadata, clientId, clientSecret = null, redirectUri, scopes, audience }) {
    if (typeof providerId !== 'string' || !PROVIDER_ID.test(providerId)) throw failure('invalid_provider', 'Invalid provider id.', 400)
    if (typeof accountId !== 'string' || !ACCOUNT_ID.test(accountId)) throw failure('invalid_provider_account', 'Invalid provider account id.', 400)
    if (typeof sessionId !== 'string' || sessionId.length < 1 || sessionId.length > 512) throw failure('oauth_session_required', 'A signed-in session is required for OAuth.', 401)
    if (!metadata || typeof metadata !== 'object') throw failure('invalid_oauth_metadata', 'Trusted OIDC metadata is required.', 400)
    const issuer = httpsUrl(metadata.issuer, 'OIDC issuer')
    const authorization = httpsUrl(metadata.authorization_endpoint, 'authorization endpoint')
    if (authorization.hostname.toLowerCase() !== issuer.hostname.toLowerCase()) throw failure('oauth_endpoint_host_mismatch', 'Authorization endpoint does not match the OIDC issuer host.', 400)
    const redirect = httpsUrl(redirectUri, 'redirect URI')
    if (typeof clientId !== 'string' || clientId.length < 1 || clientId.length > 512 || /[\r\n]/.test(clientId)) throw failure('invalid_oauth_client', 'OAuth client id is required.', 400)
    if (clientSecret !== null && (typeof clientSecret !== 'string' || clientSecret.length > 4096 || /[\r\n]/.test(clientSecret))) throw failure('invalid_oauth_client', 'Invalid OAuth client secret.', 400)
    if (typeof audience !== 'string' || audience.length < 1 || audience.length > 512) throw failure('invalid_oauth_audience', 'An explicit resource audience is required.', 400)
    const requestedScopes = scopesFor(scopes)
    if (!requestedScopes.includes('openid')) requestedScopes.push('openid')
    const targetConnectionId = connectionId ?? providerId
    if (typeof targetConnectionId !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(targetConnectionId)
      || (targetConnectionId !== providerId && !targetConnectionId.startsWith(providerId + '-'))) {
      throw failure('invalid_provider_account', 'Connection id must be the provider id or a provider-prefixed account id.', 400)
    }
    const resourceBase = httpsUrl(baseUrl, 'provider API base URL').toString().replace(/\/+$/, '')
    this.#prune()
    const state = randomSecret()
    const browserBinding = randomSecret()
    const nonce = randomSecret()
    const codeVerifier = randomSecret(48)
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
    const url = new URL(authorization)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('client_id', clientId)
    url.searchParams.set('redirect_uri', redirect.toString())
    url.searchParams.set('scope', requestedScopes.join(' '))
    url.searchParams.set('state', state)
    url.searchParams.set('nonce', nonce)
    url.searchParams.set('code_challenge', codeChallenge)
    url.searchParams.set('code_challenge_method', 'S256')
    const expiresAt = this.now() + this.ttlMs
    this.pending.set(sha256(state), {
      providerId, accountId, accountLabel: typeof accountLabel === 'string' ? accountLabel.trim().slice(0, 100) : null,
      actorId: typeof actorId === 'string' ? actorId.slice(0, 128) : null,
      connectionId: targetConnectionId, baseUrl: resourceBase,
      sessionHash: sha256(sessionId), browserBindingHash: sha256(browserBinding), clientId, clientSecret,
      redirectUri: redirect.toString(), issuer: metadata.issuer, tokenEndpoint: metadata.token_endpoint,
      jwksUri: metadata.jwks_uri, revocationEndpoint: metadata.revocation_endpoint ?? null,
      userinfoEndpoint: metadata.userinfo_endpoint ?? null, tokenAuthMethods: metadata.token_endpoint_auth_methods_supported ?? [],
      scopes: requestedScopes, audience, nonce, codeVerifier, expiresAt,
    })
    return Object.freeze({ authorizationUrl: url.toString(), state, browserBinding, expiresAt })
  }

  consume({ state, browserBinding }) {
    if (typeof state !== 'string' || state.length < 32 || typeof browserBinding !== 'string' || browserBinding.length < 32) throw failure('oauth_state_invalid', 'OAuth state or browser binding is missing or invalid.', 400)
    const key = sha256(state)
    const transaction = this.pending.get(key)
    if (!transaction || transaction.expiresAt <= this.now()) {
      this.pending.delete(key)
      throw failure('oauth_state_expired', 'OAuth transaction expired or was already used. Start again.', 400)
    }
    if (transaction.browserBindingHash !== sha256(browserBinding)) {
      throw failure('oauth_session_mismatch', 'OAuth callback belongs to a different browser session.', 403)
    }
    this.pending.delete(key)
    return Object.freeze(transaction)
  }
}

function parseJwtPart(value, label) {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    return parsed
  } catch { throw failure('oidc_token_invalid', 'OIDC ' + label + ' is malformed.', 401) }
}

export async function verifyOidcIdToken(idToken, {
  issuer, clientId, nonce, jwksUri, fetchImpl = globalThis.fetch, now = Date.now,
} = {}) {
  if (typeof idToken !== 'string' || idToken.length > 32_768) throw failure('oidc_token_invalid', 'OIDC id_token is missing or too large.', 401)
  const parts = idToken.split('.')
  if (parts.length !== 3) throw failure('oidc_token_invalid', 'OIDC id_token is not a compact JWS.', 401)
  const header = parseJwtPart(parts[0], 'header')
  const claims = parseJwtPart(parts[1], 'claims')
  if (!['RS256', 'ES256'].includes(header.alg) || typeof header.kid !== 'string' || header.crit) {
    throw failure('oidc_algorithm_rejected', 'OIDC id_token must use a supported asymmetric signature algorithm and key id.', 401)
  }
  const jwks = await fetchJson(fetchImpl, httpsUrl(jwksUri, 'JWKS URI').toString())
  const key = Array.isArray(jwks.keys) ? jwks.keys.find((item) => item.kid === header.kid && item.use !== 'enc' && (!item.alg || item.alg === header.alg)) : null
  if (!key) throw failure('oidc_key_not_found', 'OIDC signing key was not found in the issuer JWKS.', 401)
  if ((header.alg === 'RS256' && key.kty !== 'RSA') || (header.alg === 'ES256' && (key.kty !== 'EC' || key.crv !== 'P-256'))) {
    throw failure('oidc_key_type_rejected', 'OIDC signing key type does not match the token algorithm.', 401)
  }
  let publicKey
  try { publicKey = createPublicKey({ key, format: 'jwk' }) } catch { throw failure('oidc_key_invalid', 'OIDC signing key is invalid.', 401) }
  const data = Buffer.from(parts[0] + '.' + parts[1])
  const signature = Buffer.from(parts[2], 'base64url')
  const verifyOptions = header.alg === 'ES256' ? { key: publicKey, dsaEncoding: 'ieee-p1363' } : publicKey
  if (!verifySignature('sha256', data, verifyOptions, signature)) throw failure('oidc_signature_invalid', 'OIDC id_token signature is invalid.', 401)
  const nowSeconds = Math.floor(now() / 1000)
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (claims.iss !== issuer || !audiences.includes(clientId) || (audiences.length > 1 && claims.azp !== clientId)
    || (claims.azp && claims.azp !== clientId) || typeof claims.sub !== 'string' || !claims.sub
    || !Number.isFinite(claims.exp) || claims.exp <= nowSeconds
    || !Number.isFinite(claims.iat) || claims.iat > nowSeconds + CLOCK_SKEW_MS / 1000
    || (Number.isFinite(claims.nbf) && claims.nbf > nowSeconds + CLOCK_SKEW_MS / 1000)
    || claims.nonce !== nonce) throw failure('oidc_claims_invalid', 'OIDC issuer, audience, subject, time or nonce validation failed.', 401)
  return Object.freeze({
    issuer: claims.iss, subject: claims.sub,
    audience: Array.isArray(claims.aud) ? claims.aud.join(' ') : claims.aud,
    email: typeof claims.email === 'string' ? claims.email.slice(0, 254) : null,
    name: typeof claims.name === 'string' ? claims.name.slice(0, 100) : null,
  })
}

function tokenEndpointBody(value, now = Date.now) {
  if (!value || typeof value !== 'object' || typeof value.access_token !== 'string'
    || value.access_token.length < 8 || value.access_token.length > 16_384 || /[\r\n]/.test(value.access_token)
    || (value.token_type && value.token_type.toLowerCase() !== 'bearer')) throw failure('oauth_token_invalid', 'The identity provider returned an invalid bearer token.', 502)
  const expiresIn = Number(value.expires_in)
  if (!Number.isFinite(expiresIn) || expiresIn < 1 || expiresIn > 31 * 24 * 3600) throw failure('oauth_expiry_invalid', 'The identity provider returned an invalid token expiry.', 502)
  return { accessToken: value.access_token, expiresAt: now() + expiresIn * 1000 }
}

function addClientAuthentication(form, headers, clientId, clientSecret, methods = []) {
  const advertised = new Set(Array.isArray(methods) ? methods : [])
  // OIDC's default for an omitted metadata field is client_secret_basic. Public clients
  // must explicitly advertise "none"; never silently downgrade a confidential client.
  const supported = advertised.size ? advertised : (clientSecret ? new Set(['client_secret_basic']) : new Set())
  const selected = clientSecret
    ? (supported.has('client_secret_basic') ? 'client_secret_basic'
      : supported.has('client_secret_post') ? 'client_secret_post' : null)
    : (supported.has('none') ? 'none' : null)
  if (!selected) {
    throw failure('oauth_client_auth_unsupported', 'The identity provider does not advertise a supported token-endpoint authentication method for this client.', 400)
  }
  if (selected === 'client_secret_basic') {
    // RFC 6749 §2.3.1 requires application/x-www-form-urlencoded encoding before Basic.
    const credentials = new URLSearchParams({ client_id: clientId, client_secret: clientSecret }).toString()
    headers.authorization = 'Basic ' + Buffer.from(credentials).toString('base64')
  } else {
    form.set('client_id', clientId)
    if (selected === 'client_secret_post') form.set('client_secret', clientSecret)
  }
}

export async function exchangeAuthorizationCode({
  tokenEndpoint, code, codeVerifier, redirectUri, clientId, clientSecret = null,
  tokenAuthMethods = [], fetchImpl = globalThis.fetch, now = Date.now,
} = {}) {
  const endpoint = httpsUrl(tokenEndpoint, 'token endpoint')
  if (typeof code !== 'string' || code.length > 4096 || /[\r\n]/.test(code)) throw failure('oauth_code_invalid', 'Authorization code is invalid.', 400)
  const form = new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: codeVerifier, redirect_uri: redirectUri })
  const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }
  addClientAuthentication(form, headers, clientId, clientSecret, tokenAuthMethods)
  const response = await fetchJson(fetchImpl, endpoint.toString(), { method: 'POST', headers, body: form.toString() })
  const normalized = tokenEndpointBody(response, now)
  return Object.freeze({
    ...normalized, tokenType: 'Bearer',
    refreshToken: typeof response.refresh_token === 'string' ? response.refresh_token : null,
    idToken: typeof response.id_token === 'string' ? response.id_token : null,
    scope: typeof response.scope === 'string' ? response.scope.split(/\s+/).filter(Boolean) : null,
  })
}

export async function refreshOAuthTokens({
  tokenEndpoint, refreshToken, clientId, clientSecret = null, tokenAuthMethods = [],
  grantedScopes = null, fetchImpl = globalThis.fetch, now = Date.now,
} = {}) {
  const endpoint = httpsUrl(tokenEndpoint, 'token endpoint')
  if (typeof refreshToken !== 'string' || refreshToken.length < 8 || refreshToken.length > 16_384 || /[\r\n]/.test(refreshToken)) throw failure('oauth_refresh_token_invalid', 'A valid refresh token is required.', 400)
  const form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken })
  const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }
  addClientAuthentication(form, headers, clientId, clientSecret, tokenAuthMethods)
  const response = await fetchJson(fetchImpl, endpoint.toString(), { method: 'POST', headers, body: form.toString() })
  const normalized = tokenEndpointBody(response, now)
  const nextScopes = typeof response.scope === 'string' ? scopesFor(response.scope.split(/\s+/).filter(Boolean)) : (grantedScopes ? scopesFor(grantedScopes) : null)
  if (grantedScopes !== null) {
    const ceiling = new Set(scopesFor(grantedScopes))
    if (!nextScopes || nextScopes.some((scope) => !ceiling.has(scope))) {
      throw failure('oauth_scope_escalation', 'The identity provider returned scopes outside the previously approved grant.', 502)
    }
  }
  return Object.freeze({
    ...normalized, tokenType: 'Bearer',
    refreshToken: typeof response.refresh_token === 'string' ? response.refresh_token : refreshToken,
    idToken: typeof response.id_token === 'string' ? response.id_token : null,
    scope: nextScopes,
    refreshedAt: now(),
  })
}

export class OAuthRefreshCoordinator {
  constructor() { this.inFlight = new Map() }

  refresh(accountKey, args, persist) {
    if (typeof accountKey !== 'string' || !accountKey || typeof persist !== 'function') throw failure('oauth_refresh_invalid', 'A provider account key and durable token writer are required.', 400)
    if (this.inFlight.has(accountKey)) return this.inFlight.get(accountKey)
    const operation = refreshOAuthTokens(args).then(async (tokens) => {
      await persist(tokens)
      return tokens
    }).finally(() => this.inFlight.delete(accountKey))
    this.inFlight.set(accountKey, operation)
    return operation
  }
}

/**
 * Single-flight renewal for credentials obtained from a host-owned CLI. Concurrent
 * requests for one saved connection share one renewal and wait for its durable write.
 */
export class ManagedCredentialRefreshCoordinator {
  constructor() { this.inFlight = new Map() }

  refresh(connectionId, operation) {
    if (typeof connectionId !== 'string' || !connectionId || typeof operation !== 'function') {
      throw failure('managed_refresh_invalid', 'A connection id and credential renewal operation are required.', 400)
    }
    if (this.inFlight.has(connectionId)) return this.inFlight.get(connectionId)
    const pending = Promise.resolve().then(operation).finally(() => this.inFlight.delete(connectionId))
    this.inFlight.set(connectionId, pending)
    return pending
  }
}

export async function revokeOAuthToken({
  revocationEndpoint, token, tokenTypeHint = 'refresh_token', clientId,
  clientSecret = null, tokenAuthMethods = [], fetchImpl = globalThis.fetch,
} = {}) {
  if (!revocationEndpoint) return Object.freeze({ supported: false, revoked: false, reason: 'no_vendor_revocation_endpoint' })
  const endpoint = httpsUrl(revocationEndpoint, 'revocation endpoint')
  if (typeof token !== 'string' || token.length < 8 || token.length > 16_384 || /[\r\n]/.test(token)) throw failure('oauth_revoke_invalid', 'A valid OAuth token is required for revocation.', 400)
  const form = new URLSearchParams({ token, token_type_hint: tokenTypeHint })
  const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }
  addClientAuthentication(form, headers, clientId, clientSecret, tokenAuthMethods)
  const response = await fetchImpl(endpoint.toString(), {
    method: 'POST', headers, body: form.toString(), redirect: 'error', signal: AbortSignal.timeout(10_000),
  })
  if (response.status !== 200) throw failure('oauth_revoke_failed', 'Vendor revocation returned HTTP ' + response.status + '.', 502)
  return Object.freeze({ supported: true, revoked: true })
}

export async function probeOAuthConnection({
  metadata, accessToken, userinfoProbeUrl = metadata?.userinfo_endpoint ?? null,
  resourceProbeUrl = null, resourceProbeUrls = null,
  allowedResourceHosts = [], allowedUserinfoHosts = [], fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof accessToken !== 'string' || accessToken.length < 8 || accessToken.length > 16_384 || /[\\r\\n]/.test(accessToken)) {
    throw failure('oauth_probe_token_invalid', 'A valid access token is required for authentication probes.', 400)
  }

  // Build and validate the entire plan before sending the bearer token anywhere. Every
  // destination must be HTTPS and explicitly host-allow-listed by the operator.
  const planned = []
  const seen = new Set()
  const add = (probe, value, hosts) => {
    if (typeof value !== 'string' || !value.trim()) throw failure('oauth_probe_url_invalid', 'Authentication probe URLs must be non-empty HTTPS URLs.', 400)
    const endpoint = httpsUrl(value, probe + ' probe URL')
    const allowed = new Set((Array.isArray(hosts) ? hosts : []).map((host) => String(host).toLowerCase()))
    if (!allowed.has(endpoint.hostname.toLowerCase())) {
      throw failure('oauth_probe_host_rejected', probe + ' probe host is not in the provider allow-list.', 403)
    }
    const normalized = endpoint.toString()
    if (seen.has(normalized)) return
    seen.add(normalized)
    planned.push({ probe, url: normalized })
  }

  if (userinfoProbeUrl) {
    add('userinfo', userinfoProbeUrl, allowedUserinfoHosts)
  } else {
    planned.push({
      skipped: true,
      result: {
        probe: 'userinfo', status: null, authenticated: false,
        skipped: metadata?.userinfo_endpoint ? 'userinfo_probe_not_configured' : 'provider_does_not_publish_userinfo',
      },
    })
  }

  const resources = resourceProbeUrls === null
    ? (resourceProbeUrl ? [resourceProbeUrl] : [])
    : resourceProbeUrls
  if (!Array.isArray(resources) || resources.length > 8) {
    throw failure('oauth_probe_limit_exceeded', 'Configure no more than eight independent resource probes.', 400)
  }
  resources.forEach((url, index) => add(index === 0 ? 'resource' : 'resource_' + (index + 1), url, allowedResourceHosts))

  const runGet = async ({ probe, url }) => {
    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: { authorization: 'Bearer ' + accessToken, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      })
      return { probe, status: response.status, authenticated: response.ok }
    } catch {
      return { probe, status: null, authenticated: false, error: 'probe_unreachable' }
    }
  }

  const results = planned.map((item) => item.skipped ? item.result : null).filter(Boolean)
  for (const item of planned) {
    if (!item.skipped) results.push(await runGet(item))
  }
  return Object.freeze({ results, qualified: results.some((item) => item.authenticated), inferenceExecuted: false })
}

async function runCredentialCommand(binary, args, runCommand) {
  try {
    const output = await runCommand(binary, args)
    return typeof output === 'string' ? output : output.stdout
  } catch {
    throw failure('credential_cli_unavailable', binary + ' could not acquire credentials. Sign in with its supported CLI and retry.', 503)
  }
}

export async function acquireGoogleAdc({
  scopes = [], binary = 'gcloud',
  runCommand = (command, args) => execFileAsync(command, args, { timeout: 15_000, maxBuffer: 64 * 1024, windowsHide: true }),
  now = Date.now,
} = {}) {
  const requestedScopes = scopes.length ? scopesFor(scopes) : ['https://www.googleapis.com/auth/cloud-platform']
  const args = ['auth', 'application-default', 'print-access-token']
  if (requestedScopes.length) args.push('--scopes=' + requestedScopes.join(','))
  const accessToken = (await runCredentialCommand(binary, args, runCommand)).trim()
  if (accessToken.length < 8 || accessToken.length > 16_384 || /[\r\n]/.test(accessToken)) throw failure('adc_token_invalid', 'Google ADC returned an invalid access token.', 502)
  return Object.freeze({ source: 'google_adc', tokenType: 'Bearer', accessToken, expiresAt: now() + 55 * 60 * 1000, scopes: requestedScopes, persisted: false })
}

export async function acquireAwsSsoCredentials({
  profile, binary = 'aws',
  runCommand = (command, args) => execFileAsync(command, args, { timeout: 15_000, maxBuffer: 64 * 1024, windowsHide: true }),
  now = Date.now,
} = {}) {
  if (typeof profile !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(profile)) throw failure('aws_profile_invalid', 'Enter a valid AWS CLI profile name.', 400)
  const output = await runCredentialCommand(binary, ['configure', 'export-credentials', '--profile', profile, '--format', 'process'], runCommand)
  let value
  try { value = JSON.parse(output) } catch { throw failure('aws_sso_credentials_invalid', 'AWS CLI returned invalid credential JSON.', 502) }
  if (typeof value.AccessKeyId !== 'string' || typeof value.SecretAccessKey !== 'string') throw failure('aws_sso_credentials_invalid', 'AWS CLI did not return usable credentials.', 502)
  const expiresAt = value.Expiration ? Date.parse(value.Expiration) : null
  if (!value.Expiration || !Number.isFinite(expiresAt) || expiresAt <= now()) throw failure('aws_sso_expiration_missing', 'AWS SSO must return temporary credentials with an expiry; static IAM keys are not accepted by this acquisition flow.', 502)
  return Object.freeze({
    source: 'aws_sso_cli', accessKeyId: value.AccessKeyId, secretAccessKey: value.SecretAccessKey,
    sessionToken: typeof value.SessionToken === 'string' ? value.SessionToken : null,
    expiresAt, profile, persisted: false,
  })
}

export async function acquireEntraCliToken({
  scope, tenantId = null, binary = 'az',
  runCommand = (command, args) => execFileAsync(command, args, { timeout: 15_000, maxBuffer: 64 * 1024, windowsHide: true }),
  now = Date.now,
} = {}) {
  if (typeof scope !== 'string' || !SCOPE.test(scope)) throw failure('entra_scope_invalid', 'Enter one explicit Microsoft Entra resource scope.', 400)
  if (tenantId !== null && (typeof tenantId !== 'string' || !/^[A-Za-z0-9.-]{1,128}$/.test(tenantId))) throw failure('entra_tenant_invalid', 'Invalid Microsoft Entra tenant id.', 400)
  const args = ['account', 'get-access-token', '--scope', scope, '--output', 'json']
  if (tenantId) args.push('--tenant', tenantId)
  const output = await runCredentialCommand(binary, args, runCommand)
  let value
  try { value = JSON.parse(output) } catch { throw failure('entra_token_invalid', 'Azure CLI returned invalid token JSON.', 502) }
  const rawExpiry = value.expires_on ?? value.expiresOn
  const numericExpiry = Number(rawExpiry)
  const expiry = Number.isFinite(numericExpiry) && numericExpiry > 0
    ? (numericExpiry < 10_000_000_000 ? numericExpiry * 1000 : numericExpiry)
    : Date.parse(rawExpiry)
  if (typeof value.accessToken !== 'string' || value.accessToken.length < 8 || !Number.isFinite(expiry) || expiry <= now()) throw failure('entra_token_invalid', 'Azure CLI returned an invalid or expired access token.', 502)
  return Object.freeze({
    source: 'entra_cli', tokenType: 'Bearer', accessToken: value.accessToken,
    expiresAt: expiry, tenantId: typeof value.tenant === 'string' ? value.tenant : tenantId,
    subscription: typeof value.subscription === 'string' ? value.subscription : null,
    scope, persisted: false,
  })
}

export const PROVIDER_AUTH_METHODS = Object.freeze({
  oauth2_oidc: Object.freeze({ pkce: 'S256', responseType: 'code', idTokenValidation: true, refreshRotation: true }),
  google_adc: Object.freeze({ command: 'gcloud auth application-default print-access-token', persisted: false }),
  aws_sso: Object.freeze({ command: 'aws configure export-credentials --format process', persisted: false }),
  entra_cli: Object.freeze({ command: 'az account get-access-token --scope <resource-scope>', persisted: false }),
})
