import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import {
  OAuthTransactionRegistry,
  OAuthRefreshCoordinator,
  ManagedCredentialRefreshCoordinator,
  discoverOidcMetadata,
  verifyOidcIdToken,
  exchangeAuthorizationCode,
  refreshOAuthTokens,
  revokeOAuthToken,
  probeOAuthConnection,
  acquireGoogleAdc,
  acquireAwsSsoCredentials,
  acquireEntraCliToken,
} from '../src/online/provider-auth.mjs'

const metadata = {
  issuer: 'https://accounts.google.com',
  authorization_endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  token_endpoint: 'https://oauth2.googleapis.com/token',
  jwks_uri: 'https://www.googleapis.com/oauth2/v3/certs',
  userinfo_endpoint: 'https://openidconnect.googleapis.com/v1/userinfo',
  revocation_endpoint: 'https://oauth2.googleapis.com/revoke',
  token_endpoint_auth_methods_supported: ['client_secret_post'],
  code_challenge_methods_supported: ['S256'],
}
const response = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => value })

test('OIDC discovery enforces issuer and endpoint allow-lists, HTTPS and public DNS', async () => {
  let requested
  const discovered = await discoverOidcMetadata(metadata.issuer, {
    resolveHost: async (host) => {
      assert.ok(['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'openidconnect.googleapis.com'].includes(host))
      return [{ address: '142.250.72.14', family: 4 }]
    },
    trustedEndpointHosts: ['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'openidconnect.googleapis.com'],
    fetchImpl: async (url, options) => {
      requested = { url, options }
      return response(metadata)
    },
  })
  assert.equal(discovered.issuer, metadata.issuer)
  assert.equal(requested.url, metadata.issuer + '/.well-known/openid-configuration')
  assert.equal(requested.options.redirect, 'error')
  await assert.rejects(
    () => discoverOidcMetadata('https://untrusted.example.test', { fetchImpl: async () => response(metadata) }),
    (error) => error.code === 'oauth_issuer_not_allowed',
  )
  await assert.rejects(
    () => discoverOidcMetadata(metadata.issuer, {
      trustedEndpointHosts: ['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'openidconnect.googleapis.com'],
      resolveHost: async () => [{ address: '127.0.0.1', family: 4 }],
      fetchImpl: async () => response(metadata),
    }),
    (error) => error.code === 'oauth_endpoint_blocked',
  )
  await assert.rejects(
    () => discoverOidcMetadata(metadata.issuer, {
      trustedEndpointHosts: ['accounts.google.com', 'oauth2.googleapis.com'],
      resolveHost: async () => [{ address: '142.250.72.14', family: 4 }],
      fetchImpl: async () => response({ ...metadata, jwks_uri: 'https://evil.example.test/keys' }),
    }),
    (error) => error.code === 'oauth_endpoint_host_mismatch',
  )
})

test('OIDC discovery requires explicit S256 PKCE support', async () => {
  const weakMetadata = { ...metadata }
  delete weakMetadata.code_challenge_methods_supported
  await assert.rejects(
    () => discoverOidcMetadata(weakMetadata.issuer, {
      fetchImpl: async () => response(weakMetadata),
      resolveHost: async () => [{ address: '20.190.155.130', family: 4 }],
      trustedIssuerHosts: ['accounts.google.com'],
      trustedEndpointHosts: ['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com', 'openidconnect.googleapis.com'],
    }),
    (error) => error.code === 'oauth_pkce_unsupported',
  )
})

test('public clients must be advertised and confidential Basic credentials use form encoding', async () => {
  let publicRequest
  await assert.rejects(
    () => exchangeAuthorizationCode({
      tokenEndpoint: metadata.token_endpoint, code: 'one-time-code',
      codeVerifier: 'a-secure-pkce-verifier-value',
      redirectUri: 'https://aetheris.example.test/oauth/callback',
      clientId: 'public-client',
      fetchImpl: async () => { throw new Error('request must not be sent') },
    }),
    (error) => error.code === 'oauth_client_auth_unsupported',
  )
  await exchangeAuthorizationCode({
    tokenEndpoint: metadata.token_endpoint, code: 'one-time-code',
    codeVerifier: 'a-secure-pkce-verifier-value',
    redirectUri: 'https://aetheris.example.test/oauth/callback',
    clientId: 'public-client', tokenAuthMethods: ['none'],
    fetchImpl: async (_url, options) => {
      publicRequest = options
      return response({ access_token: 'synthetic-public-access-token', expires_in: 3600 })
    },
  })
  assert.equal(new URLSearchParams(publicRequest.body).get('client_id'), 'public-client')
  assert.equal(publicRequest.headers.authorization, undefined)

  let basicHeader
  await exchangeAuthorizationCode({
    tokenEndpoint: metadata.token_endpoint, code: 'one-time-code',
    codeVerifier: 'a-secure-pkce-verifier-value',
    redirectUri: 'https://aetheris.example.test/oauth/callback',
    clientId: 'client id', clientSecret: "secret+'value",
    fetchImpl: async (_url, options) => {
      basicHeader = options.headers.authorization
      return response({ access_token: 'synthetic-basic-access-token', expires_in: 3600 })
    },
  })
  const decoded = Buffer.from(basicHeader.slice('Basic '.length), 'base64').toString('utf8')
  assert.equal(decoded, 'client_id=client+id&client_secret=secret%2B%27value')
})

test('OAuth authorization starts with state, nonce and S256 PKCE, binds browser and is single use', () => {
  let now = 1_800_000_000_000
  const registry = new OAuthTransactionRegistry({ now: () => now })
  const started = registry.begin({
    providerId: 'openai',
    accountId: 'personal',
    sessionId: 'session-token-with-enough-entropy',
    metadata,
    clientId: 'client-id',
    baseUrl: 'https://api.openai.com/v1',
    redirectUri: 'https://aetheris.example.test/oauth/callback',
    scopes: ['models.read', 'chat.write'],
    audience: 'https://api.openai.com',
  })
  const auth = new URL(started.authorizationUrl)
  assert.equal(auth.searchParams.get('response_type'), 'code')
  assert.equal(auth.searchParams.get('code_challenge_method'), 'S256')
  assert.ok(auth.searchParams.get('state'))
  assert.ok(auth.searchParams.get('nonce'))
  assert.ok(started.browserBinding)
  assert.notEqual(started.browserBinding, started.state)
  const transaction = registry.consume({ state: started.state, browserBinding: started.browserBinding })
  assert.equal(transaction.accountId, 'personal')
  assert.equal(transaction.audience, 'https://api.openai.com')
  assert.equal(transaction.scopes.includes('openid'), true)
  assert.equal(
    auth.searchParams.get('code_challenge'),
    createHash('sha256').update(transaction.codeVerifier).digest('base64url'),
  )
  assert.throws(
    () => registry.consume({ state: started.state, browserBinding: started.browserBinding }),
    (error) => error.code === 'oauth_state_expired',
  )

  const other = registry.begin({
    providerId: 'openai', accountId: 'work', sessionId: 'session-token-with-enough-entropy',
    metadata, clientId: 'client-id', redirectUri: 'https://aetheris.example.test/oauth/callback',
    scopes: ['models.read'], audience: 'https://api.openai.com',
  })
  assert.throws(
    () => registry.consume({ state: other.state, browserBinding: 'different-browser-binding-value-that-is-long-enough' }),
    (error) => error.code === 'oauth_session_mismatch',
  )
  assert.equal(
    registry.consume({ state: other.state, browserBinding: other.browserBinding }).accountId,
    'work',
    'a wrong-browser callback must not burn the real user transaction',
  )
  assert.throws(
    () => registry.consume({ state: other.state, browserBinding: other.browserBinding }),
    (error) => error.code === 'oauth_state_expired',
  )
  const expires = new OAuthTransactionRegistry({ now: () => now, ttlMs: 10 })
  const expiring = expires.begin({
    providerId: 'openai', accountId: 'personal', sessionId: 'session-token-with-enough-entropy',
    metadata, clientId: 'client-id', redirectUri: 'https://aetheris.example.test/oauth/callback',
    scopes: ['models.read'], audience: 'https://api.openai.com',
  })
  now += 11
  assert.throws(
    () => expires.consume({ state: expiring.state, browserBinding: expiring.browserBinding }),
    (error) => error.code === 'oauth_state_expired',
  )
})

test('OIDC ID token signature and required claims are validated against JWKS', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'signing-key-1', use: 'sig', alg: 'RS256' }
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'signing-key-1' })).toString('base64url')
  const now = 1_800_000_000_000
  const nonce = 'nonce-generated-by-the-transaction'
  const claims = Buffer.from(JSON.stringify({
    iss: metadata.issuer, aud: 'client-id', sub: 'provider-subject-1',
    exp: Math.floor(now / 1000) + 3600, iat: Math.floor(now / 1000),
    nonce, email: 'person@example.test',
  })).toString('base64url')
  const input = header + '.' + claims
  const token = input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')
  const verify = (candidate) => verifyOidcIdToken(candidate, {
    issuer: metadata.issuer, clientId: 'client-id', nonce, jwksUri: metadata.jwks_uri, now: () => now,
    fetchImpl: async () => response({ keys: [jwk] }),
  })
  const identity = await verify(token)
  assert.equal(identity.subject, 'provider-subject-1')
  assert.equal(identity.email, 'person@example.test')
  await assert.rejects(
    () => verifyOidcIdToken(token, {
      issuer: metadata.issuer, clientId: 'client-id', nonce: 'wrong-nonce', jwksUri: metadata.jwks_uri, now: () => now,
      fetchImpl: async () => response({ keys: [jwk] }),
    }),
    (error) => error.code === 'oidc_claims_invalid',
  )
  await assert.rejects(
    () => verifyOidcIdToken(token, {
      issuer: 'https://wrong.example.test', clientId: 'client-id', nonce, jwksUri: metadata.jwks_uri, now: () => now,
      fetchImpl: async () => response({ keys: [jwk] }),
    }),
    (error) => error.code === 'oidc_claims_invalid',
  )
  const corrupted = input + '.' + Buffer.from('invalid-signature').toString('base64url')
  await assert.rejects(() => verify(corrupted), (error) => error.code === 'oidc_signature_invalid')
})

test('authorization-code exchange sends PKCE verifier and validates the token response', async () => {
  let posted
  const tokens = await exchangeAuthorizationCode({
    tokenEndpoint: metadata.token_endpoint,
    code: 'one-time-code',
    codeVerifier: 'a-secure-pkce-verifier-value',
    redirectUri: 'https://aetheris.example.test/oauth/callback',
    clientId: 'client-id',
    clientSecret: 'client-secret',
    tokenAuthMethods: ['client_secret_post'],
    fetchImpl: async (_url, options) => {
      posted = new URLSearchParams(options.body)
      return response({ access_token: 'synthetic-access-token', refresh_token: 'synthetic-refresh-token', token_type: 'Bearer', expires_in: 3600, scope: 'openid models.read' })
    },
  })
  assert.equal(posted.get('grant_type'), 'authorization_code')
  assert.equal(posted.get('code_verifier'), 'a-secure-pkce-verifier-value')
  assert.equal(posted.get('client_id'), 'client-id')
  assert.equal(posted.get('client_secret'), 'client-secret')
  assert.equal(tokens.accessToken, 'synthetic-access-token')
  assert.equal(tokens.refreshToken, 'synthetic-refresh-token')
  assert.equal(tokens.expiresAt > Date.now(), true)
})

test('OIDC rejects unsupported advertised token endpoint authentication methods', async () => {
  await assert.rejects(
    () => exchangeAuthorizationCode({
      tokenEndpoint: metadata.token_endpoint, code: 'one-time-code', codeVerifier: 'a-secure-pkce-verifier-value',
      redirectUri: 'https://aetheris.example.test/oauth/callback', clientId: 'client-id', clientSecret: 'client-secret',
      tokenAuthMethods: ['private_key_jwt'], fetchImpl: async () => { throw new Error('must not make a request') },
    }),
    (error) => error.code === 'oauth_client_auth_unsupported',
  )
})

test('refresh token is rotated and cannot expand a previously granted scope set', async () => {
  let posted
  const refreshed = await refreshOAuthTokens({
    tokenEndpoint: metadata.token_endpoint,
    refreshToken: 'synthetic-old-refresh-token',
    clientId: 'client-id',
    clientSecret: 'synthetic-client-secret',
    grantedScopes: ['openid', 'models.read'],
    tokenAuthMethods: ['client_secret_post'],
    now: () => 1_800_000_000_000,
    fetchImpl: async (_url, options) => {
      posted = new URLSearchParams(options.body)
      return response({ access_token: 'synthetic-new-access-token', refresh_token: 'synthetic-new-refresh-token', expires_in: 1800, scope: 'openid models.read' })
    },
  })
  assert.equal(posted.get('grant_type'), 'refresh_token')
  assert.equal(posted.get('refresh_token'), 'synthetic-old-refresh-token')
  assert.equal(refreshed.refreshToken, 'synthetic-new-refresh-token')
  assert.equal(refreshed.expiresAt, 1_800_001_800_000)
  await assert.rejects(
    () => refreshOAuthTokens({
      tokenEndpoint: metadata.token_endpoint, refreshToken: 'synthetic-old-refresh-token', clientId: 'client-id', tokenAuthMethods: ['none'],
      grantedScopes: ['openid', 'models.read'],
      fetchImpl: async () => response({ access_token: 'synthetic-new-access-token', expires_in: 3600, scope: 'openid admin.write' }),
    }),
    (error) => error.code === 'oauth_scope_escalation',
  )
  const unchanged = await refreshOAuthTokens({
    tokenEndpoint: metadata.token_endpoint, refreshToken: 'synthetic-stable-refresh-token', clientId: 'client-id', tokenAuthMethods: ['none'],
    fetchImpl: async () => response({ access_token: 'synthetic-access-token', expires_in: 3600 }),
  })
  assert.equal(unchanged.refreshToken, 'synthetic-stable-refresh-token', 'providers which omit rotation do not erase a valid refresh token')
})

test('concurrent refreshes for one account are single-flight and persist rotated credentials', async () => {
  const coordinator = new OAuthRefreshCoordinator()
  let requests = 0
  let persisted = 0
  const args = {
    tokenEndpoint: metadata.token_endpoint, refreshToken: 'synthetic-refresh-token', clientId: 'client-id', tokenAuthMethods: ['none'],
    fetchImpl: async () => {
      requests += 1
      await new Promise((resolve) => setTimeout(resolve, 5))
      return response({ access_token: 'synthetic-access-token', refresh_token: 'synthetic-rotated-token', expires_in: 3600 })
    },
  }
  const persist = async (tokens) => { assert.equal(tokens.refreshToken, 'synthetic-rotated-token'); persisted += 1 }
  const [a, b] = await Promise.all([
    coordinator.refresh('openai:personal', args, persist),
    coordinator.refresh('openai:personal', args, persist),
  ])
  assert.equal(requests, 1)
  assert.equal(persisted, 1)
  assert.deepEqual(a, b)
})

test('vendor revocation reports unsupported endpoints and performs explicit RFC 7009 revocation', async () => {
  assert.deepEqual(await revokeOAuthToken({ token: 'synthetic-refresh-token' }), {
    supported: false, revoked: false, reason: 'no_vendor_revocation_endpoint',
  })
  let posted
  const result = await revokeOAuthToken({
    revocationEndpoint: metadata.revocation_endpoint,
    token: 'synthetic-refresh-token',
    clientId: 'client-id',
    clientSecret: 'synthetic-client-secret',
    tokenAuthMethods: ['client_secret_post'],
    fetchImpl: async (_url, options) => { posted = new URLSearchParams(options.body); return response({}, 200) },
  })
  assert.deepEqual(result, { supported: true, revoked: true })
  assert.equal(posted.get('token'), 'synthetic-refresh-token')
  assert.equal(posted.get('token_type_hint'), 'refresh_token')
})

test('independent authentication probes test multiple allow-listed resources using GET only', async () => {
  const calls = []
  const report = await probeOAuthConnection({
    userinfoProbeUrl: metadata.userinfo_endpoint,
    allowedUserinfoHosts: ['openidconnect.googleapis.com'],
    resourceProbeUrls: ['https://api.openai.com/v1/models', 'https://status.api.openai.com/v1/health'],
    allowedResourceHosts: ['api.openai.com', 'status.api.openai.com'],
    accessToken: 'synthetic-probe-access-token',
    fetchImpl: async (url, options) => {
      calls.push({ url, method: options.method })
      return response({ data: [] })
    },
  })
  assert.equal(report.qualified, true)
  assert.equal(report.inferenceExecuted, false)
  assert.equal(calls.length, 3)
  assert.ok(calls.every((call) => call.method === 'GET'))
  assert.deepEqual(report.results.map((item) => item.probe), ['userinfo', 'resource', 'resource_2'])

  const partial = await probeOAuthConnection({
    userinfoProbeUrl: metadata.userinfo_endpoint,
    allowedUserinfoHosts: ['openidconnect.googleapis.com'],
    resourceProbeUrls: ['https://api.openai.com/v1/models', 'https://status.api.openai.com/v1/health'],
    allowedResourceHosts: ['api.openai.com', 'status.api.openai.com'],
    accessToken: 'synthetic-probe-access-token',
    fetchImpl: async (url) => url.includes('userinfo') ? response({}, 503) : url.includes('status.') ? response({}, 401) : response({ data: [] }),
  })
  assert.equal(partial.results.length, 3)
  assert.equal(partial.results[0].authenticated, false)
  assert.equal(partial.results[1].authenticated, true)
  assert.equal(partial.results[2].authenticated, false)
  assert.equal(partial.qualified, true, 'one failed probe does not suppress independent successes')

  await assert.rejects(
    () => probeOAuthConnection({
      accessToken: 'synthetic-probe-access-token',
      resourceProbeUrls: ['https://evil.example.test/models'],
      allowedResourceHosts: ['api.openai.com'],
      fetchImpl: async () => { throw new Error('must not send a token to an unlisted host') },
    }),
    (error) => error.code === 'oauth_probe_host_rejected',
  )
  await assert.rejects(
    () => probeOAuthConnection({
      accessToken: 'synthetic-probe-access-token',
      resourceProbeUrls: ['https://api.openai.com/models', 'http://api.openai.com/private'],
      allowedResourceHosts: ['api.openai.com'],
      fetchImpl: async () => { throw new Error('the whole plan must be validated before any request') },
    }),
    (error) => error.code === 'invalid_oauth_metadata',
  )
})

test('managed CLI credential renewal is single-flight per saved connection', async () => {
  const coordinator = new ManagedCredentialRefreshCoordinator()
  let renewals = 0
  const operation = async () => {
    renewals += 1
    await new Promise((resolve) => setTimeout(resolve, 5))
    return { credentialUpdated: true }
  }
  const [a, b] = await Promise.all([
    coordinator.refresh('vertex-engineering', operation),
    coordinator.refresh('vertex-engineering', operation),
  ])
  assert.equal(renewals, 1)
  assert.deepEqual(a, b)
})


test('Google ADC, AWS SSO and Entra acquisition use explicit CLI arguments and do not persist credentials', async () => {
  const calls = []
  const runCommand = async (command, args) => {
    calls.push({ command, args })
    if (command === 'gcloud') return { stdout: 'synthetic-google-access-token' }
    if (command === 'aws') return { stdout: JSON.stringify({
      Version: 1, AccessKeyId: 'synthetic-access-key', SecretAccessKey: 'synthetic-secret-key',
      SessionToken: 'synthetic-session-token', Expiration: new Date(1_800_003_600_000).toISOString(),
    }) }
    return { stdout: JSON.stringify({
      accessToken: 'synthetic-entra-access-token', expires_on: '1800003600',
      tenant: 'example-tenant', subscription: 'example-subscription',
    }) }
  }
  const google = await acquireGoogleAdc({ scopes: ['https://www.googleapis.com/auth/cloud-platform'], runCommand, now: () => 1_800_000_000_000 })
  const aws = await acquireAwsSsoCredentials({ profile: 'engineering', runCommand, now: () => 1_800_000_000_000 })
  const entra = await acquireEntraCliToken({ scope: 'https://graph.microsoft.com/.default', tenantId: 'example-tenant', runCommand, now: () => 1_800_000_000_000 })
  assert.equal(google.source, 'google_adc')
  assert.equal(google.persisted, false)
  assert.equal(aws.source, 'aws_sso_cli')
  assert.equal(aws.persisted, false)
  assert.equal(entra.source, 'entra_cli')
  assert.equal(entra.persisted, false)
  assert.deepEqual(calls.map((call) => call.command), ['gcloud', 'aws', 'az'])
  assert.ok(calls[0].args.includes('auth'))
  assert.ok(calls[1].args.includes('--profile'))
  assert.ok(calls[2].args.includes('--scope'))
  await assert.rejects(() => acquireAwsSsoCredentials({ profile: '../bad', runCommand }), (error) => error.code === 'aws_profile_invalid')
  await assert.rejects(() => acquireEntraCliToken({ scope: 'bad scope', runCommand }), (error) => error.code === 'entra_scope_invalid')
})
