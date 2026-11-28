import { randomBytes, timingSafeEqual } from 'node:crypto'
import {
  createProviderRevocationRequest,
  createOAuthTokenRequest,
  createOAuthTransaction,
  discoverOIDC,
  validateOAuthClientConfig,
  validateOAuthTokenResponse,
  validateOIDCIDToken,
} from './oauth2.mjs'
import { OAuthTokenManager } from './oauth-grants.mjs'
import { failure } from './failure.mjs'
import { providerOAuthCatalog, providerOAuthProfile } from '../providers/provider-oauth-adapters.mjs'

const TTL = 10 * 60_000
const MAX_PENDING = 64
const safeEqual = (left, right) => typeof left === 'string' && typeof right === 'string'
  && left.length === right.length && timingSafeEqual(Buffer.from(left), Buffer.from(right))

function reject(code, message, status = 400) { throw failure(code, message, status) }
function cookieName(providerId) { return `ragam_oauth_${providerId.replaceAll('-', '_')}` }
function callbackPath(providerId) { return `/api/provider-auth/${providerId}/callback` }
function endpointPath(value) {
  const url = new URL(value)
  return `${url.pathname}${url.search}`
}

/** Generic owner-authorized OAuth 2.0/OIDC authorization controller. */
export class GenericProviderOAuth {
  constructor(app, { grants, providers = {}, publicOrigin = null, now = Date.now } = {}) {
    if (!grants || typeof grants.save !== 'function' || typeof grants.list !== 'function' || typeof grants.tokens !== 'function') {
      throw new TypeError('GenericProviderOAuth requires the encrypted OAuth grant store.')
    }
    this.app = app
    this.grants = grants
    this.now = now
    this.publicOrigin = publicOrigin
    this.pending = new Map()
    this.signInPending = new Map()
    this.signInIdentityMaps = Object.create(null)
    this.providers = Object.create(null)
    if (publicOrigin) {
      let origin
      try { origin = new URL(publicOrigin) } catch { throw new Error('Invalid OAuth public origin.') }
      if (origin.origin !== publicOrigin || origin.username || origin.password
          || (origin.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) {
        throw new Error('OAuth public origin must be an exact HTTPS origin (HTTP loopback only for development).')
      }
    }
    if (!providers || typeof providers !== 'object' || Array.isArray(providers)) throw new TypeError('OAuth providers must be an object.')
    const providerRevocationModes = Object.freeze({
      google: 'google_token',
      'microsoft-entra': 'entra_revoke_sessions',
      github: 'github_oauth_app_grant',
      gitlab: 'gitlab_oauth',
      okta: 'rfc7009',
      auth0: 'auth0_oauth_revoke',
      keycloak: 'rfc7009',
      authentik: 'rfc7009',
      'cloudflare-access': null,
      discord: 'discord_oauth_revoke',
      slack: 'slack_auth_revoke',
    })
    for (const [providerId, raw] of Object.entries(providers)) {
      const profile = providerOAuthProfile(providerId)
      if (!profile) throw new Error(`Unsupported OAuth provider ID '${providerId}'.`)
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`OAuth client configuration for '${providerId}' is invalid.`)
      if (!profile.genericAuthorizationCode) throw new Error(`Provider '${providerId}' requires its dedicated identity/assertion adapter, not the generic OAuth authorization-code engine.`)
      if ((profile.protocols.length === 1 && profile.protocols[0] === 'oidc' || providerId === 'microsoft-entra') && raw.oidc !== true) throw new Error(`Provider '${providerId}' requires an OIDC client configuration.`)
      if (profile.protocols.length === 1 && profile.protocols[0] === 'oauth2' && raw.oidc === true) throw new Error(`Provider '${providerId}' does not use OIDC in this adapter.`)
      const expectedRevocationMode = providerRevocationModes[providerId]
      if (raw.revocationEndpoint && (!expectedRevocationMode || raw.revocationMode !== expectedRevocationMode
          || (expectedRevocationMode === 'rfc7009' ? raw.revocationProtocol !== 'rfc7009' : raw.revocationProtocol != null))) {
        throw new Error(`Provider '${providerId}' does not have a qualified provider-specific revocation contract.`)
      }
      if (providerId === 'microsoft-entra' && !/^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/v2\.0\/?$/i.test(new URL(raw.issuer).pathname)) {
        throw new Error('Microsoft Entra requires a tenant-specific v2.0 issuer; common, organizations and consumers authorities are not accepted.')
      }
      if (raw.revocationMode && raw.revocationMode !== expectedRevocationMode) {
        throw new Error(`Provider '${providerId}' revocation mode does not match its qualified adapter contract.`)
      }
      if (raw.identityMap !== undefined) {
        if (providerId !== 'microsoft-entra' || !raw.identityMap || typeof raw.identityMap !== 'object' || Array.isArray(raw.identityMap)) {
          throw new Error(`OAuth identityMap is supported only as an object on Microsoft Entra configuration.`)
        }
        const entries = Object.entries(raw.identityMap)
        if (entries.length > 5000) throw new Error('Microsoft Entra identityMap cannot contain more than 5000 object-id mappings.')
        const identityMap = Object.create(null)
        for (const [objectId, email] of entries) {
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(objectId)
              || typeof email !== 'string' || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
            throw new Error('Microsoft Entra identityMap entries must map object GUIDs to valid pre-provisioned account emails.')
          }
          identityMap[objectId.toLowerCase()] = email.trim().toLowerCase()
        }
        this.signInIdentityMaps[providerId] = Object.freeze(identityMap)
      }
      const redirectUri = publicOrigin ? `${publicOrigin}${callbackPath(providerId)}` : null
      if (raw.redirectUri && raw.redirectUri !== redirectUri) throw new Error(`OAuth redirect URI for '${providerId}' must match the configured public origin.`)
      if (!redirectUri) throw new Error('AETHERIS_PROVIDER_PUBLIC_ORIGIN is required when OAuth clients are configured.')
      this.providers[providerId] = validateOAuthClientConfig({
        ...raw,
        providerId,
        redirectUri,
        scopeResponseSeparator: raw.scopeResponseSeparator ?? profile.scopeResponseSeparator,
        authorizationParams: { ...profile.authorizationParams, ...(raw.authorizationParams ?? {}) },
        probeUrl: raw.probeUrl ?? (profile.probeUrl && raw.allowedOrigins?.includes(new URL(profile.probeUrl).origin) ? profile.probeUrl : undefined),
        probeMethod: raw.probeMethod ?? profile.probeMethod,
        probeScopes: raw.probeScopes ?? profile.probeScopes,
      })
    }
    this.tokenManager = new OAuthTokenManager({
      grants: this.grants,
      providers: this.providers,
      request: (client, request) => this.#request(client, request),
      now,
    })
  }

  get enabled() { return Boolean(this.publicOrigin) && Object.keys(this.providers).length > 0 }
  catalog() { return providerOAuthCatalog(Object.keys(this.providers)) }
  configured(providerId) { return Object.hasOwn(this.providers, providerId) }
  client(providerId) {
    if (!this.configured(providerId)) reject('oauth_provider_not_configured', 'OAuth is not configured for this provider.', 404)
    return this.providers[providerId]
  }

  #ssoClient(providerId) {
    const client = this.client(providerId)
    return validateOAuthClientConfig({
      ...client,
      redirectUri: `${this.publicOrigin}/api/auth/microsoft-entra/callback`,
    })
  }
  cookie(binding, providerId, maxAge = TTL / 1000) {
    const secure = this.publicOrigin.startsWith('https://') ? '; Secure' : ''
    return `${cookieName(providerId)}=${binding}; Path=${callbackPath(providerId)}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`
  }
  prune() {
    for (const [state, entry] of this.pending) if (entry.expiresAt <= this.now()) this.pending.delete(state)
    for (const [state, entry] of this.signInPending) if (entry.expiresAt <= this.now()) this.signInPending.delete(state)
  }

  #signInCookie(binding, maxAge = TTL / 1000) {
    const secure = this.publicOrigin.startsWith('https://') ? '; Secure' : ''
    return `ragam_entra_sso=${binding}; Path=/api/auth/microsoft-entra/callback; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`
  }

  async beginSignIn(providerId = 'microsoft-entra') {
    if (providerId !== 'microsoft-entra') reject('oauth_sso_provider_unsupported', 'Federated sign-in is not enabled for this provider.', 404)
    if (!this.enabled) reject('oauth_not_configured', 'Configure the Microsoft Entra OIDC client and AETHERIS_PROVIDER_PUBLIC_ORIGIN first.', 409)
    const client = this.#ssoClient(providerId)
    const identityMap = this.signInIdentityMaps[providerId]
    if (!identityMap || !Object.keys(identityMap).length) reject('entra_sso_not_configured', 'Microsoft Entra sign-in requires an operator-maintained object-id to local-account identityMap.', 409)
    this.prune()
    if (this.signInPending.size >= MAX_PENDING) reject('authorization_capacity', 'Too many pending Microsoft Entra sign-ins. Retry later.', 429)
    await this.#discover(client)
    const transaction = createOAuthTransaction(client)
    const binding = randomBytes(32).toString('base64url')
    this.signInPending.set(transaction.state, {
      providerId, verifier: transaction.verifier, nonce: transaction.nonce,
      binding, expiresAt: this.now() + TTL,
    })
    return { authorizationUrl: transaction.authorizationUrl, cookie: this.#signInCookie(binding) }
  }

  async completeSignIn(providerId, req, url) {
    if (providerId !== 'microsoft-entra') reject('oauth_sso_provider_unsupported', 'Federated sign-in is not enabled for this provider.', 404)
    const client = this.#ssoClient(providerId)
    const identityMap = this.signInIdentityMaps[providerId]
    if (!identityMap || !Object.keys(identityMap).length) reject('entra_sso_not_configured', 'Microsoft Entra sign-in is not configured.', 409)
    const callbackPath = '/api/auth/microsoft-entra/callback'
    if (url.pathname !== callbackPath || req.headers.host !== new URL(this.publicOrigin).host) reject('invalid_oauth_callback', 'Invalid Microsoft Entra callback.', 400)
    for (const key of url.searchParams.keys()) {
      if (!['code', 'state', 'error', 'error_description'].includes(key) || url.searchParams.getAll(key).length !== 1) reject('invalid_oauth_callback', 'Invalid Microsoft Entra callback.', 400)
    }
    const state = url.searchParams.get('state')
    const entry = this.signInPending.get(state)
    const escapedName = 'ragam_entra_sso'
    const binding = new RegExp(`(?:^|;\\s*)${escapedName}=([A-Za-z0-9_-]+)`).exec(req.headers.cookie ?? '')?.[1]
    if (!entry || entry.providerId !== providerId || !safeEqual(binding, entry.binding)) reject('invalid_oauth_state', 'Microsoft Entra state is missing or does not belong to this browser. Start again.', 400)
    this.signInPending.delete(state)
    if (entry.expiresAt <= this.now()) reject('oauth_expired', 'Microsoft Entra sign-in expired. Start again.', 400)
    if (url.searchParams.has('error')) reject('oauth_authorization_denied', 'Microsoft Entra did not authorize this sign-in.', 400)
    const code = url.searchParams.get('code')
    if (typeof code !== 'string' || !/^[A-Za-z0-9._~-]{1,2048}$/.test(code)) reject('invalid_oauth_code', 'Microsoft Entra authorization code is invalid.', 400)
    const discovery = await this.#discover(client)
    const response = validateOAuthTokenResponse(await this.#request(client, createOAuthTokenRequest(client, { code, verifier: entry.verifier })))
    if (!response.idToken) reject('oidc_id_token_missing', 'Microsoft Entra returned no ID token.', 502)
    const identity = validateOIDCIDToken(response.idToken, {
      issuer: discovery.metadata.issuer,
      clientId: client.clientId,
      nonce: entry.nonce,
      jwks: discovery.jwks,
      algorithms: discovery.metadata.idTokenSigningAlgorithms,
      now: this.now(),
    })
    const tenantId = new URL(client.issuer).pathname.split('/').filter(Boolean)[0]?.toLowerCase()
    if (!tenantId || identity.tenantId?.toLowerCase() !== tenantId || !identity.objectId) reject('entra_tenant_identity_mismatch', 'Microsoft Entra ID token does not belong to the configured tenant.', 401)
    const email = identityMap[identity.objectId.toLowerCase()]
    if (!email) reject('invalid_credentials', 'This Microsoft Entra identity is not mapped to an account on this installation.', 401)
    if (!this.app.accounts || typeof this.app.accounts.authenticateFederated !== 'function' || typeof this.app.createSession !== 'function' || typeof this.app.cookie !== 'function') {
      reject('entra_sso_unavailable', 'Microsoft Entra sign-in is not available on this Core instance.', 503)
    }
    const account = await this.app.accounts.authenticateFederated({ email, providerId, subject: identity.objectId })
    const token = await this.app.createSession(account)
    this.app.ledger.record({ category: 'auth', action: 'entra_sso_login', outcome: 'success', subject: account.id, detail: { providerId, tenantId, subjectMapped: true } })
    return {
      location: `${this.publicOrigin}/#signed-in`,
      cookies: [this.app.cookie(token), this.#signInCookie('', 0)],
      account: { id: account.id, email: account.email, role: account.role },
    }
  }

  async #request(client, request) {
    const url = new URL(request.url)
    const allowedOrigins = client?.allowedOrigins
    if (!Array.isArray(allowedOrigins) || !allowedOrigins.includes(url.origin)) reject('oauth_endpoint_not_allowed', 'OAuth endpoint is outside the configured HTTPS origin allowlist.', 403)
    return this.app.gateway.request({
      id: 'ollama', kind: 'ollama', label: 'OAuth identity provider', baseUrl: url.origin, apiKey: null,
    }, endpointPath(url.href), {
      method: request.method ?? 'GET',
      ...(request.body !== undefined ? { body: request.body } : {}),
      ...(request.contentType ? { contentType: request.contentType } : {}),
      headers: { accept: 'application/json', ...(request.headers ?? {}) },
      allowEmpty: request.allowEmpty === true,
      maxRequestBytes: 65_536,
      maxResponseBytes: 262_144,
    })
  }

  async #discover(client) {
    if (!client.oidc) return null
    const result = await discoverOIDC({
      issuer: client.issuer,
      allowedOrigins: client.allowedOrigins,
      request: (url) => this.#request(client, { url: url.href, method: 'GET' }),
    })
    if (result.metadata.authorizationEndpoint !== client.authorizationEndpoint
        || result.metadata.tokenEndpoint !== client.tokenEndpoint
        || result.metadata.jwksUri !== client.jwksUri) {
      reject('oidc_discovery_configuration_mismatch', 'OIDC discovery endpoints differ from the operator-configured endpoints.', 502)
    }
    return result
  }

  async begin(providerId, session) {
    if (!this.enabled) reject('oauth_not_configured', 'Configure OAuth clients and AETHERIS_PROVIDER_PUBLIC_ORIGIN first.', 409)
    if (session?.role !== 'owner') reject('owner_required', 'Only the installation owner can authorize providers.', 403)
    const client = this.client(providerId)
    this.prune()
    for (const [state, entry] of this.pending) {
      if (entry.providerId === providerId && entry.sessionToken === session.token) this.pending.delete(state)
    }
    if (this.pending.size >= MAX_PENDING) reject('authorization_capacity', 'Too many pending OAuth authorizations. Retry later.', 429)
    await this.#discover(client)
    const transaction = createOAuthTransaction(client)
    const binding = randomBytes(32).toString('base64url')
    this.pending.set(transaction.state, {
      providerId, verifier: transaction.verifier, nonce: transaction.nonce, binding,
      expiresAt: this.now() + TTL, sessionToken: session.token, ownerAccountId: session.accountId,
    })
    return {
      authorizationUrl: transaction.authorizationUrl,
      cookie: this.cookie(binding, providerId),
    }
  }

  async complete(providerId, req, url) {
    const client = this.client(providerId)
    if (url.pathname !== callbackPath(providerId) || req.headers.host !== new URL(this.publicOrigin).host) {
      reject('invalid_oauth_callback', 'Invalid OAuth callback.', 400)
    }
    for (const key of url.searchParams.keys()) {
      if (!['code', 'state', 'error', 'error_description'].includes(key) || url.searchParams.getAll(key).length !== 1) {
        reject('invalid_oauth_callback', 'Invalid OAuth callback.', 400)
      }
    }
    const state = url.searchParams.get('state')
    const entry = this.pending.get(state)
    const name = cookieName(providerId)
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const binding = new RegExp(`(?:^|;\\s*)${escapedName}=([A-Za-z0-9_-]+)`).exec(req.headers.cookie ?? '')?.[1]
    if (!entry || entry.providerId !== providerId || !safeEqual(binding, entry.binding)) {
      reject('invalid_oauth_state', 'OAuth state is missing or does not belong to this browser. Start again.', 400)
    }
    this.pending.delete(state)
    if (entry.expiresAt <= this.now()) reject('oauth_expired', 'OAuth authorization expired. Start again.', 400)
    if (url.searchParams.has('error_description') && !url.searchParams.has('error')) reject('invalid_oauth_callback', 'Invalid OAuth callback.', 400)
    if (url.searchParams.has('error')) reject('oauth_authorization_denied', 'The provider did not authorize this connection.', 400)
    const code = url.searchParams.get('code')
    if (typeof code !== 'string' || !/^[A-Za-z0-9._~-]{1,2048}$/.test(code)) reject('invalid_oauth_code', 'OAuth authorization code is invalid.', 400)
    const session = await this.app.sessionFor({ headers: { cookie: `aetheris_session=${entry.sessionToken}` } })
    if (!session || session.role !== 'owner' || session.accountId !== entry.ownerAccountId || session.expires <= this.now()) {
      reject('unauthenticated', 'Sign in again before saving this OAuth connection.', 401)
    }
    const request = createOAuthTokenRequest(client, { code, verifier: entry.verifier })
    const response = validateOAuthTokenResponse(await this.#request(client, request), { scopeResponseSeparator: client.scopeResponseSeparator })
    const grantedScopes = response.scopes ?? client.scopes
    if (grantedScopes.some((scope) => !client.scopes.includes(scope))) reject('oauth_scope_escalation', 'Provider returned scopes that were not requested.', 502)
    let issuer = null
    if (client.oidc) {
      const discovery = await this.#discover(client)
      if (!response.idToken) reject('oidc_id_token_missing', 'OIDC provider returned no ID token.', 502)
      const identity = validateOIDCIDToken(response.idToken, {
        issuer: discovery.metadata.issuer,
        clientId: client.clientId,
        nonce: entry.nonce,
        jwks: discovery.jwks,
        algorithms: discovery.metadata.idTokenSigningAlgorithms,
        now: this.now(),
      })
      issuer = identity.issuer
    }
    const currentSession = await this.app.sessionFor({ headers: { cookie: `aetheris_session=${entry.sessionToken}` } })
    if (!currentSession || currentSession.role !== 'owner' || currentSession.accountId !== entry.ownerAccountId || currentSession.expires <= this.now()) {
      reject('unauthenticated', 'Owner session ended during OAuth authorization. Sign in again.', 401)
    }
    const currentCount = this.grants.list(providerId, currentSession.accountId).length
    const saved = this.grants.save({
      providerId,
      ownerAccountId: currentSession.accountId,
      accountLabel: `Account ${currentCount + 1}`,
      issuer,
      scopes: grantedScopes,
      tokens: {
        accessToken: response.accessToken,
        tokenType: 'Bearer',
        refreshToken: response.refreshToken,
        expiresAt: response.expiresIn === null ? null : this.now() + response.expiresIn * 1000,
        refreshExpiresAt: response.refreshExpiresIn === null ? null : this.now() + response.refreshExpiresIn * 1000,
      },
    })
    this.app.ledger.record({ category: 'provider', action: 'oauth_authorize', outcome: 'success', subject: currentSession.accountId, detail: { providerId, grantId: saved.id, oidc: client.oidc } })
    return { location: `${this.publicOrigin}/#provider-identity-grant-saved`, cookie: this.cookie('', providerId, 0), grant: saved }
  }

  list(providerId, ownerAccountId) {
    this.client(providerId)
    return this.grants.list(providerId, ownerAccountId)
  }

  async refresh(providerId, grantId, ownerAccountId) {
    const grant = this.list(providerId, ownerAccountId).find((item) => item.id === grantId)
    if (!grant) reject('oauth_grant_not_found', 'No such OAuth grant for this account.', 404)
    await this.tokenManager.refreshNow(grantId, ownerAccountId, [])
    return this.list(providerId, ownerAccountId).find((item) => item.id === grantId)
  }

  async accessToken(providerId, grantId, ownerAccountId, requiredScopes = []) {
    const grant = this.list(providerId, ownerAccountId).find((item) => item.id === grantId)
    if (!grant) reject('oauth_grant_not_found', 'No such OAuth grant for this account.', 404)
    return this.tokenManager.accessToken(grantId, ownerAccountId, requiredScopes)
  }

  async probe(providerId, grantId, ownerAccountId) {
    const client = this.client(providerId)
    const profile = providerOAuthProfile(providerId)
    if (profile.probeKind === 'cloudflare_access_jwt') reject('oauth_probe_adapter_required', 'Cloudflare Access JWT validation uses its dedicated adapter, not a bearer user-info probe.', 409)
    const discovery = !client.probeUrl && client.oidc ? await this.#discover(client) : null
    const probeUrl = client.probeUrl ?? discovery?.metadata.userinfoEndpoint
    if (!probeUrl) reject('oauth_probe_not_configured', 'The provider has no approved identity probe or OIDC user-info endpoint.', 409)
    const token = await this.accessToken(providerId, grantId, ownerAccountId, client.probeScopes)
    const slackProbe = profile.probeKind === 'slack_auth'
    const result = await this.#request(client, {
      url: probeUrl,
      method: client.probeMethod,
      ...(slackProbe
        ? { body: new URLSearchParams({ token }).toString(), contentType: 'application/x-www-form-urlencoded' }
        : { headers: { authorization: `Bearer ${token}` } }),
    })
    if (!result || typeof result !== 'object' || Array.isArray(result)) reject('oauth_probe_invalid_response', 'Provider identity probe returned an invalid response.', 502)
    const nonEmpty = (value) => (typeof value === 'string' && value.length > 0) || (Number.isSafeInteger(value) && value > 0)
    const valid = profile.probeKind === 'slack_auth'
      ? result.ok === true && nonEmpty(result.user_id ?? result.team_id)
      : profile.probeKind === 'github_user'
        ? nonEmpty(result.id) && typeof result.login === 'string' && result.login.length > 0
        : profile.probeKind === 'discord_user'
          ? nonEmpty(result.id) && typeof result.username === 'string' && result.username.length > 0
          : profile.probeKind === 'gitlab_user'
            ? nonEmpty(result.id) && typeof result.username === 'string' && result.username.length > 0
            : profile.probeKind === 'entra_user'
              ? nonEmpty(result.id)
              : typeof result.sub === 'string' && result.sub.length > 0
    if (!valid) reject('oauth_probe_rejected', 'Provider did not return its expected authenticated identity response.', 502)
    this.app.ledger.record({
      category: 'provider',
      action: 'oauth_probe',
      outcome: 'success',
      subject: ownerAccountId,
      detail: { providerId, grantId, probeKind: profile.probeKind },
    })
    return { providerId, grantId, authenticated: true, probeKind: profile.probeKind, checkedAt: new Date(this.now()).toISOString() }
  }

  async revokeEntraAllSessions(providerId, grantId, ownerAccountId, { confirmAllSessions = false } = {}) {
    if (providerId !== 'microsoft-entra') reject('oauth_invalid_provider', 'This operation is available only for Microsoft Entra ID.', 400)
    if (confirmAllSessions !== true) reject('oauth_confirmation_required', 'Explicitly confirm that all Microsoft Entra sign-in sessions for this user will be revoked.', 403)
    const grant = this.list(providerId, ownerAccountId).find((item) => item.id === grantId)
    if (!grant) reject('oauth_grant_not_found', 'No such OAuth grant for this account.', 404)
    const client = this.client(providerId)
    if (client.revocationMode !== 'entra_revoke_sessions' || !client.revocationEndpoint) {
      reject('oauth_revocation_not_configured', 'Configure the Microsoft Graph revokeSignInSessions endpoint and User.RevokeSessions.All permission first.', 409)
    }
    const accessToken = await this.accessToken(providerId, grantId, ownerAccountId, client.revocationScopes)
    const userInfo = await this.#request(client, {
      url: 'https://graph.microsoft.com/v1.0/me?$select=id,userType',
      method: 'GET',
      headers: { authorization: `Bearer ${accessToken}` },
    })
    if (userInfo?.userType === 'Guest') reject('oauth_external_user_revocation_unsupported', 'Microsoft Graph does not revoke sign-in sessions for external/B2B users.', 409)
    if (userInfo?.userType !== 'Member') reject('oauth_user_type_unverified', 'Microsoft Graph did not confirm that this is a home-tenant member account.', 502)
    const request = createProviderRevocationRequest(client, accessToken, 'access_token')
    if (!request) reject('oauth_revocation_not_supported', 'Microsoft Entra all-session revocation is not configured.', 409)
    const result = await this.#request(client, {
      ...request,
      headers: { ...(request.headers ?? {}), authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      allowEmpty: false,
    })
    if (result?.value !== true) reject('oauth_vendor_revocation_failed', 'Microsoft Graph did not confirm all-session revocation.', 502)
    // This Graph operation invalidates refresh tokens and browser sessions for this
    // user across applications; remove the local grant as well.
    this.tokenManager.invalidate(grantId)
    this.grants.remove(grantId, ownerAccountId)
    const coreSessionsRevoked = typeof this.app.revokeSessions === 'function' ? await this.app.revokeSessions(ownerAccountId) : 0
    this.app.ledger.record({
      category: 'provider',
      action: 'oauth_revoke_all_sessions',
      outcome: 'success',
      subject: ownerAccountId,
      detail: { providerId, grantId, revocationMode: 'entra_revoke_sessions', scope: 'tenant_member_all_applications', coreSessionsRevoked },
    })
    return {
      removed: true,
      vendorRevocation: 'confirmed_all_user_sessions',
      scope: 'all Microsoft Entra application refresh tokens and browser sessions for this home-tenant member',
      propagation: 'Microsoft documents that revocation may take several minutes to propagate.',
      coreSessionsRevoked,
    }
  }

  async revoke(providerId, grantId, ownerAccountId) {
    const grant = this.list(providerId, ownerAccountId).find((item) => item.id === grantId)
    if (!grant) reject('oauth_grant_not_found', 'No such OAuth grant for this account.', 404)
    const client = this.client(providerId)
    if (client.revocationMode === 'entra_revoke_sessions') reject('oauth_confirmation_required', 'Microsoft Entra revocation affects all application refresh tokens and browser sessions for this user. Use the explicit revoke-all-sessions action.', 409)
    const tokens = this.grants.tokens(grantId, ownerAccountId)
    let vendorRevocation = 'unsupported'
    if (client.revocationEndpoint) {
      const accessTokenRequired = ['github_oauth_app_grant', 'slack_auth_revoke'].includes(client.revocationMode)
      const token = accessTokenRequired ? tokens.accessToken : (tokens.refreshToken ?? tokens.accessToken)
      const request = createProviderRevocationRequest(client, token, accessTokenRequired ? 'access_token' : (tokens.refreshToken ? 'refresh_token' : 'access_token'))
      if (!request) reject('oauth_revocation_not_supported', 'This provider has no configured revocation request.', 409)
      const result = await this.#request(client, { ...request, allowEmpty: request.allowEmpty === true })
      if (client.revocationMode === 'slack_auth_revoke') {
        if (result?.ok !== true || result?.revoked !== true) reject('oauth_vendor_revocation_failed', 'Slack did not confirm access-token revocation.', 502)
        vendorRevocation = tokens.refreshToken ? 'partial_access_token_confirmed_refresh_token_not_confirmed' : 'confirmed'
      } else {
        vendorRevocation = 'confirmed'
      }
    }
    this.tokenManager.invalidate(grantId)
    this.grants.remove(grantId, ownerAccountId)
    this.app.ledger.record({ category: 'provider', action: 'oauth_revoke', outcome: 'success', subject: ownerAccountId, detail: { providerId, grantId, vendorRevocation, revocationMode: client.revocationMode ?? 'unsupported' } })
    return { removed: true, vendorRevocation }
  }

  cancel(providerId) {
    for (const [state, entry] of this.pending) if (!providerId || entry.providerId === providerId) this.pending.delete(state)
  }
  close() { this.pending.clear(); this.signInPending.clear(); this.signInIdentityMaps = Object.create(null) }
}
