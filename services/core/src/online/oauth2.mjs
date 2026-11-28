import {
  constants as cryptoConstants,
  createHash,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as cryptoVerify,
} from 'node:crypto'
import { failure } from './failure.mjs'

const SAFE_ID = /^[a-z][a-z0-9-]{0,63}$/
const SAFE_SCOPE = /^[!\x23-\x5B\x5D-\x7E]{1,128}$/
const TOKEN_TYPES = new Set(['bearer'])
const SIGNING_ALGORITHMS = new Set(['RS256', 'PS256', 'ES256', 'EdDSA'])
const CLIENT_AUTH_METHODS = new Set(['none', 'client_secret_post', 'client_secret_basic'])
const MAX_SCOPE_COUNT = 64
const MAX_JWKS_KEYS = 64
const CLOCK_SKEW_SECONDS = 120
const SAFE_AUTH_PARAMETER = /^(?:access_type|allow_signup|audience|domain_hint|hd|include_granted_scopes|login_hint|prompt|resource|response_mode)$/
const RESERVED_AUTH_PARAMETERS = new Set(['response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'code_challenge', 'code_challenge_method', 'nonce'])
const RESERVED_TOKEN_PARAMETERS = new Set(['grant_type', 'code', 'redirect_uri', 'code_verifier', 'client_id', 'client_secret', 'refresh_token'])

function invalid(code, message, status = 400) {
  throw failure(code, message, status)
}

function httpsUrl(value, name, allowedOrigins) {
  let url
  try { url = new URL(value) } catch { invalid('oauth_invalid_configuration', `${name} must be an absolute HTTPS URL.`) }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) {
    invalid('oauth_invalid_configuration', `${name} must use HTTPS and cannot contain credentials or a fragment.`)
  }
  if (allowedOrigins && !allowedOrigins.includes(url.origin)) {
    invalid('oauth_endpoint_not_allowed', `${name} is outside the operator-approved OAuth endpoint origins.`, 403)
  }
  return url
}

function redirectUrl(value) {
  let url
  try { url = new URL(value) } catch { invalid('oauth_invalid_configuration', 'Redirect URI must be an absolute URL.') }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    invalid('oauth_invalid_configuration', 'Redirect URI must use HTTPS (HTTP is permitted only for loopback development) and cannot contain credentials, query or fragment.')
  }
  return url
}

function formEncode(value) {
  const form = new URLSearchParams()
  form.set('v', String(value))
  return form.toString().slice(2)
}

export function normalizeOAuthScopes(value) {
  if (!Array.isArray(value) || value.length > MAX_SCOPE_COUNT) {
    invalid('oauth_invalid_scopes', 'OAuth scopes must be a bounded array.')
  }
  const scopes = [...new Set(value)]
  if (scopes.some((scope) => typeof scope !== 'string' || !SAFE_SCOPE.test(scope))) {
    invalid('oauth_invalid_scopes', 'OAuth scopes contain an invalid scope token.')
  }
  return scopes.sort()
}

export function validateOAuthClientConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    invalid('oauth_invalid_configuration', 'OAuth client configuration is required.')
  }
  if (typeof config.providerId !== 'string' || !SAFE_ID.test(config.providerId)) {
    invalid('oauth_invalid_configuration', 'OAuth provider ID is invalid.')
  }
  if (typeof config.clientId !== 'string' || !config.clientId.trim() || config.clientId.length > 512) {
    invalid('oauth_invalid_configuration', 'OAuth client ID is missing or invalid.')
  }
  const method = config.clientAuthMethod ?? (config.clientSecret ? 'client_secret_basic' : 'none')
  if (!CLIENT_AUTH_METHODS.has(method)) invalid('oauth_invalid_configuration', 'OAuth client authentication method is unsupported.')
  if (method !== 'none' && (typeof config.clientSecret !== 'string' || !config.clientSecret || config.clientSecret.length > 4096)) {
    invalid('oauth_invalid_configuration', 'OAuth client secret is missing or invalid.')
  }
  if (method === 'none' && config.clientSecret) invalid('oauth_invalid_configuration', 'Public OAuth clients must not be configured with a client secret.')
  const allowedOrigins = [...new Set(config.allowedOrigins ?? [])]
  if (!allowedOrigins.length || allowedOrigins.some((origin) => {
    try {
      const parsed = new URL(origin)
      return parsed.origin !== origin || parsed.protocol !== 'https:' || parsed.username || parsed.password
    } catch { return true }
  })) invalid('oauth_invalid_configuration', 'Explicit HTTPS endpoint origins are required.')
  const authorizationEndpoint = httpsUrl(config.authorizationEndpoint, 'Authorization endpoint', allowedOrigins)
  const tokenEndpoint = httpsUrl(config.tokenEndpoint, 'Token endpoint', allowedOrigins)
  const redirectUri = redirectUrl(config.redirectUri)
  const oidc = config.oidc === true
  let issuer = null, jwksUri = null, revocationEndpoint = null
  const revocationProtocol = config.revocationProtocol ?? null
  if (revocationProtocol !== null && revocationProtocol !== 'rfc7009') invalid('oauth_invalid_configuration', 'Revocation protocol must be explicitly qualified as rfc7009.')
  const revocationMode = config.revocationMode ?? (revocationProtocol === 'rfc7009' ? 'rfc7009' : null)
  const revocationModes = new Set(['rfc7009', 'google_token', 'github_oauth_app_grant', 'gitlab_oauth', 'auth0_oauth_revoke', 'discord_oauth_revoke', 'slack_auth_revoke', 'entra_revoke_sessions'])
  if (revocationMode !== null && !revocationModes.has(revocationMode)) invalid('oauth_invalid_configuration', 'Provider revocation mode is unsupported.')
  const requiredProviderForRevocation = { google_token: 'google', github_oauth_app_grant: 'github', gitlab_oauth: 'gitlab', auth0_oauth_revoke: 'auth0', discord_oauth_revoke: 'discord', slack_auth_revoke: 'slack', entra_revoke_sessions: 'microsoft-entra' }
  if (requiredProviderForRevocation[revocationMode] && config.providerId !== requiredProviderForRevocation[revocationMode]) {
    invalid('oauth_invalid_configuration', 'Provider-specific revocation mode does not match the configured provider.')
  }
  if (oidc) {
    try { issuer = new URL(config.issuer) } catch { invalid('oauth_invalid_configuration', 'OIDC issuer must be an HTTPS issuer URL.') }
    if (issuer.protocol !== 'https:' || issuer.username || issuer.password || issuer.search || issuer.hash || !allowedOrigins.includes(issuer.origin)) {
      invalid('oauth_invalid_configuration', 'OIDC issuer must be an operator-approved HTTPS origin.')
    }
    jwksUri = httpsUrl(config.jwksUri, 'JWKS URI', allowedOrigins)
  } else if (config.issuer || config.jwksUri) {
    invalid('oauth_invalid_configuration', 'Issuer and JWKS settings are only valid for OIDC clients.')
  }
  if (config.revocationEndpoint) revocationEndpoint = httpsUrl(config.revocationEndpoint, 'Revocation endpoint', allowedOrigins)
  if (revocationEndpoint && !revocationMode) invalid('oauth_invalid_configuration', 'A revocation endpoint requires an explicitly qualified provider revocation mode.')
  if (!revocationEndpoint && revocationMode) invalid('oauth_invalid_configuration', 'A provider revocation mode requires an endpoint.')
  if (revocationMode === 'rfc7009' && revocationProtocol !== 'rfc7009') invalid('oauth_invalid_configuration', 'RFC 7009 revocation must be explicitly qualified as such.')
  if (['github_oauth_app_grant', 'gitlab_oauth', 'discord_oauth_revoke'].includes(revocationMode) && (!config.clientSecret || config.clientAuthMethod === 'none')) {
    invalid('oauth_invalid_configuration', 'This provider revocation contract requires a confidential OAuth client.')
  }
  const scopes = normalizeOAuthScopes(config.scopes ?? [])
  const revocationScopes = normalizeOAuthScopes(config.revocationScopes ?? (revocationMode === 'entra_revoke_sessions' ? ['User.Read', 'User.RevokeSessions.All'] : []))
  if (revocationScopes.some((scope) => !scopes.includes(scope))) invalid('oauth_invalid_scopes', 'Revocation scopes must be included in the configured OAuth scopes.')
  if (revocationMode === 'entra_revoke_sessions' && (!revocationScopes.includes('User.RevokeSessions.All') || !revocationScopes.includes('User.Read'))) {
    invalid('oauth_invalid_scopes', 'Microsoft Entra session revocation requires User.Read and User.RevokeSessions.All.')
  }
  if (oidc && !scopes.includes('openid')) invalid('oauth_invalid_scopes', 'OIDC clients must request the openid scope.')
  const scopeResponseSeparator = config.scopeResponseSeparator ?? ' '
  if (![' ', ','].includes(scopeResponseSeparator)) invalid('oauth_invalid_configuration', 'OAuth response scope separator must be space or comma.')
  const normalizeParams = (value, allowed) => {
    if (value === undefined || value === null) return Object.freeze({})
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('oauth_invalid_configuration', 'Provider OAuth parameter overrides must be an object.')
    const result = {}
    for (const [key, item] of Object.entries(value)) {
      if (!allowed(key) || typeof item !== 'string' || !item || item.length > 1024 || /[\x00-\x1f\x7f]/.test(item)) invalid('oauth_invalid_configuration', 'Provider OAuth parameter override is invalid.')
      result[key] = item
    }
    return Object.freeze(result)
  }
  const authorizationParams = normalizeParams(config.authorizationParams, (key) => SAFE_AUTH_PARAMETER.test(key) && !RESERVED_AUTH_PARAMETERS.has(key))
  const tokenParams = normalizeParams(config.tokenParams, (key) => /^[a-z][a-z0-9_]{0,63}$/.test(key) && !RESERVED_TOKEN_PARAMETERS.has(key))
  const refreshParams = normalizeParams(config.refreshParams, (key) => /^[a-z][a-z0-9_]{0,63}$/.test(key) && !RESERVED_TOKEN_PARAMETERS.has(key))
  const probeUrl = config.probeUrl ? httpsUrl(config.probeUrl, 'Authentication probe URL', allowedOrigins) : null
  if (probeUrl?.search) invalid('oauth_invalid_configuration', 'Authentication probe URLs cannot contain query parameters.')
  const probeScopes = normalizeOAuthScopes(config.probeScopes ?? [])
  const probeMethod = config.probeMethod ?? 'GET'
  if (!['GET', 'POST'].includes(probeMethod)) invalid('oauth_invalid_configuration', 'Authentication probe method must be GET or POST.')
  if (probeScopes.some((scope) => !scopes.includes(scope))) invalid('oauth_invalid_scopes', 'Authentication probe scopes must be included in the configured OAuth scopes.')
  return Object.freeze({
    providerId: config.providerId,
    clientId: config.clientId,
    clientSecret: config.clientSecret ?? null,
    clientAuthMethod: method,
    authorizationEndpoint: authorizationEndpoint.href,
    tokenEndpoint: tokenEndpoint.href,
    redirectUri: redirectUri.href,
    issuer: issuer ? config.issuer : null,
    jwksUri: jwksUri?.href ?? null,
    revocationEndpoint: revocationEndpoint?.href ?? null,
    revocationProtocol,
    revocationMode,
    revocationScopes: Object.freeze(revocationScopes),
    oidc,
    scopes: Object.freeze(scopes),
    scopeResponseSeparator,
    authorizationParams,
    tokenParams,
    refreshParams,
    probeUrl: probeUrl?.href ?? null,
    probeMethod,
    probeScopes: Object.freeze(probeScopes),
    allowedOrigins: Object.freeze(allowedOrigins),
  })
}

export function createOAuthTransaction(config, { state = randomBytes(32).toString('base64url'), verifier = randomBytes(32).toString('base64url'), nonce } = {}) {
  const client = validateOAuthClientConfig(config)
  nonce ??= client.oidc ? randomBytes(32).toString('base64url') : null
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(state) || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) {
    invalid('oauth_invalid_transaction', 'OAuth state or PKCE verifier has an invalid format.')
  }
  if (client.oidc && (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(nonce))) {
    invalid('oauth_invalid_transaction', 'OIDC nonce has an invalid format.')
  }
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const target = new URL(client.authorizationEndpoint)
  for (const parameter of ['response_type', 'client_id', 'redirect_uri', 'scope', 'state', 'code_challenge', 'code_challenge_method', 'nonce']) {
    if (target.searchParams.has(parameter)) invalid('oauth_invalid_configuration', 'Authorization endpoint contains a reserved OAuth parameter.', 400)
  }
  target.searchParams.set('response_type', 'code')
  target.searchParams.set('client_id', client.clientId)
  target.searchParams.set('redirect_uri', client.redirectUri)
  if (client.scopes.length) target.searchParams.set('scope', client.scopes.join(' '))
  target.searchParams.set('state', state)
  target.searchParams.set('code_challenge', challenge)
  target.searchParams.set('code_challenge_method', 'S256')
  if (nonce) target.searchParams.set('nonce', nonce)
  for (const [key, value] of Object.entries(client.authorizationParams)) target.searchParams.set(key, value)
  return Object.freeze({ authorizationUrl: target.href, state, verifier, nonce, redirectUri: client.redirectUri, providerId: client.providerId })
}

export function createOAuthTokenRequest(config, { code, verifier, redirectUri = config.redirectUri } = {}) {
  const client = validateOAuthClientConfig(config)
  if (typeof code !== 'string' || !/^[A-Za-z0-9._~-]{1,2048}$/.test(code)) invalid('oauth_invalid_code', 'Authorization code is invalid.')
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) invalid('oauth_invalid_transaction', 'PKCE verifier is invalid.')
  if (redirectUri !== client.redirectUri) invalid('oauth_redirect_mismatch', 'Token exchange redirect URI does not match the authorization request.')
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: client.redirectUri,
    code_verifier: verifier,
  })
  const headers = {}
  if (client.clientAuthMethod !== 'client_secret_basic') body.set('client_id', client.clientId)
  for (const [key, value] of Object.entries(client.tokenParams)) body.set(key, value)
  if (client.clientAuthMethod === 'client_secret_post') body.set('client_secret', client.clientSecret)
  if (client.clientAuthMethod === 'client_secret_basic') {
    headers.authorization = `Basic ${Buffer.from(`${formEncode(client.clientId)}:${formEncode(client.clientSecret)}`).toString('base64')}`
  }
  return Object.freeze({ url: client.tokenEndpoint, method: 'POST', headers, contentType: 'application/x-www-form-urlencoded', body: body.toString() })
}

export function createOAuthRefreshRequest(config, refreshToken) {
  const client = validateOAuthClientConfig(config)
  if (typeof refreshToken !== 'string' || !refreshToken || refreshToken.length > 8192) invalid('oauth_invalid_refresh_token', 'Refresh token is invalid.')
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken })
  const headers = {}
  if (client.clientAuthMethod !== 'client_secret_basic') body.set('client_id', client.clientId)
  for (const [key, value] of Object.entries(client.refreshParams)) body.set(key, value)
  if (client.clientAuthMethod === 'client_secret_post') body.set('client_secret', client.clientSecret)
  if (client.clientAuthMethod === 'client_secret_basic') {
    headers.authorization = `Basic ${Buffer.from(`${formEncode(client.clientId)}:${formEncode(client.clientSecret)}`).toString('base64')}`
  }
  return Object.freeze({ url: client.tokenEndpoint, method: 'POST', headers, contentType: 'application/x-www-form-urlencoded', body: body.toString() })
}

export function createOAuthRevocationRequest(config, token, tokenTypeHint = 'refresh_token') {
  const client = validateOAuthClientConfig(config)
  if (!client.revocationEndpoint) return null
  if (typeof token !== 'string' || !token || token.length > 8192) invalid('oauth_invalid_token', 'Revocation token is invalid.')
  if (!['access_token', 'refresh_token'].includes(tokenTypeHint)) invalid('oauth_invalid_token', 'Revocation token hint is invalid.')
  const body = new URLSearchParams({ token, token_type_hint: tokenTypeHint })
  const headers = {}
  if (client.clientAuthMethod !== 'client_secret_basic') body.set('client_id', client.clientId)
  if (client.clientAuthMethod === 'client_secret_post') body.set('client_secret', client.clientSecret)
  if (client.clientAuthMethod === 'client_secret_basic') {
    headers.authorization = `Basic ${Buffer.from(`${formEncode(client.clientId)}:${formEncode(client.clientSecret)}`).toString('base64')}`
  }
  return Object.freeze({ url: client.revocationEndpoint, method: 'POST', headers, contentType: 'application/x-www-form-urlencoded', body: body.toString() })
}

export function createProviderRevocationRequest(config, token, tokenTypeHint = 'refresh_token') {
  const client = validateOAuthClientConfig(config)
  if (!client.revocationEndpoint || !client.revocationMode) return null
  if (typeof token !== 'string' || !token || token.length > 8192) invalid('oauth_invalid_token', 'Revocation token is invalid.')
  if (!['access_token', 'refresh_token'].includes(tokenTypeHint)) invalid('oauth_invalid_token', 'Revocation token hint is invalid.')
  if (client.revocationMode === 'rfc7009') return createOAuthRevocationRequest(client, token, tokenTypeHint)
  if (client.revocationMode === 'google_token') {
    const body = new URLSearchParams({ token })
    return Object.freeze({
      url: client.revocationEndpoint,
      method: 'POST',
      headers: {},
      contentType: 'application/x-www-form-urlencoded',
      body: body.toString(),
      allowEmpty: true,
    })
  }
  if (client.revocationMode === 'github_oauth_app_grant') {
    const body = JSON.stringify({ access_token: token })
    const auth = Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')
    return Object.freeze({
      url: client.revocationEndpoint,
      method: 'DELETE',
      headers: {
        authorization: `Basic ${auth}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2026-03-10',
      },
      contentType: 'application/json',
      body,
      allowEmpty: true,
    })
  }
  if (client.revocationMode === 'entra_revoke_sessions') {
    return Object.freeze({
      url: client.revocationEndpoint,
      method: 'POST',
      headers: {},
      allowEmpty: false,
    })
  }
  if (client.revocationMode === 'slack_auth_revoke') {
    return Object.freeze({
      url: client.revocationEndpoint,
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
      allowEmpty: false,
    })
  }
  if (client.revocationMode === 'gitlab_oauth') {
    const body = new URLSearchParams({ client_id: client.clientId, client_secret: client.clientSecret, token })
    return Object.freeze({
      url: client.revocationEndpoint,
      method: 'POST',
      headers: {},
      contentType: 'application/x-www-form-urlencoded',
      body: body.toString(),
      allowEmpty: true,
    })
  }
  if (client.revocationMode === 'auth0_oauth_revoke') {
    const body = new URLSearchParams({ client_id: client.clientId, token })
    if (client.clientAuthMethod !== 'none') body.set('client_secret', client.clientSecret)
    return Object.freeze({
      url: client.revocationEndpoint,
      method: 'POST',
      headers: {},
      contentType: 'application/x-www-form-urlencoded',
      body: body.toString(),
      allowEmpty: true,
    })
  }
  if (client.revocationMode === 'discord_oauth_revoke') {
    const body = new URLSearchParams({ token })
    const basic = Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')
    return Object.freeze({
      url: client.revocationEndpoint,
      method: 'POST',
      headers: { authorization: `Basic ${basic}` },
      contentType: 'application/x-www-form-urlencoded',
      body: body.toString(),
      allowEmpty: true,
    })
  }
  invalid('oauth_revocation_not_supported', 'Provider revocation mode is not implemented.')
}

export function validateOAuthTokenResponse(value, { scopeResponseSeparator = ' ' } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || typeof value.access_token !== 'string' || !value.access_token || value.access_token.length > 16384
      || typeof value.token_type !== 'string' || !TOKEN_TYPES.has(value.token_type.toLowerCase())) {
    invalid('oauth_invalid_token_response', 'OAuth provider returned an invalid token response.', 502)
  }
  if (value.expires_in !== undefined && (!Number.isSafeInteger(value.expires_in) || value.expires_in < 0 || value.expires_in > 31_536_000)) {
    invalid('oauth_invalid_token_response', 'OAuth provider returned an invalid token lifetime.', 502)
  }
  if (value.refresh_token_expires_in !== undefined && (!Number.isSafeInteger(value.refresh_token_expires_in) || value.refresh_token_expires_in < 0 || value.refresh_token_expires_in > 31_536_000)) invalid('oauth_invalid_token_response', 'OAuth provider returned an invalid refresh-token lifetime.', 502)
  if (value.refresh_token_expires_in !== undefined && !value.refresh_token) invalid('oauth_invalid_token_response', 'Provider returned a refresh-token lifetime without a refresh token.', 502)
  for (const key of ['refresh_token', 'id_token']) {
    if (value[key] !== undefined && (typeof value[key] !== 'string' || !value[key] || value[key].length > 32768)) {
      invalid('oauth_invalid_token_response', 'OAuth provider returned an invalid token response.', 502)
    }
  }
  if (![' ', ','].includes(scopeResponseSeparator)) invalid('oauth_invalid_configuration', 'OAuth response scope separator must be space or comma.')
  const scope = typeof value.scope === 'string'
    ? normalizeOAuthScopes(value.scope.split(scopeResponseSeparator).map((part) => part.trim()).filter(Boolean)) : null
  return Object.freeze({
    accessToken: value.access_token,
    tokenType: 'Bearer',
    expiresIn: value.expires_in ?? null,
    refreshToken: value.refresh_token ?? null,
    refreshExpiresIn: value.refresh_token_expires_in ?? null,
    idToken: value.id_token ?? null,
    scopes: scope,
    issuedAt: Date.now(),
  })
}

export function validateOIDCDiscovery(document, { issuer, allowedOrigins }) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) invalid('oidc_invalid_discovery', 'OIDC discovery document is invalid.', 502)
  let expectedIssuer
  try {
    const parsedIssuer = new URL(issuer)
    if (parsedIssuer.protocol !== 'https:' || parsedIssuer.username || parsedIssuer.password || parsedIssuer.search || parsedIssuer.hash || !allowedOrigins.includes(parsedIssuer.origin)) invalid('oauth_invalid_configuration', 'Configured OIDC issuer is invalid or not operator-approved.')
    expectedIssuer = issuer
  } catch (error) {
    if (error?.code) throw error
    invalid('oauth_invalid_configuration', 'Configured OIDC issuer is invalid.')
  }
  const actualIssuer = typeof document.issuer === 'string' ? document.issuer : ''
  if (actualIssuer !== expectedIssuer) invalid('oidc_issuer_mismatch', 'OIDC discovery issuer does not match the configured issuer.', 502)
  for (const [field, label] of [['authorization_endpoint', 'authorization endpoint'], ['token_endpoint', 'token endpoint'], ['jwks_uri', 'JWKS URI']]) {
    httpsUrl(document[field], `Discovered ${label}`, allowedOrigins)
  }
  if (document.response_types_supported && !document.response_types_supported.includes('code')) {
    invalid('oidc_unsupported_response_type', 'OIDC provider does not advertise the authorization code flow.', 502)
  }
  const revocationEndpoint = document.revocation_endpoint ? httpsUrl(document.revocation_endpoint, 'Discovered revocation endpoint', allowedOrigins).href : null
  const userinfoEndpoint = document.userinfo_endpoint ? httpsUrl(document.userinfo_endpoint, 'Discovered user-info endpoint', allowedOrigins).href : null
  const offeredAlgorithms = document.id_token_signing_alg_values_supported ?? ['RS256']
  if (!Array.isArray(offeredAlgorithms)) invalid('oidc_invalid_discovery', 'OIDC signing-algorithm metadata is invalid.', 502)
  const idTokenSigningAlgorithms = offeredAlgorithms.filter((alg) => SIGNING_ALGORITHMS.has(alg))
  if (!idTokenSigningAlgorithms.length) invalid('oidc_unsupported_algorithm', 'OIDC provider advertises no supported ID-token signing algorithm.', 502)
  return Object.freeze({
    issuer: expectedIssuer,
    authorizationEndpoint: document.authorization_endpoint,
    tokenEndpoint: document.token_endpoint,
    jwksUri: document.jwks_uri,
    revocationEndpoint,
    userinfoEndpoint,
    idTokenSigningAlgorithms: Object.freeze(idTokenSigningAlgorithms),
  })
}

function decodePart(part) {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) invalid('oidc_invalid_id_token', 'OIDC ID token is malformed.', 502)
  try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) }
  catch { invalid('oidc_invalid_id_token', 'OIDC ID token is malformed.', 502) }
}

export function validateOIDCJwks(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.keys) || !value.keys.length || value.keys.length > MAX_JWKS_KEYS) {
    invalid('oidc_invalid_jwks', 'OIDC provider returned an invalid signing-key set.', 502)
  }
  const kids = new Set()
  const keys = value.keys.map((key) => {
    if (!key || typeof key !== 'object' || Array.isArray(key) || (key.use && key.use !== 'sig')
        || (key.key_ops && (!Array.isArray(key.key_ops) || !key.key_ops.includes('verify') || key.key_ops.some((op) => op !== 'verify')))
        || ['d', 'p', 'q', 'dp', 'dq', 'qi', 'k', 'oth'].some((name) => Object.hasOwn(key, name))) {
      invalid('oidc_invalid_jwks', 'OIDC signing keys must be public verification keys only.', 502)
    }
    if (key.kid !== undefined) {
      if (typeof key.kid !== 'string' || !key.kid || key.kid.length > 256 || kids.has(key.kid)) invalid('oidc_invalid_jwks', 'OIDC signing key identifiers are invalid or duplicated.', 502)
      kids.add(key.kid)
    }
    if (key.alg !== undefined && !SIGNING_ALGORITHMS.has(key.alg)) invalid('oidc_unsupported_algorithm', 'OIDC signing key advertises an unsupported algorithm.', 502)
    const supported = (key.kty === 'RSA' && typeof key.n === 'string' && Buffer.from(key.n, 'base64url').length >= 256 && typeof key.e === 'string')
      || (key.kty === 'EC' && key.crv === 'P-256' && typeof key.x === 'string' && typeof key.y === 'string' && Buffer.from(key.x, 'base64url').length === 32 && Buffer.from(key.y, 'base64url').length === 32)
      || (key.kty === 'OKP' && key.crv === 'Ed25519' && typeof key.x === 'string' && Buffer.from(key.x, 'base64url').length === 32)
    if (!supported) invalid('oidc_invalid_jwks', 'OIDC provider returned an unsupported or weak signing key.', 502)
    try { createPublicKey({ key, format: 'jwk' }) }
    catch { invalid('oidc_invalid_jwks', 'OIDC provider returned an invalid public signing key.', 502) }
    return Object.freeze({ ...key })
  })
  return Object.freeze({ keys: Object.freeze(keys) })
}

export async function discoverOIDC({ issuer, allowedOrigins, request } = {}) {
  if (typeof request !== 'function') invalid('oidc_discovery_unavailable', 'A guarded HTTPS request function is required.', 500)
  let parsed
  try { parsed = new URL(issuer) } catch { invalid('oauth_invalid_configuration', 'Configured OIDC issuer is invalid.') }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash || !allowedOrigins?.includes(parsed.origin)) {
    invalid('oauth_invalid_configuration', 'Configured OIDC issuer is not an operator-approved HTTPS origin.', 403)
  }
  const issuerPath = parsed.pathname.endsWith('/') ? parsed.pathname.slice(0, -1) : parsed.pathname
  const discoveryUrl = new URL(`${issuerPath}/.well-known/openid-configuration`, parsed.origin)
  const document = await request(discoveryUrl)
  const metadata = validateOIDCDiscovery(document, { issuer, allowedOrigins })
  const jwks = validateOIDCJwks(await request(new URL(metadata.jwksUri)))
  return Object.freeze({ metadata, jwks, fetchedAt: Date.now() })
}


/** Validate a Cloudflare Access application assertion; it is not an OIDC ID token. */
export function validateCloudflareAccessJWT(token, { issuer, audience, jwks, now = Date.now() } = {}) {
  if (typeof token !== 'string' || token.length > 32768) invalid('cloudflare_access_invalid_jwt', 'Cloudflare Access assertion is missing or oversized.', 401)
  const segments = token.split('.')
  if (segments.length !== 3) invalid('cloudflare_access_invalid_jwt', 'Cloudflare Access assertion is malformed.', 401)
  const header = decodePart(segments[0]), claims = decodePart(segments[1])
  if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object' || Array.isArray(claims)) {
    invalid('cloudflare_access_invalid_jwt', 'Cloudflare Access assertion is malformed.', 401)
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid
      || header.crit || header.b64 === false || header.jku || header.x5u || header.jwk || header.x5c) {
    invalid('cloudflare_access_invalid_jwt', 'Cloudflare Access assertion uses an unsupported signing header.', 401)
  }
  jwks = validateOIDCJwks(jwks)
  const candidates = jwks.keys.filter((key) => key.kty === 'RSA' && key.kid === header.kid && (!key.use || key.use === 'sig') && (!key.alg || key.alg === 'RS256'))
  if (candidates.length !== 1) invalid('cloudflare_access_signing_key_not_found', 'Cloudflare Access signing key could not be uniquely resolved.', 401)
  let key
  try { key = createPublicKey({ key: candidates[0], format: 'jwk' }) }
  catch { invalid('cloudflare_access_invalid_jwks', 'Cloudflare Access signing key is invalid.', 401) }
  if (!/^[A-Za-z0-9_-]+$/.test(segments[2])) invalid('cloudflare_access_invalid_jwt', 'Cloudflare Access assertion signature is malformed.', 401)
  const signature = Buffer.from(segments[2], 'base64url')
  const signingInput = Buffer.from(`${segments[0]}.${segments[1]}`)
  let valid = false
  try { valid = cryptoVerify('RSA-SHA256', signingInput, key, signature) } catch { valid = false }
  if (!valid) invalid('cloudflare_access_invalid_signature', 'Cloudflare Access assertion signature verification failed.', 401)
  const current = Math.floor(now / 1000), skew = CLOCK_SKEW_SECONDS
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (claims.iss !== issuer || !audiences.includes(audience) || audiences.some((item) => typeof item !== 'string')) {
    invalid('cloudflare_access_invalid_claims', 'Cloudflare Access assertion issuer or audience is invalid.', 401)
  }
  if (!Number.isSafeInteger(claims.exp) || claims.exp <= current - skew
      || !Number.isSafeInteger(claims.iat) || claims.iat > current + skew || claims.iat < 0
      || (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > current + skew))) {
    invalid('cloudflare_access_invalid_claims', 'Cloudflare Access assertion is expired or not yet valid.', 401)
  }
  if (claims.type !== 'app' || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 512) {
    invalid('cloudflare_access_invalid_identity', 'Cloudflare Access assertion is not a user application assertion.', 401)
  }
  if (typeof claims.email !== 'string' || !claims.email.trim() || claims.email.length > 320 || [...claims.email].some((character) => { const code = character.codePointAt(0); return code <= 0x1f || code === 0x7f })) {
    invalid('cloudflare_access_invalid_identity', 'Cloudflare Access assertion has no valid user email.', 401)
  }
  return Object.freeze({
    issuer: claims.iss,
    subject: claims.sub,
    email: claims.email,
    audience: Object.freeze(audiences),
    expiresAt: claims.exp * 1000,
    issuedAt: claims.iat * 1000,
  })
}

export function validateOIDCIDToken(token, { issuer, clientId, nonce, jwks, algorithms = [...SIGNING_ALGORITHMS], now = Date.now() } = {}) {
  if (typeof token !== 'string' || token.length > 32768) invalid('oidc_invalid_id_token', 'OIDC ID token is missing or oversized.', 502)
  const segments = token.split('.')
  if (segments.length !== 3) invalid('oidc_invalid_id_token', 'OIDC ID token is malformed.', 502)
  const header = decodePart(segments[0]), claims = decodePart(segments[1])
  if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object' || Array.isArray(claims)) invalid('oidc_invalid_id_token', 'OIDC ID token is malformed.', 502)
  const alg = header.alg
  if (!SIGNING_ALGORITHMS.has(alg) || !Array.isArray(algorithms) || !algorithms.includes(alg) || header.crit || header.b64 === false || header.jku || header.x5u || header.jwk || header.x5c) invalid('oidc_unsupported_algorithm', 'OIDC ID token uses an unsupported or externally referenced signing key.', 502)
  jwks = validateOIDCJwks(jwks)
  const candidates = jwks.keys.filter((key) => (!header.kid || key.kid === header.kid) && (!key.use || key.use === 'sig') && (!key.alg || key.alg === alg))
  if (candidates.length !== 1) invalid('oidc_signing_key_not_found', 'OIDC signing key could not be uniquely resolved.', 502)
  let key
  try { key = createPublicKey({ key: candidates[0], format: 'jwk' }) }
  catch { invalid('oidc_invalid_jwks', 'OIDC signing key is invalid.', 502) }
  if (!/^[A-Za-z0-9_-]+$/.test(segments[2])) invalid('oidc_invalid_signature', 'OIDC ID token signature is malformed.', 502)
  const signature = Buffer.from(segments[2], 'base64url')
  const signingInput = Buffer.from(`${segments[0]}.${segments[1]}`)
  let valid = false
  try {
    if (alg === 'RS256') valid = cryptoVerify('RSA-SHA256', signingInput, key, signature)
    else if (alg === 'PS256') valid = cryptoVerify('sha256', signingInput, { key, padding: cryptoConstants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, signature)
    else if (alg === 'ES256') valid = cryptoVerify('sha256', signingInput, { key, dsaEncoding: 'ieee-p1363' }, signature)
    else if (alg === 'EdDSA') valid = cryptoVerify(null, signingInput, key, signature)
  } catch { valid = false }
  if (!valid) invalid('oidc_invalid_signature', 'OIDC ID token signature verification failed.', 502)
  const current = Math.floor(now / 1000), expiry = claims.exp, issued = claims.iat
  if (claims.iss !== issuer || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) invalid('oidc_invalid_claims', 'OIDC ID token issuer or subject is invalid.', 502)
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!audiences.includes(clientId) || audiences.some((aud) => typeof aud !== 'string')) invalid('oidc_invalid_audience', 'OIDC ID token audience is invalid.', 502)
  if ((audiences.length > 1 || claims.azp !== undefined) && claims.azp !== clientId) invalid('oidc_invalid_audience', 'OIDC ID token authorized party is invalid.', 502)
  if (!Number.isSafeInteger(expiry) || expiry <= issued || expiry < current - CLOCK_SKEW_SECONDS || !Number.isSafeInteger(issued) || issued > current + CLOCK_SKEW_SECONDS || issued < 0) {
    invalid('oidc_token_expired', 'OIDC ID token is expired or has an invalid issue time.', 502)
  }
  if (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > current + CLOCK_SKEW_SECONDS)) invalid('oidc_invalid_claims', 'OIDC ID token is not yet valid.', 502)
  if (typeof nonce !== 'string' || typeof claims.nonce !== 'string' || nonce.length !== claims.nonce.length
      || !timingSafeEqual(Buffer.from(nonce), Buffer.from(claims.nonce))) invalid('oidc_nonce_mismatch', 'OIDC ID token nonce validation failed.', 502)
  return Object.freeze({
    issuer: claims.iss,
    subject: claims.sub,
    audience: Object.freeze(audiences),
    expiresAt: expiry * 1000,
    issuedAt: issued * 1000,
    tenantId: typeof claims.tid === 'string' ? claims.tid : null,
    objectId: typeof claims.oid === 'string' ? claims.oid : null,
    preferredUsername: typeof claims.preferred_username === 'string' ? claims.preferred_username : null,
    email: typeof claims.email === 'string' ? claims.email : null,
  })
}
