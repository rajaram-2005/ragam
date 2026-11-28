import test from 'node:test'
import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OnlineStore } from '../src/online/store.mjs'
import { OAuthGrantStore } from '../src/online/oauth-grants.mjs'
import { GenericProviderOAuth } from '../src/online/generic-provider-oauth.mjs'

const NOW = 1_800_000_000_000
const TENANT = '123e4567-e89b-42d3-a456-426614174000'
const OBJECT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const CLIENT = 'entra-client-id'
const ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`
const AUTH = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`
const TOKEN = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`
const JWKS = `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`
const account = { id: 'local-account-123', email: 'owner@example.test', role: 'owner' }

function b64(value) { return Buffer.from(JSON.stringify(value)).toString('base64url') }
function signIdToken(privateKey, nonce, patch = {}) {
  const header = b64({ alg: 'RS256', kid: 'entra-test-key', typ: 'JWT' })
  const payload = b64({
    iss: ISSUER,
    sub: 'entra-subject',
    aud: CLIENT,
    exp: Math.floor(NOW / 1000) + 600,
    iat: Math.floor(NOW / 1000),
    nonce,
    tid: TENANT,
    oid: OBJECT,
    preferred_username: 'owner@example.test',
    ...patch,
  })
  const input = `${header}.${payload}`
  const signer = createSign('RSA-SHA256')
  signer.update(input)
  signer.end()
  return `${input}.${signer.sign(privateKey).toString('base64url')}`
}

function fixture(t, { identityMap = { [OBJECT]: 'owner@example.test' }, claims = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-entra-sso-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const vault = new OnlineStore(dir)
  const grants = new OAuthGrantStore({ dir, vault })
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'entra-test-key', use: 'sig', alg: 'RS256' }
  const requests = [], audits = [], accountCalls = [], sessions = []
  let idToken = null
  const discovery = {
    issuer: ISSUER,
    authorization_endpoint: AUTH,
    token_endpoint: TOKEN,
    jwks_uri: JWKS,
    response_types_supported: ['code'],
    id_token_signing_alg_values_supported: ['RS256'],
  }
  const app = {
    store: vault,
    ledger: { record(event) { audits.push(event) } },
    accounts: {
      async authenticateFederated(input) {
        accountCalls.push(input)
        if (input.email !== account.email || input.providerId !== 'microsoft-entra' || input.subject !== OBJECT) {
          throw Object.assign(new Error('identity mapping mismatch'), { code: 'invalid_credentials', status: 401 })
        }
        return account
      },
    },
    async createSession(value) { sessions.push(value.id); return 'core-session-token' },
    cookie(value) { return `aetheris_session=${value}; HttpOnly; SameSite=Lax; Path=/api; Secure` },
    gateway: {
      async request(_config, path, options) {
        requests.push({ path, options })
        if (path.endsWith('/.well-known/openid-configuration')) return discovery
        if (path === new URL(JWKS).pathname) return { keys: [jwk] }
        if (path === new URL(TOKEN).pathname) return {
          access_token: 'entra-access-token-fixture',
          refresh_token: 'entra-refresh-token-fixture',
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'openid profile User.Read',
          id_token: idToken,
        }
        throw new Error(`Unexpected Entra request ${path}`)
      },
    },
  }
  const oauth = new GenericProviderOAuth(app, {
    grants,
    now: () => NOW,
    publicOrigin: 'https://ragam.example.test',
    providers: {
      'microsoft-entra': {
        clientId: CLIENT,
        clientSecret: 'entra-client-secret',
        clientAuthMethod: 'client_secret_basic',
        issuer: ISSUER,
        authorizationEndpoint: AUTH,
        tokenEndpoint: TOKEN,
        jwksUri: JWKS,
        redirectUri: 'https://ragam.example.test/api/provider-auth/microsoft-entra/callback',
        allowedOrigins: ['https://login.microsoftonline.com'],
        scopes: ['openid', 'profile', 'User.Read'],
        oidc: true,
        identityMap,
      },
    },
  })
  return {
    oauth, grants, requests, audits, accountCalls, sessions, app,
    tokenFor(nonce, patch = claims) { idToken = signIdToken(privateKey, nonce, patch) },
  }
}

test('Microsoft Entra SSO starts tenant-bound PKCE OIDC without an existing local session', async (t) => {
  const f = fixture(t)
  const started = await f.oauth.beginSignIn()
  const url = new URL(started.authorizationUrl)
  assert.equal(url.origin, 'https://login.microsoftonline.com')
  assert.equal(url.pathname, `/${TENANT}/oauth2/v2.0/authorize`)
  assert.equal(url.searchParams.get('response_type'), 'code')
  assert.equal(url.searchParams.get('client_id'), CLIENT)
  assert.equal(url.searchParams.get('redirect_uri'), 'https://ragam.example.test/api/auth/microsoft-entra/callback')
  assert.equal(url.searchParams.get('prompt'), 'select_account')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('nonce')?.length, 43)
  assert.match(started.cookie, /HttpOnly/)
  assert.match(started.cookie, /SameSite=Lax/)
  assert.match(started.cookie, /Path=\/api\/auth\/microsoft-entra\/callback/)
  assert.equal(f.oauth.signInPending.size, 1)
})

test('Microsoft Entra SSO maps verified tenant object IDs to pre-provisioned local accounts and stores no provider tokens', async (t) => {
  const f = fixture(t)
  const started = await f.oauth.beginSignIn()
  const authorization = new URL(started.authorizationUrl)
  f.tokenFor(authorization.searchParams.get('nonce'))
  const state = authorization.searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/auth/microsoft-entra/callback?state=${state}&code=fixture-code`)
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  const result = await f.oauth.completeSignIn('microsoft-entra', req, callback)
  assert.equal(result.location, 'https://ragam.example.test/#signed-in')
  assert.deepEqual(result.account, account)
  assert.deepEqual(result.cookies, [
    'aetheris_session=core-session-token; HttpOnly; SameSite=Lax; Path=/api; Secure',
    'ragam_entra_sso=; Path=/api/auth/microsoft-entra/callback; HttpOnly; SameSite=Lax; Max-Age=0; Secure',
  ])
  assert.deepEqual(f.accountCalls, [{ email: 'owner@example.test', providerId: 'microsoft-entra', subject: OBJECT }])
  assert.deepEqual(f.sessions, [account.id])
  assert.deepEqual(f.grants.list(null, account.id), [])
  const tokenRequest = f.requests.find((entry) => entry.path === new URL(TOKEN).pathname)
  assert.equal(new URLSearchParams(tokenRequest.options.body).get('redirect_uri'), 'https://ragam.example.test/api/auth/microsoft-entra/callback')
  assert.equal(JSON.stringify(result).includes('entra-access-token-fixture'), false)
  assert.equal(JSON.stringify(result).includes('entra-refresh-token-fixture'), false)
  assert.ok(f.audits.some((entry) => entry.action === 'entra_sso_login' && entry.outcome === 'success'))
})

test('Microsoft Entra SSO rejects cross-browser state, callback replay and unmapped object IDs', async (t) => {
  const f = fixture(t)
  const started = await f.oauth.beginSignIn()
  const authorization = new URL(started.authorizationUrl)
  f.tokenFor(authorization.searchParams.get('nonce'))
  const state = authorization.searchParams.get('state')
  const callback = new URL(`https://ragam.example.test/api/auth/microsoft-entra/callback?state=${state}&code=fixture-code`)
  await assert.rejects(f.oauth.completeSignIn('microsoft-entra', { headers: { host: 'ragam.example.test', cookie: '' } }, callback), { code: 'invalid_oauth_state' })
  const req = { headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] } }
  const result = await f.oauth.completeSignIn('microsoft-entra', req, callback)
  assert.equal(result.account.id, account.id)
  await assert.rejects(f.oauth.completeSignIn('microsoft-entra', req, callback), { code: 'invalid_oauth_state' })

  const unmapped = fixture(t, { claims: { oid: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff' } })
  const next = await unmapped.oauth.beginSignIn()
  const nextUrl = new URL(next.authorizationUrl)
  unmapped.tokenFor(nextUrl.searchParams.get('nonce'))
  const nextCallback = new URL(`https://ragam.example.test/api/auth/microsoft-entra/callback?state=${nextUrl.searchParams.get('state')}&code=fixture-code`)
  await assert.rejects(unmapped.oauth.completeSignIn('microsoft-entra', {
    headers: { host: 'ragam.example.test', cookie: next.cookie.split(';')[0] },
  }, nextCallback), { code: 'invalid_credentials' })
  assert.deepEqual(unmapped.sessions, [])
})

test('Microsoft Entra SSO refuses common authorities, missing mappings and cross-tenant ID tokens', async (t) => {
  const f = fixture(t, { claims: { tid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' } })
  const started = await f.oauth.beginSignIn()
  const authorization = new URL(started.authorizationUrl)
  f.tokenFor(authorization.searchParams.get('nonce'))
  const callback = new URL(`https://ragam.example.test/api/auth/microsoft-entra/callback?state=${authorization.searchParams.get('state')}&code=fixture-code`)
  await assert.rejects(f.oauth.completeSignIn('microsoft-entra', {
    headers: { host: 'ragam.example.test', cookie: started.cookie.split(';')[0] },
  }, callback), { code: 'entra_tenant_identity_mismatch' })
  const noMap = fixture(t, { identityMap: {} })
  await assert.rejects(noMap.oauth.beginSignIn(), { code: 'entra_sso_not_configured' })
})
