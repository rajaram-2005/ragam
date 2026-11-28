import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { generateKeyPairSync } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OnlineStore } from '../src/online/store.mjs'
import { OAuthGrantStore } from '../src/online/oauth-grants.mjs'
import { GenericProviderOAuth } from '../src/online/generic-provider-oauth.mjs'
import { validateOAuthClientConfig } from '../src/online/oauth2.mjs'
import { parseOAuthProviderClients } from '../src/server.mjs'
import { PROVIDER_OAUTH_PROFILES, providerOAuthCatalog, providerOAuthProfile } from '../src/providers/provider-oauth-adapters.mjs'

const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-generic-oauth-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const session = { token: 'owner-session-fixture', accountId: 'owner-account-fixture', role: 'owner', expires: Date.now() + 60_000 }
const config = (patch = {}) => ({
  clientId: 'provider-client',
  clientSecret: null,
  clientAuthMethod: 'none',
  authorizationEndpoint: 'https://id.example.test/oauth/authorize',
  tokenEndpoint: 'https://id.example.test/oauth/token',
  scopes: ['read:user'],
  allowedOrigins: ['https://id.example.test'],
  oidc: false,
  ...patch,
})

function fixture(t, { providerId = 'github', provider = config(), response = { access_token: 'provider-access', token_type: 'Bearer', expires_in: 3600, scope: 'read:user' }, revocationResponse = { ok: true, revoked: true }, entraUserType = 'Member' } = {}) {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  const requests = []
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const fJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture-key', alg: 'RS256', use: 'sig' }
  const app = {
    store: vault,
    ledger: { record(event) { requests.push({ ledger: event }) } },
    async sessionFor() { return session },
    async revokeSessions(ownerAccountId) { requests.push({ localSessionRevocation: ownerAccountId }); return 3 },
    gateway: {
      async request(_config, path, options) {
        requests.push({ path, options })
        if (path === '/user') return { id: 123, login: 'fixture-user' }
        if (path === '/.well-known/openid-configuration') return {
          issuer: 'https://id.example.test',
          authorization_endpoint: 'https://id.example.test/oauth/authorize',
          token_endpoint: 'https://id.example.test/oauth/token',
          jwks_uri: 'https://keys.example.test/jwks',
          userinfo_endpoint: 'https://id.example.test/oauth/userinfo',
          response_types_supported: ['code'],
          id_token_signing_alg_values_supported: ['RS256'],
        }
        if (path === '/jwks') return { keys: [fJwk] }
        if (path === '/oauth/userinfo') return { sub: 'okta-subject-fixture' }
        if (path === '/api/auth.revoke') return revocationResponse
        if (path === '/api/auth.test') return { ok: true, user_id: 'U12345678', team_id: 'T12345678' }
        if (path.startsWith('/v1.0/me?')) return { id: 'entra-user', userType: entraUserType }
        if (path === '/v1.0/me') return { id: 'entra-user', userType: entraUserType }
        if (path === '/v1.0/me/revokeSignInSessions') return revocationResponse
        if (path !== '/oauth/token' && path !== '/oauth/revoke') throw new Error('unexpected OAuth endpoint')
        return response
      },
    },
  }
  const oauth = new GenericProviderOAuth(app, {
    grants,
    providers: { [providerId]: provider },
    publicOrigin: 'https://ragam.example.test',
  })
  return { oauth, grants, requests }
}


test('loopback HTTP callbacks are allowed only for local development redirects', () => {
  assert.equal(validateOAuthClientConfig({
    providerId: 'github', clientId: 'client',
    authorizationEndpoint: 'https://id.example.test/authorize',
    tokenEndpoint: 'https://id.example.test/token',
    redirectUri: 'http://127.0.0.1:8790/callback',
    allowedOrigins: ['https://id.example.test'], scopes: [],
  }).redirectUri, 'http://127.0.0.1:8790/callback')
  assert.throws(() => validateOAuthClientConfig({
    providerId: 'github', clientId: 'client',
    authorizationEndpoint: 'https://id.example.test/authorize',
    tokenEndpoint: 'https://id.example.test/token',
    redirectUri: 'http://ragam.example.test/callback',
    allowedOrigins: ['https://id.example.test'], scopes: [],
  }), { code: 'oauth_invalid_configuration' })
})

test('generic OAuth authorization binds state to browser and owner, then stores only encrypted grant tokens', async (t) => {
  const f = fixture(t)
  const started = await f.oauth.begin('github', session)
  const authorization = new URL(started.authorizationUrl)
  assert.equal(authorization.origin, 'https://id.example.test')
  assert.equal(authorization.searchParams.get('response_type'), 'code')
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(authorization.searchParams.get('scope'), 'read:user')
  const state = authorization.searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/provider-auth/github/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  const completed = await f.oauth.complete('github', req, callback)
  assert.equal(completed.location, 'https://ragam.example.test/#provider-identity-grant-saved')
  assert.equal(completed.grant.providerId, 'github')
  assert.equal(completed.grant.hasRefreshToken, false)
  assert.equal(JSON.stringify(completed.grant).includes('provider-access'), false)
  assert.deepEqual(f.oauth.list('github', session.accountId), [completed.grant])
  assert.equal(await f.oauth.accessToken('github', completed.grant.id, session.accountId, ['read:user']), 'provider-access')
  assert.equal(f.requests.filter((entry) => entry.path === '/oauth/token').length, 1)
  assert.equal(f.grants.tokens(completed.grant.id, session.accountId).accessToken, 'provider-access')
  assert.deepEqual(f.oauth.list('github', 'other-owner'), [])
  assert.equal(f.requests.some((entry) => entry.ledger?.detail?.providerId === 'github'), true)
})

test('generic OAuth rejects callback replay, cross-browser state, cross-host callbacks and non-owner starts', async (t) => {
  const f = fixture(t)
  await assert.rejects(f.oauth.begin('github', { ...session, role: 'member' }), { code: 'owner_required' })
  const started = await f.oauth.begin('github', session)
  const state = new URL(started.authorizationUrl).searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/provider-auth/github/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: '' } }
  await assert.rejects(f.oauth.complete('github', req, callback), { code: 'invalid_oauth_state' })
  assert.equal(f.requests.some((entry) => entry.path === '/oauth/token'), false)

  const next = await f.oauth.begin('github', session)
  const nextState = new URL(next.authorizationUrl).searchParams.get('state')
  const nextCallback = new URL(`https://ragam.example.test/api/provider-auth/github/callback?state=${nextState}&code=fixture-code`)
  const wrongHost = { headers: { host: 'attacker.example.test', cookie: next.cookie.split(';')[0] } }
  await assert.rejects(f.oauth.complete('github', wrongHost, nextCallback), { code: 'invalid_oauth_callback' })
  const validReq = { headers: { host: 'ragam.example.test', cookie: next.cookie.split(';')[0] } }
  await f.oauth.complete('github', validReq, nextCallback)
  await assert.rejects(f.oauth.complete('github', validReq, nextCallback), { code: 'invalid_oauth_state' })
})

test('generic OAuth scopes are bounded and the provider response cannot grant unrequested scopes', async (t) => {
  const f = fixture(t, { provider: config({ scopes: ['read:user'] }), response: { access_token: 'provider-access', token_type: 'Bearer', expires_in: 3600, scope: 'read:user,admin:org' } })
  const started = await f.oauth.begin('github', session)
  const state = new URL(started.authorizationUrl).searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/provider-auth/github/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  await assert.rejects(f.oauth.complete('github', req, callback), { code: 'oauth_scope_escalation' })
  assert.deepEqual(f.oauth.list('github', session.accountId), [])
})

test('generic OAuth revocation reports unsupported vendor revocation without claiming it succeeded', async (t) => {
  const f = fixture(t)
  const started = await f.oauth.begin('github', session)
  const state = new URL(started.authorizationUrl).searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/provider-auth/github/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  const completed = await f.oauth.complete('github', req, callback)
  const result = await f.oauth.revoke('github', completed.grant.id, session.accountId)
  assert.deepEqual(result, { removed: true, vendorRevocation: 'unsupported' })
  assert.deepEqual(f.oauth.list('github', session.accountId), [])
})

test('OIDC providers use the pinned discovery userinfo endpoint for an independent identity probe', async (t) => {
  const f = fixture(t, {
    providerId: 'okta',
    provider: config({
      oidc: true,
      issuer: 'https://id.example.test',
      jwksUri: 'https://keys.example.test/jwks',
      allowedOrigins: ['https://id.example.test', 'https://keys.example.test'],
      scopes: ['openid', 'profile'],
    }),
  })
  const grant = f.grants.save({
    providerId: 'okta',
    ownerAccountId: session.accountId,
    scopes: ['openid', 'profile'],
    tokens: { accessToken: 'okta-access-token-fixture', tokenType: 'Bearer', expiresAt: Date.now() + 3_600_000 },
  })
  const result = await f.oauth.probe('okta', grant.id, session.accountId)
  assert.deepEqual(result, {
    providerId: 'okta',
    grantId: grant.id,
    authenticated: true,
    probeKind: 'oidc_userinfo',
    checkedAt: result.checkedAt,
  })
  const probe = f.requests.find((entry) => entry.path === '/oauth/userinfo')
  assert.equal(probe.options.headers.authorization, 'Bearer okta-access-token-fixture')
  assert.equal(probe.options.method, 'GET')
  assert.equal(f.requests.some((entry) => entry.path === '/.well-known/openid-configuration'), true)
  assert.equal(f.requests.some((entry) => entry.path === '/jwks'), true)
})

test('provider OAuth catalog advertises all requested providers without claiming live qualification', () => {
  assert.deepEqual(PROVIDER_OAUTH_PROFILES.map((entry) => entry.id), [
    'google', 'microsoft-entra', 'github', 'gitlab', 'okta', 'auth0',
    'keycloak', 'authentik', 'cloudflare-access', 'discord', 'slack',
  ])
  const catalog = providerOAuthCatalog(['google', 'github'])
  assert.equal(catalog.length, 11)
  assert.equal(catalog.find((entry) => entry.id === 'google').configured, true)
  assert.equal(catalog.find((entry) => entry.id === 'discord').configured, false)
  assert.equal(catalog.find((entry) => entry.id === 'github').qualification, 'fixture_only')
  assert.ok(providerOAuthProfile('microsoft-entra').special.includes('tenant_aware_sso'))
  assert.ok(providerOAuthProfile('google').special.includes('application_default_credentials'))
  assert.ok(providerOAuthProfile('github').special.includes('github_app_jwt'))
  assert.equal(providerOAuthProfile('unknown'), null)
})

test('generic OAuth applies provider profile scope formatting and refuses protocol mismatches', async (t) => {
  const f = fixture(t, {
    providerId: 'github',
    provider: config({ scopes: ['read:user', 'user:email'] }),
    response: { access_token: 'github-access', token_type: 'Bearer', expires_in: 3600, scope: 'read:user,user:email' },
  })
  const started = await f.oauth.begin('github', session)
  const authUrl = new URL(started.authorizationUrl)
  assert.equal(authUrl.searchParams.get('scope'), 'read:user user:email')
  const state = authUrl.searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/provider-auth/github/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  const completed = await f.oauth.complete('github', req, callback)
  assert.deepEqual(completed.grant.scopes, ['read:user', 'user:email'])
  assert.throws(() => new GenericProviderOAuth({ ...f.oauth.app }, {
    grants: f.grants, providers: { discord: config({ oidc: true, issuer: 'https://id.example.test', jwksUri: 'https://id.example.test/jwks' }) },
    publicOrigin: 'https://ragam.example.test',
  }), /does not use OIDC/)
})


test('provider identity probe verifies a provider-specific response without returning identity payloads or tokens', async (t) => {
  const f = fixture(t, {
    providerId: 'github',
    provider: config({
      allowedOrigins: ['https://id.example.test', 'https://api.github.com'],
      probeUrl: 'https://api.github.com/user',
      probeScopes: ['read:user'],
    }),
  })
  const started = await f.oauth.begin('github', session)
  const state = new URL(started.authorizationUrl).searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/provider-auth/github/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  const completed = await f.oauth.complete('github', req, callback)
  const probe = await f.oauth.probe('github', completed.grant.id, session.accountId)
  assert.equal(probe.authenticated, true)
  assert.equal(probe.probeKind, 'github_user')
  assert.equal(Object.hasOwn(probe, 'identity'), false)
  assert.equal(JSON.stringify(probe).includes('provider-access'), false)
  assert.equal(f.requests.some((entry) => entry.path === '/user' && entry.options.headers.authorization === 'Bearer provider-access'), true)
})

test('identity probes require an allowlisted HTTPS endpoint and a stored scope grant', (t) => {
  assert.throws(() => fixture(t, {
    providerId: 'github',
    provider: config({
      allowedOrigins: ['https://id.example.test'],
      probeUrl: 'https://attacker.example/user',
      probeScopes: ['read:user'],
    }),
  }), { code: 'oauth_endpoint_not_allowed' })
})

test('Cloudflare Access is reserved for the dedicated assertion adapter, not generic OAuth code flow', (t) => {
  const f = fixture(t)
  assert.throws(() => new GenericProviderOAuth(f.oauth.app, {
    grants: f.grants,
    providers: { 'cloudflare-access': config({ providerId: 'cloudflare-access', issuer: 'https://id.example.test', jwksUri: 'https://id.example.test/jwks', oidc: true, scopes: ['openid'] }) },
    publicOrigin: 'https://ragam.example.test',
  }), /dedicated identity\/assertion adapter/)
})


test('generic revocation requires the exact provider-qualified revocation mode', (t) => {
  const f = fixture(t)
  assert.throws(() => new GenericProviderOAuth(f.oauth.app, {
    grants: f.grants,
    providers: {
      github: config({
        revocationEndpoint: 'https://id.example.test/oauth/revoke',
        revocationProtocol: 'rfc7009',
      }),
    },
    publicOrigin: 'https://ragam.example.test',
  }), /qualified provider-specific revocation contract/)
  assert.equal(providerOAuthProfile('slack').probeMethod, 'POST')
  assert.deepEqual(providerOAuthProfile('discord').probeScopes, ['identify'])
})




test('Google OAuth defaults request offline access and use a configured userinfo probe', (t) => {
  const f = fixture(t, {
    providerId: 'google',
    provider: config({
      oidc: true,
      issuer: 'https://accounts.google.com',
      authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenEndpoint: 'https://oauth2.googleapis.com/token',
      jwksUri: 'https://www.googleapis.com/oauth2/v3/certs',
      allowedOrigins: [
        'https://accounts.google.com',
        'https://oauth2.googleapis.com',
        'https://www.googleapis.com',
        'https://openidconnect.googleapis.com',
      ],
      scopes: ['openid', 'email'],
    }),
  })
  const client = f.oauth.client('google')
  assert.equal(client.authorizationParams.access_type, 'offline')
  assert.equal(client.authorizationParams.include_granted_scopes, 'true')
  assert.equal(client.probeUrl, 'https://openidconnect.googleapis.com/v1/userinfo')
  assert.deepEqual(client.probeScopes, ['openid'])
})

test('Microsoft Entra requires tenant-specific OIDC and defaults to account selection and Graph identity probing', (t) => {
  const tenant = '123e4567-e89b-42d3-a456-426614174000'
  const authority = `https://login.microsoftonline.com/${tenant}`
  const f = fixture(t, {
    providerId: 'microsoft-entra',
    provider: config({
      oidc: true,
      issuer: `${authority}/v2.0`,
      authorizationEndpoint: `${authority}/oauth2/v2.0/authorize`,
      tokenEndpoint: `${authority}/oauth2/v2.0/token`,
      jwksUri: `${authority}/discovery/v2.0/keys`,
      allowedOrigins: ['https://login.microsoftonline.com', 'https://graph.microsoft.com'],
      scopes: ['openid', 'profile', 'User.Read'],
    }),
  })
  const client = f.oauth.client('microsoft-entra')
  assert.equal(client.authorizationParams.prompt, 'select_account')
  assert.equal(client.probeUrl, 'https://graph.microsoft.com/v1.0/me')
  assert.deepEqual(client.probeScopes, ['User.Read'])
  assert.throws(() => fixture(t, {
    providerId: 'microsoft-entra',
    provider: config({
      oidc: true,
      issuer: 'https://login.microsoftonline.com/common/v2.0',
      authorizationEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
      tokenEndpoint: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
      jwksUri: 'https://login.microsoftonline.com/common/discovery/v2.0/keys',
      allowedOrigins: ['https://login.microsoftonline.com'],
      scopes: ['openid', 'User.Read'],
    }),
  }), /tenant-specific v2.0 issuer/)
})

test('provider-specific revocation contracts are accepted only for their matching provider', (t) => {
  const f = fixture(t)
  const github = new GenericProviderOAuth(f.oauth.app, {
    grants: f.grants,
    providers: {
      github: config({
        clientSecret: 'github-client-secret',
        clientAuthMethod: 'client_secret_basic',
        allowedOrigins: ['https://id.example.test', 'https://api.github.com'],
        revocationEndpoint: 'https://api.github.com/applications/provider-client/grant',
        revocationMode: 'github_oauth_app_grant',
      }),
    },
    publicOrigin: 'https://ragam.example.test',
  })
  assert.equal(github.configured('github'), true)
  assert.throws(() => new GenericProviderOAuth(f.oauth.app, {
    grants: f.grants,
    providers: { github: config({ revocationEndpoint: 'https://id.example.test/revoke', revocationMode: 'slack_auth_revoke' }) },
    publicOrigin: 'https://ragam.example.test',
  }), /qualified provider-specific revocation contract|revocation mode does not match its qualified adapter contract/)
})

test('Slack token revocation validates vendor confirmation and reports refresh-token limits', async (t) => {
  const f = fixture(t, {
    providerId: 'slack',
    provider: config({
      allowedOrigins: ['https://id.example.test', 'https://slack.com'],
      revocationEndpoint: 'https://slack.com/api/auth.revoke',
      revocationProtocol: null,
      revocationMode: 'slack_auth_revoke',
      scopes: ['chat:write'],
    }),
    response: {
      access_token: 'slack-access-token',
      refresh_token: 'slack-refresh-token',
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'chat:write',
    },
  })
  const started = await f.oauth.begin('slack', session)
  const state = new URL(started.authorizationUrl).searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/provider-auth/slack/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  const grant = (await f.oauth.complete('slack', req, callback)).grant
  const revoked = await f.oauth.revoke('slack', grant.id, session.accountId)
  assert.deepEqual(revoked, { removed: true, vendorRevocation: 'partial_access_token_confirmed_refresh_token_not_confirmed' })
  assert.deepEqual(f.oauth.list('slack', session.accountId), [])
  assert.equal(f.requests.some((entry) => entry.path === '/api/auth.revoke' && entry.options.headers.authorization === 'Bearer slack-access-token'), true)
})

test('Slack grant remains stored if auth.revoke does not confirm revocation', async (t) => {
  const f = fixture(t, {
    providerId: 'slack',
    provider: config({
      allowedOrigins: ['https://id.example.test', 'https://slack.com'],
      revocationEndpoint: 'https://slack.com/api/auth.revoke',
      revocationProtocol: null,
      revocationMode: 'slack_auth_revoke',
      scopes: ['chat:write'],
    }),
    response: { access_token: 'slack-access', token_type: 'Bearer', scope: 'chat:write' },
    revocationResponse: { ok: false, revoked: false },
  })
  const started = await f.oauth.begin('slack', session)
  const state = new URL(started.authorizationUrl).searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/provider-auth/slack/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  const grant = (await f.oauth.complete('slack', req, callback)).grant
  await assert.rejects(f.oauth.revoke('slack', grant.id, session.accountId), { code: 'oauth_vendor_revocation_failed' })
  assert.equal(f.oauth.list('slack', session.accountId).length, 1)
})


test('Microsoft Entra broad session revocation requires confirmation and User.RevokeSessions.All', async (t) => {
  const f = fixture(t, {
    providerId: 'microsoft-entra',
    provider: config({
      oidc: true, issuer: 'https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/v2.0',
      jwksUri: 'https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/discovery/v2.0/keys',
      scopes: ['openid', 'User.Read', 'User.RevokeSessions.All'],
      allowedOrigins: ['https://id.example.test', 'https://graph.microsoft.com', 'https://login.microsoftonline.com'],
      revocationEndpoint: 'https://graph.microsoft.com/v1.0/me/revokeSignInSessions',
      revocationProtocol: null,
      revocationMode: 'entra_revoke_sessions',
      revocationScopes: ['User.Read', 'User.RevokeSessions.All'],
      probeScopes: ['User.Read'],
    }),
    response: {
      access_token: 'entra-access',
      refresh_token: 'entra-refresh',
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'User.Read User.RevokeSessions.All',
    },
    revocationResponse: { value: true },
  })
  const grant = f.grants.save({ providerId: 'microsoft-entra', ownerAccountId: session.accountId, scopes: ['openid', 'User.Read', 'User.RevokeSessions.All'], tokens: { accessToken: 'entra-access', refreshToken: 'entra-refresh', tokenType: 'Bearer', expiresAt: Date.now() + 3600_000 } })

  await assert.rejects(
    f.oauth.revokeEntraAllSessions('microsoft-entra', grant.id, session.accountId),
    { code: 'oauth_confirmation_required' },
  )
  await assert.rejects(
    f.oauth.revoke('microsoft-entra', grant.id, session.accountId),
    { code: 'oauth_confirmation_required' },
  )
  const result = await f.oauth.revokeEntraAllSessions('microsoft-entra', grant.id, session.accountId, { confirmAllSessions: true })
  assert.equal(result.vendorRevocation, 'confirmed_all_user_sessions')
  assert.equal(result.removed, true)
  assert.equal(result.coreSessionsRevoked, 3)
  assert.deepEqual(f.oauth.list('microsoft-entra', session.accountId), [])
  assert.ok(f.requests.some((entry) => entry.localSessionRevocation === session.accountId))
  const graph = f.requests.find((entry) => entry.path === '/v1.0/me/revokeSignInSessions')
  assert.equal(graph.options.method, 'POST')
  assert.equal(graph.options.headers.authorization, 'Bearer entra-access')
  assert.equal(graph.options.headers['content-type'], 'application/json')
})


test('Microsoft Entra all-session revocation refuses external guest accounts', async (t) => {
  const f = fixture(t, {
    providerId: 'microsoft-entra',
    provider: config({
      oidc: true, issuer: 'https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/v2.0',
      jwksUri: 'https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/discovery/v2.0/keys',
      scopes: ['openid', 'User.Read', 'User.RevokeSessions.All'],
      allowedOrigins: ['https://id.example.test', 'https://graph.microsoft.com', 'https://login.microsoftonline.com'],
      revocationEndpoint: 'https://graph.microsoft.com/v1.0/me/revokeSignInSessions',
      revocationProtocol: null,
      revocationMode: 'entra_revoke_sessions',
      revocationScopes: ['User.Read', 'User.RevokeSessions.All'],
      probeScopes: ['User.Read'],
    }),
    entraUserType: 'Guest',
  })
  const grant = f.grants.save({
    providerId: 'microsoft-entra',
    ownerAccountId: session.accountId,
    scopes: ['User.Read', 'User.RevokeSessions.All'],
    tokens: {
      accessToken: 'entra-access',
      tokenType: 'Bearer',
      refreshToken: 'entra-refresh',
      expiresAt: Date.now() + 3_600_000,
    },
  })
  await assert.rejects(
    f.oauth.revokeEntraAllSessions('microsoft-entra', grant.id, session.accountId, { confirmAllSessions: true }),
    { code: 'oauth_external_user_revocation_unsupported' },
  )
  assert.ok(f.oauth.list('microsoft-entra', session.accountId).some((entry) => entry.id === grant.id))
  assert.equal(f.requests.some((entry) => entry.path === '/v1.0/me/revokeSignInSessions'), false)
  assert.deepEqual(f.requests.filter((entry) => entry.path.startsWith('/v1.0/me?')).map((entry) => entry.options.method), ['GET'])
})

test('Microsoft Entra all-session revocation requires configured Graph scope', (t) => {
  assert.throws(() => fixture(t, {
    providerId: 'microsoft-entra',
    provider: config({
      oidc: true, issuer: 'https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/v2.0',
      jwksUri: 'https://login.microsoftonline.com/11111111-1111-1111-1111-111111111111/discovery/v2.0/keys',
      scopes: ['openid', 'User.Read'],
      allowedOrigins: ['https://id.example.test', 'https://graph.microsoft.com', 'https://login.microsoftonline.com'],
      revocationEndpoint: 'https://graph.microsoft.com/v1.0/me/revokeSignInSessions',
      revocationProtocol: null,
      revocationMode: 'entra_revoke_sessions',
      revocationScopes: ['User.RevokeSessions.All'],
    }),
  }), { code: 'oauth_invalid_scopes' })
})


test('Slack auth.test probe uses a form-encoded POST token and returns only qualification metadata', async (t) => {
  const f = fixture(t, {
    providerId: 'slack',
    provider: config({
      allowedOrigins: ['https://id.example.test', 'https://slack.com'],
      scopes: ['chat:write'],
    }),
    response: {
      access_token: 'slack-probe-token',
      refresh_token: 'slack-probe-refresh',
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'chat:write',
    },
  })
  const started = await f.oauth.begin('slack', session)
  const state = new URL(started.authorizationUrl).searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/provider-auth/slack/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  const grant = (await f.oauth.complete('slack', req, callback)).grant
  const result = await f.oauth.probe('slack', grant.id, session.accountId)
  const probeRequest = f.requests.find((entry) => entry.path === '/api/auth.test')
  assert.equal(result.authenticated, true)
  assert.equal(result.probeKind, 'slack_auth')
  assert.equal(probeRequest.options.method, 'POST')
  assert.equal(probeRequest.options.contentType, 'application/x-www-form-urlencoded')
  assert.equal(new URLSearchParams(probeRequest.options.body).get('token'), 'slack-probe-token')
  assert.equal(probeRequest.options.headers.authorization, undefined)
  assert.equal(JSON.stringify(result).includes('slack-probe-token'), false)
})

test('OAuth client configuration parser accepts only a JSON object and never exposes malformed values', () => {
  assert.deepEqual(parseOAuthProviderClients(''), {})
  assert.deepEqual(parseOAuthProviderClients('{"github":{"clientId":"configured-in-env"}}'), { github: { clientId: 'configured-in-env' } })
  assert.throws(() => parseOAuthProviderClients('not-json'), /AETHERIS_OAUTH_PROVIDERS must be a valid JSON object/)
  assert.throws(() => parseOAuthProviderClients('[]'), /AETHERIS_OAUTH_PROVIDERS must be a JSON object/)
})
