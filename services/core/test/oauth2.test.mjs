import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createSign, generateKeyPairSync } from 'node:crypto'
import {
  createOAuthRefreshRequest,
  createOAuthRevocationRequest,
  createProviderRevocationRequest,
  createOAuthTokenRequest,
  createOAuthTransaction,
  discoverOIDC,
  normalizeOAuthScopes,
  validateOAuthClientConfig,
  validateOAuthTokenResponse,
  validateOIDCDiscovery,
  validateOIDCJwks,
  validateOIDCIDToken,
} from '../src/online/oauth2.mjs'

const origins = ['https://id.example.test', 'https://keys.example.test']
const config = (patch = {}) => ({
  providerId: 'test-idp',
  clientId: 'client-123',
  clientSecret: 'secret-456',
  clientAuthMethod: 'client_secret_basic',
  authorizationEndpoint: 'https://id.example.test/oauth/authorize',
  tokenEndpoint: 'https://id.example.test/oauth/token',
  redirectUri: 'https://ragam.example.test/api/provider-auth/test-idp/callback',
  issuer: 'https://id.example.test',
  jwksUri: 'https://keys.example.test/jwks',
  revocationEndpoint: 'https://id.example.test/oauth/revoke',
  revocationProtocol: 'rfc7009',
  allowedOrigins: origins,
  oidc: true,
  scopes: ['openid', 'profile', 'email'],
  ...patch,
})
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
function signedIdToken(privateKey, claims, header = { alg: 'RS256', kid: 'test-key', typ: 'JWT' }) {
  const input = `${encode(header)}.${encode(claims)}`
  const signer = createSign('RSA-SHA256')
  signer.update(input)
  signer.end()
  return `${input}.${signer.sign(privateKey).toString('base64url')}`
}
const testTime = 1_800_000_000_000

test('OAuth configuration requires explicit HTTPS origins and valid OIDC settings', () => {
  const parsed = validateOAuthClientConfig(config())
  assert.equal(parsed.providerId, 'test-idp')
  assert.deepEqual(parsed.scopes, ['email', 'openid', 'profile'])
  assert.throws(() => validateOAuthClientConfig(config({ allowedOrigins: [] })), { code: 'oauth_invalid_configuration' })
  assert.throws(() => validateOAuthClientConfig(config({ tokenEndpoint: 'http://id.example.test/token' })), { code: 'oauth_invalid_configuration' })
  assert.throws(() => validateOAuthClientConfig(config({ tokenEndpoint: 'https://attacker.example/token' })), { code: 'oauth_endpoint_not_allowed' })
  assert.throws(() => validateOAuthClientConfig(config({ oidc: true, scopes: ['profile'] })), { code: 'oauth_invalid_scopes' })
  assert.throws(() => validateOAuthClientConfig(config({ providerId: '../admin' })), { code: 'oauth_invalid_configuration' })
  assert.throws(() => validateOAuthClientConfig(config({ clientAuthMethod: 'none' })), { code: 'oauth_invalid_configuration' })
})

test('scope normalization is exact, sorted, unique and rejects malformed values', () => {
  assert.deepEqual(normalizeOAuthScopes(['profile', 'openid', 'profile']), ['openid', 'profile'])
  assert.throws(() => normalizeOAuthScopes(['profile admin']), { code: 'oauth_invalid_scopes' })
  assert.throws(() => normalizeOAuthScopes(['bad\u0000scope']), { code: 'oauth_invalid_scopes' })
  assert.throws(() => normalizeOAuthScopes(Array.from({ length: 65 }, (_, i) => `scope-${i}`)), { code: 'oauth_invalid_scopes' })
})

test('authorization transaction uses code flow, PKCE S256, state and OIDC nonce', () => {
  const client = config()
  const transaction = createOAuthTransaction(client, {
    state: 's'.repeat(43),
    verifier: 'v'.repeat(64),
    nonce: 'n'.repeat(43),
  })
  const url = new URL(transaction.authorizationUrl)
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('client_id'), client.clientId)
  assert.equal(url.searchParams.get('redirect_uri'), client.redirectUri)
  assert.equal(url.searchParams.get('scope'), 'email openid profile')
  assert.equal(url.searchParams.get('state'), 's'.repeat(43))
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update('v'.repeat(64)).digest('base64url'))
  assert.equal(url.searchParams.get('nonce'), 'n'.repeat(43))
  assert.equal(transaction.verifier, 'v'.repeat(64))
  assert.throws(() => createOAuthTransaction(client, { state: 'short', verifier: 'v'.repeat(64), nonce: 'n'.repeat(43) }), { code: 'oauth_invalid_transaction' })
  assert.throws(() => createOAuthTransaction(config({ authorizationEndpoint: 'https://id.example.test/authorize?state=attacker' })), { code: 'oauth_invalid_configuration' })
})


test('authorization code, refresh and revocation requests use bounded form-encoded payloads', () => {
  const client = config()
  const exchange = createOAuthTokenRequest(client, { code: 'code-123', verifier: 'v'.repeat(64) })
  assert.equal(exchange.method, 'POST')
  assert.equal(exchange.contentType, 'application/x-www-form-urlencoded')
  assert.equal(new URL(exchange.url).origin, 'https://id.example.test')
  assert.equal(exchange.headers.authorization, `Basic ${Buffer.from('client-123:secret-456').toString('base64')}`)
  const fields = new URLSearchParams(exchange.body)
  assert.equal(fields.get('grant_type'), 'authorization_code')
  assert.equal(fields.has('client_id'), false, 'Basic authentication must not duplicate client credentials in the form body')
  assert.equal(fields.get('code'), 'code-123')
  assert.equal(fields.get('code_verifier'), 'v'.repeat(64))
  assert.equal(fields.has('client_secret'), false)
  assert.throws(() => createOAuthTokenRequest(client, { code: 'bad code', verifier: 'v'.repeat(64) }), { code: 'oauth_invalid_code' })
  assert.throws(() => createOAuthTokenRequest(client, { code: 'code', verifier: 'short' }), { code: 'oauth_invalid_transaction' })

  const refresh = createOAuthRefreshRequest(client, 'refresh-token')
  assert.equal(new URLSearchParams(refresh.body).get('grant_type'), 'refresh_token')
  assert.equal(new URLSearchParams(refresh.body).get('refresh_token'), 'refresh-token')
  assert.equal(refresh.headers.authorization, exchange.headers.authorization)

  const revoke = createOAuthRevocationRequest(client, 'refresh-token')
  assert.equal(revoke.url, client.revocationEndpoint)
  assert.equal(new URLSearchParams(revoke.body).get('token_type_hint'), 'refresh_token')
  assert.equal(createOAuthRevocationRequest(config({ revocationEndpoint: null, revocationProtocol: null }), 'refresh-token'), null)
  assert.throws(() => createOAuthRefreshRequest(client, ''), { code: 'oauth_invalid_refresh_token' })
})

test('client_secret_post authenticates only in the request body', () => {
  const client = config({ clientAuthMethod: 'client_secret_post' })
  const request = createOAuthTokenRequest(client, { code: 'code-123', verifier: 'v'.repeat(64) })
  assert.equal(request.headers.authorization, undefined)
  const fields = new URLSearchParams(request.body)
  assert.equal(fields.get('client_id'), client.clientId)
  assert.equal(fields.get('client_secret'), client.clientSecret)
})

test('public OAuth clients use PKCE without leaking a client secret', () => {
  const client = config({ clientSecret: null, clientAuthMethod: 'none', oidc: false, issuer: undefined, jwksUri: undefined, scopes: ['read'] })
  const request = createOAuthTokenRequest(client, { code: 'authorization-code', verifier: 'v'.repeat(64) })
  assert.deepEqual(request.headers, {})
  const fields = new URLSearchParams(request.body)
  assert.equal(fields.get('client_id'), client.clientId)
  assert.equal(fields.get('client_secret'), null)
  assert.equal(fields.get('code_verifier'), 'v'.repeat(64))
  assert.equal(fields.get('redirect_uri'), client.redirectUri)
})


test('provider-specific authorization parameters and comma-separated token scopes are normalized', () => {
  const client = config({
    authorizationParams: { access_type: 'offline', prompt: 'consent' },
    scopeResponseSeparator: ',',
    tokenParams: { resource: 'https://graph.example.test' },
    refreshParams: { resource: 'https://graph.example.test' },
  })
  const transaction = createOAuthTransaction(client)
  const authUrl = new URL(transaction.authorizationUrl)
  assert.equal(authUrl.searchParams.get('access_type'), 'offline')
  assert.equal(authUrl.searchParams.get('prompt'), 'consent')
  const request = createOAuthTokenRequest(client, { code: 'code-123', verifier: transaction.verifier })
  assert.equal(new URLSearchParams(request.body).get('resource'), 'https://graph.example.test')
  const parsed = validateOAuthTokenResponse({
    access_token: 'access',
    token_type: 'Bearer',
    expires_in: 3600,
    refresh_token: 'refresh',
    refresh_token_expires_in: 7200,
    scope: 'read:user,user:email',
  }, { scopeResponseSeparator: client.scopeResponseSeparator })
  assert.deepEqual(parsed.scopes, ['read:user', 'user:email'])
  assert.equal(parsed.refreshExpiresIn, 7200)
  const commaScopes = validateOAuthTokenResponse({ access_token: 'access', token_type: 'Bearer', scope: 'read:user, user:email' }, { scopeResponseSeparator: ',' })
  assert.deepEqual(commaScopes.scopes, ['read:user', 'user:email'])
  const refresh = createOAuthRefreshRequest(client, 'refresh')
  assert.equal(new URLSearchParams(refresh.body).get('resource'), 'https://graph.example.test')
  assert.throws(() => validateOAuthClientConfig(config({ authorizationParams: { redirect_uri: 'https://attacker.example' } })), { code: 'oauth_invalid_configuration' })
  assert.throws(() => validateOAuthClientConfig(config({ tokenParams: { client_secret: 'override' } })), { code: 'oauth_invalid_configuration' })
})


test('Google token revocation uses its token-only form contract', () => {
  const client = validateOAuthClientConfig(config({
    providerId: 'google',
    clientAuthMethod: 'client_secret_post',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    issuer: 'https://accounts.google.com',
    jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
    revocationEndpoint: 'https://oauth2.googleapis.com/revoke',
    revocationProtocol: null,
    revocationMode: 'google_token',
    allowedOrigins: ['https://accounts.google.com', 'https://oauth2.googleapis.com', 'https://www.googleapis.com'],
    scopes: ['openid', 'email'],
  }))
  const request = createProviderRevocationRequest(client, 'google-refresh-token', 'refresh_token')
  assert.equal(request.method, 'POST')
  assert.equal(request.url, 'https://oauth2.googleapis.com/revoke')
  assert.equal(new URLSearchParams(request.body).get('token'), 'google-refresh-token')
  assert.equal([...new URLSearchParams(request.body).keys()].length, 1)
  assert.equal(request.headers.authorization, undefined)
})

test('GitHub OAuth App grant revocation uses Basic authentication and DELETE', () => {
  const client = validateOAuthClientConfig(config({
    providerId: 'github',
    clientAuthMethod: 'client_secret_post',
    authorizationEndpoint: 'https://github.com/login/oauth/authorize',
    tokenEndpoint: 'https://github.com/login/oauth/access_token',
    oidc: false,
    issuer: undefined,
    jwksUri: undefined,
    revocationEndpoint: 'https://api.github.com/applications/client-123/grant',
    revocationProtocol: null,
    revocationMode: 'github_oauth_app_grant',
    allowedOrigins: ['https://github.com', 'https://api.github.com'],
    scopes: ['read:user'],
  }))
  const request = createProviderRevocationRequest(client, 'github-access-token', 'access_token')
  assert.equal(request.method, 'DELETE')
  assert.equal(request.url, 'https://api.github.com/applications/client-123/grant')
  assert.equal(request.headers.authorization, `Basic ${Buffer.from('client-123:secret-456').toString('base64')}`)
  assert.deepEqual(JSON.parse(request.body), { access_token: 'github-access-token' })
  assert.equal(request.allowEmpty, true)
})

test('GitLab OAuth revocation supplies client credentials and token as form fields', () => {
  const client = validateOAuthClientConfig(config({
    providerId: 'gitlab',
    clientAuthMethod: 'client_secret_post',
    authorizationEndpoint: 'https://gitlab.com/oauth/authorize',
    tokenEndpoint: 'https://gitlab.com/oauth/token',
    oidc: false,
    issuer: undefined,
    jwksUri: undefined,
    revocationEndpoint: 'https://gitlab.com/oauth/revoke',
    revocationProtocol: null,
    revocationMode: 'gitlab_oauth',
    allowedOrigins: ['https://gitlab.com'],
    scopes: ['read_user'],
  }))
  const request = createProviderRevocationRequest(client, 'gitlab-refresh-token', 'refresh_token')
  const fields = new URLSearchParams(request.body)
  assert.equal(request.method, 'POST')
  assert.equal(fields.get('client_id'), 'client-123')
  assert.equal(fields.get('client_secret'), 'secret-456')
  assert.equal(fields.get('token'), 'gitlab-refresh-token')
})


test('Auth0 refresh-token revocation sends the issuing client credentials', () => {
  const client = validateOAuthClientConfig(config({
    providerId: 'auth0',
    revocationEndpoint: 'https://id.example.test/oauth/revoke',
    revocationProtocol: null,
    revocationMode: 'auth0_oauth_revoke',
  }))
  const request = createProviderRevocationRequest(client, 'auth0-refresh-token', 'refresh_token')
  const fields = new URLSearchParams(request.body)
  assert.equal(request.method, 'POST')
  assert.equal(fields.get('client_id'), client.clientId)
  assert.equal(fields.get('client_secret'), client.clientSecret)
  assert.equal(fields.get('token'), 'auth0-refresh-token')
})

test('Discord OAuth token revocation uses Basic client authentication', () => {
  const client = validateOAuthClientConfig(config({
    providerId: 'discord',
    oidc: false,
    issuer: undefined,
    jwksUri: undefined,
    authorizationEndpoint: 'https://discord.com/oauth2/authorize',
    tokenEndpoint: 'https://discord.com/api/oauth2/token',
    revocationEndpoint: 'https://discord.com/api/oauth2/token/revoke',
    revocationProtocol: null,
    revocationMode: 'discord_oauth_revoke',
    allowedOrigins: ['https://discord.com'],
    scopes: ['identify'],
  }))
  const request = createProviderRevocationRequest(client, 'discord-refresh-token', 'refresh_token')
  assert.equal(request.method, 'POST')
  assert.equal(request.headers.authorization, `Basic ${Buffer.from('client-123:secret-456').toString('base64')}`)
  assert.equal(new URLSearchParams(request.body).get('token'), 'discord-refresh-token')
})

test('Slack auth.revoke uses bearer access-token auth and checks a JSON revocation response', () => {
  const client = validateOAuthClientConfig(config({
    providerId: 'slack',
    oidc: false,
    issuer: undefined,
    jwksUri: undefined,
    authorizationEndpoint: 'https://slack.com/oauth/v2/authorize',
    tokenEndpoint: 'https://slack.com/api/oauth.v2.access',
    revocationEndpoint: 'https://slack.com/api/auth.revoke',
    revocationProtocol: null,
    revocationMode: 'slack_auth_revoke',
    allowedOrigins: ['https://slack.com'],
    scopes: ['chat:write'],
  }))
  const request = createProviderRevocationRequest(client, 'slack-access-token', 'access_token')
  assert.equal(request.method, 'GET')
  assert.equal(request.headers.authorization, 'Bearer slack-access-token')
  assert.equal(request.allowEmpty, false)
})

test('token responses are normalized and reject invalid token types and lifetimes', () => {
  const tokens = validateOAuthTokenResponse({ access_token: 'access', token_type: 'bearer', expires_in: 3600, refresh_token: 'refresh', scope: 'profile openid' })
  assert.equal(tokens.tokenType, 'Bearer')
  assert.equal(tokens.expiresIn, 3600)
  assert.deepEqual(tokens.scopes, ['openid', 'profile'])
  assert.throws(() => validateOAuthTokenResponse({ access_token: 'access', token_type: 'mac' }), { code: 'oauth_invalid_token_response' })
  assert.throws(() => validateOAuthTokenResponse({ access_token: 'access', token_type: 'Bearer', expires_in: -1 }), { code: 'oauth_invalid_token_response' })
  assert.throws(() => validateOAuthTokenResponse({ access_token: '', token_type: 'Bearer' }), { code: 'oauth_invalid_token_response' })
})

test('OIDC discovery pins issuer and every discovered endpoint to approved HTTPS origins', () => {
  const document = {
    issuer: 'https://id.example.test',
    authorization_endpoint: 'https://id.example.test/oauth/authorize',
    token_endpoint: 'https://id.example.test/oauth/token',
    jwks_uri: 'https://keys.example.test/jwks',
    userinfo_endpoint: 'https://id.example.test/oauth/userinfo',
    response_types_supported: ['code'],
    id_token_signing_alg_values_supported: ['RS256', 'HS256', 'none'],
  }
  const metadata = validateOIDCDiscovery(document, { issuer: 'https://id.example.test', allowedOrigins: origins })
  assert.equal(metadata.issuer, 'https://id.example.test')
  assert.deepEqual(metadata.idTokenSigningAlgorithms, ['RS256'])
  assert.equal(metadata.userinfoEndpoint, 'https://id.example.test/oauth/userinfo')
  assert.throws(() => validateOIDCDiscovery({ ...document, issuer: 'https://attacker.example' }, { issuer: 'https://id.example.test', allowedOrigins: origins }), { code: 'oidc_issuer_mismatch' })
  assert.throws(() => validateOIDCDiscovery({ ...document, jwks_uri: 'https://attacker.example/jwks' }, { issuer: 'https://id.example.test', allowedOrigins: origins }), { code: 'oauth_endpoint_not_allowed' })
  assert.throws(() => validateOIDCDiscovery({ ...document, userinfo_endpoint: 'https://attacker.example/userinfo' }, { issuer: 'https://id.example.test', allowedOrigins: origins }), { code: 'oauth_endpoint_not_allowed' })
  assert.throws(() => validateOIDCDiscovery({ ...document, response_types_supported: ['token'] }, { issuer: 'https://id.example.test', allowedOrigins: origins }), { code: 'oidc_unsupported_response_type' })
})

test('OIDC discovery fetches only the configured issuer path and its approved JWKS origin', async () => {
  const issuer = 'https://id.example.test/tenant/realm'
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'realm-key', alg: 'RS256', use: 'sig' }
  const document = {
    issuer,
    authorization_endpoint: 'https://id.example.test/tenant/realm/authorize',
    token_endpoint: 'https://id.example.test/tenant/realm/token',
    jwks_uri: 'https://keys.example.test/realm/jwks',
    response_types_supported: ['code'],
    id_token_signing_alg_values_supported: ['RS256'],
  }
  const requested = []
  const result = await discoverOIDC({
    issuer,
    allowedOrigins: origins,
    async request(url) {
      requested.push(url.href)
      return url.hostname === 'id.example.test' ? document : { keys: [jwk] }
    },
  })
  assert.deepEqual(requested, [
    'https://id.example.test/tenant/realm/.well-known/openid-configuration',
    'https://keys.example.test/realm/jwks',
  ])
  assert.equal(result.metadata.issuer, issuer)
  assert.equal(result.jwks.keys[0].kid, 'realm-key')
  await assert.rejects(discoverOIDC({ issuer: 'https://attacker.example', allowedOrigins: origins, request: async () => document }), { code: 'oauth_invalid_configuration' })
})

test('OIDC JWKS refuses private signing material, weak RSA keys and unsupported key sets', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = publicKey.export({ format: 'jwk' })
  assert.equal(validateOIDCJwks({ keys: [{ ...jwk, kid: 'public-key' }] }).keys.length, 1)
  assert.throws(() => validateOIDCJwks({ keys: [{ ...jwk, d: 'private-material' }] }), { code: 'oidc_invalid_jwks' })
  assert.throws(() => validateOIDCJwks({ keys: [] }), { code: 'oidc_invalid_jwks' })
  const weak = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'jwk' })
  assert.throws(() => validateOIDCJwks({ keys: [weak] }), { code: 'oidc_invalid_jwks' })
  assert.ok(privateKey)
})

test('OIDC ID tokens verify RS256 signature, issuer, audience, time bounds and nonce', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = publicKey.export({ format: 'jwk' })
  const now = testTime
  const claims = {
    iss: 'https://id.example.test',
    sub: 'subject-123',
    aud: 'client-123',
    exp: Math.floor(now / 1000) + 600,
    iat: Math.floor(now / 1000),
    nonce: 'expected-nonce',
  }
  const token = signedIdToken(privateKey, claims)
  const result = validateOIDCIDToken(token, {
    issuer: claims.iss, clientId: 'client-123', nonce: claims.nonce, jwks: { keys: [{ ...jwk, kid: 'test-key', use: 'sig', alg: 'RS256' }] }, now,
  })
  assert.equal(result.subject, 'subject-123')
  assert.equal(result.expiresAt, claims.exp * 1000)
  assert.throws(() => validateOIDCIDToken(token, { issuer: claims.iss, clientId: 'client-123', nonce: claims.nonce, jwks: { keys: [{ ...jwk, kid: 'test-key' }] }, algorithms: ['ES256'], now }), { code: 'oidc_unsupported_algorithm' })
  assert.throws(() => validateOIDCIDToken(token, { issuer: 'https://wrong.example', clientId: 'client-123', nonce: claims.nonce, jwks: { keys: [{ ...jwk, kid: 'test-key' }] }, now }), { code: 'oidc_invalid_claims' })
  assert.throws(() => validateOIDCIDToken(token, { issuer: claims.iss, clientId: 'wrong-client', nonce: claims.nonce, jwks: { keys: [{ ...jwk, kid: 'test-key' }] }, now }), { code: 'oidc_invalid_audience' })
  assert.throws(() => validateOIDCIDToken(token, { issuer: claims.iss, clientId: 'client-123', nonce: 'other-nonce', jwks: { keys: [{ ...jwk, kid: 'test-key' }] }, now }), { code: 'oidc_nonce_mismatch' })
  assert.throws(() => validateOIDCIDToken(token, { issuer: claims.iss, clientId: 'client-123', nonce: claims.nonce, jwks: { keys: [{ ...jwk, kid: 'wrong-key' }] }, now }), { code: 'oidc_signing_key_not_found' })
  const tokenParts = token.split('.')
  const badSignature = Buffer.from(tokenParts[2], 'base64url'); badSignature[0] ^= 1
  const tampered = `${tokenParts[0]}.${tokenParts[1]}.${badSignature.toString('base64url')}`
  assert.throws(() => validateOIDCIDToken(tampered, { issuer: claims.iss, clientId: 'client-123', nonce: claims.nonce, jwks: { keys: [{ ...jwk, kid: 'test-key' }] }, now }), { code: 'oidc_invalid_signature' })
  assert.throws(() => validateOIDCIDToken(signedIdToken(privateKey, { ...claims, exp: Math.floor(now / 1000) - 1000 }), {
    issuer: claims.iss, clientId: 'client-123', nonce: claims.nonce, jwks: { keys: [{ ...jwk, kid: 'test-key' }] }, now,
  }), { code: 'oidc_token_expired' })
})

test('provider-specific revocation contracts require confidential client credentials where the vendor requires them', () => {
  const base = {
    providerId: 'github', clientId: 'client-id', clientSecret: 'client-secret', clientAuthMethod: 'client_secret_post',
    authorizationEndpoint: 'https://id.example.test/authorize',
    tokenEndpoint: 'https://id.example.test/token',
    redirectUri: 'https://ragam.example.test/callback',
    allowedOrigins: origins, scopes: ['read:user'], oidc: false,
    revocationEndpoint: 'https://id.example.test/revoke',
  }
  assert.throws(() => validateOAuthClientConfig({ ...base, clientSecret: null, clientAuthMethod: 'none', revocationMode: 'github_oauth_app_grant' }), { code: 'oauth_invalid_configuration' })
  assert.throws(() => validateOAuthClientConfig({ ...base, providerId: 'discord', clientSecret: null, clientAuthMethod: 'none', revocationMode: 'discord_oauth_revoke' }), { code: 'oauth_invalid_configuration' })
  assert.throws(() => validateOAuthClientConfig({ ...base, providerId: 'gitlab', clientSecret: null, clientAuthMethod: 'none', revocationMode: 'gitlab_oauth' }), { code: 'oauth_invalid_configuration' })
})
