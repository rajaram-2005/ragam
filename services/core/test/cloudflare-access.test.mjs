import test from 'node:test'
import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { CloudflareAccessAuth } from '../src/online/cloudflare-access.mjs'
import { validateCloudflareAccessJWT } from '../src/online/oauth2.mjs'

const TEAM = 'https://ragam.cloudflareaccess.com'
const AUD = 'cf-access-audience-fixture'
const NOW = 1_800_000_000_000
const account = { id: 'owner-account-fixture', email: 'owner@example.test', role: 'owner' }
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'cloudflare-fixture-key', alg: 'RS256', use: 'sig' }
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
function signAssertion(patch = {}, headerPatch = {}) {
  const header = { alg: 'RS256', kid: 'cloudflare-fixture-key', typ: 'JWT', ...headerPatch }
  const claims = {
    iss: TEAM,
    aud: [AUD],
    type: 'app',
    sub: 'cf-user-subject',
    email: 'owner@example.test',
    iat: Math.floor(NOW / 1000),
    nbf: Math.floor(NOW / 1000) - 1,
    exp: Math.floor(NOW / 1000) + 300,
    ...patch,
  }
  const signingInput = `${encode(header)}.${encode(claims)}`
  const signer = createSign('RSA-SHA256')
  signer.update(signingInput)
  signer.end()
  return `${signingInput}.${signer.sign(privateKey).toString('base64url')}`
}
function fixture({ accountRecord = account, apiToken = null, accountId = null, response = { success: true, result: true } } = {}) {
  const requests = [], ledger = [], sessionRevocations = []
  const app = {
    gateway: {
      async request(config, path, options = {}) {
        requests.push({ config, path, options })
        if (path === '/cdn-cgi/access/certs') return { keys: [jwk] }
        return response
      },
    },
    accounts: { async findByEmail(email) { return accountRecord && email.toLowerCase() === accountRecord.email.toLowerCase() ? accountRecord : null } },
    async createSession(value) { assert.equal(value.id, account.id); return 'core-session-token' },
    async revokeSessions(accountId) { sessionRevocations.push(accountId); return 2 },
    ledger: { record(event) { ledger.push(event) } },
  }
  const auth = new CloudflareAccessAuth(app, {
    teamDomain: TEAM,
    audience: AUD,
    accountId,
    apiToken,
    now: () => NOW,
  })
  return { auth, app, requests, ledger, sessionRevocations }
}

test('Cloudflare Access validates RS256 signature, exact issuer, audience, app type and time claims', () => {
  const result = validateCloudflareAccessJWT(signAssertion(), { issuer: TEAM, audience: AUD, jwks: { keys: [jwk] }, now: NOW })
  assert.equal(result.email, account.email)
  assert.equal(result.subject, 'cf-user-subject')
  assert.equal(result.issuer, TEAM)
  assert.equal(result.expiresAt, (Math.floor(NOW / 1000) + 300) * 1000)
  assert.throws(() => validateCloudflareAccessJWT(signAssertion(), { issuer: 'https://attacker.cloudflareaccess.com', audience: AUD, jwks: { keys: [jwk] }, now: NOW }), { code: 'cloudflare_access_invalid_claims' })
  assert.throws(() => validateCloudflareAccessJWT(signAssertion(), { issuer: TEAM, audience: 'wrong-audience', jwks: { keys: [jwk] }, now: NOW }), { code: 'cloudflare_access_invalid_claims' })
  assert.throws(() => validateCloudflareAccessJWT(signAssertion({ exp: Math.floor(NOW / 1000) - 300 }), { issuer: TEAM, audience: AUD, jwks: { keys: [jwk] }, now: NOW }), { code: 'cloudflare_access_invalid_claims' })
  assert.throws(() => validateCloudflareAccessJWT(signAssertion({ type: 'org' }), { issuer: TEAM, audience: AUD, jwks: { keys: [jwk] }, now: NOW }), { code: 'cloudflare_access_invalid_identity' })
  assert.throws(() => validateCloudflareAccessJWT(signAssertion({ sub: '' }), { issuer: TEAM, audience: AUD, jwks: { keys: [jwk] }, now: NOW }), { code: 'cloudflare_access_invalid_identity' })
  assert.throws(() => validateCloudflareAccessJWT(signAssertion({}, { alg: 'HS256' }), { issuer: TEAM, audience: AUD, jwks: { keys: [jwk] }, now: NOW }), { code: 'cloudflare_access_invalid_jwt' })
})

test('Cloudflare Access login uses the signed assertion and an existing Ragam account only', async () => {
  const f = fixture()
  const result = await f.auth.login({ headers: { 'cf-access-jwt-assertion': signAssertion() } })
  assert.equal(result.token, 'core-session-token')
  assert.deepEqual(result.account, account)
  assert.equal(f.requests.length, 1)
  assert.equal(f.requests[0].path, '/cdn-cgi/access/certs')
  assert.equal(f.ledger.at(-1).action, 'cloudflare_access_login')
  assert.equal(JSON.stringify(f.ledger).includes(signAssertion()), false)
})

test('Cloudflare Access login rejects missing assertions and identities without a pre-provisioned Core account', async () => {
  const missing = fixture()
  await assert.rejects(missing.auth.login({ headers: {} }), { code: 'cloudflare_access_assertion_missing' })
  const unprovisioned = fixture({ accountRecord: null })
  await assert.rejects(unprovisioned.auth.login({ headers: { 'cf-access-jwt-assertion': signAssertion({ email: 'new-user@example.test' }) } }), { code: 'cloudflare_access_account_not_provisioned' })
})


test('Cloudflare Access SSO respects the existing Ragam account lockout', async () => {
  const locked = { ...account, lockedUntil: NOW + 60_000 }
  const f = fixture({ accountRecord: locked })
  await assert.rejects(
    f.auth.login({ headers: { 'cf-access-jwt-assertion': signAssertion() } }),
    { code: 'account_locked' },
  )
})
test('Cloudflare Access team domain and revocation credentials are validated at startup', () => {
  const app = { gateway: {}, accounts: {}, ledger: {} }
  assert.throws(() => new CloudflareAccessAuth(app, { teamDomain: 'http://ragam.cloudflareaccess.com', audience: AUD }), /exact https/)
  assert.throws(() => new CloudflareAccessAuth(app, { teamDomain: TEAM }), /requires both/)
  assert.throws(() => new CloudflareAccessAuth(app, { accountId: 'invalid', apiToken: 'cloudflare-api-token-at-least-twenty' }), /32-character/)
  assert.throws(() => new CloudflareAccessAuth(app, { accountId: 'a'.repeat(32), apiToken: null }), /requires both/)
})

test('Cloudflare Access all-app revocation is owner-driven, explicit and confirms the vendor result', async () => {
  const f = fixture({ accountId: 'a'.repeat(32), apiToken: 'cloudflare-api-token-fixture-0123456789' })
  await assert.rejects(f.auth.revokeAllUserSessions(account.email), { code: 'oauth_confirmation_required' })
  assert.equal(f.requests.length, 0)
  const result = await f.auth.revokeAllUserSessions(account.email, { confirmAllSessions: true })
  assert.deepEqual(result, {
    removed: true,
    vendorRevocation: 'confirmed_all_access_applications',
    scope: 'all Cloudflare Access applications for this user',
    devicesRevoked: false,
    coreSessionsRevoked: 2,
  })
  const request = f.requests[0]
  assert.equal(request.config.baseUrl, 'https://api.cloudflare.com')
  assert.equal(request.path, `/client/v4/accounts/${'a'.repeat(32)}/access/organizations/revoke_user`)
  assert.equal(request.options.method, 'POST')
  assert.equal(request.options.headers.authorization, 'Bearer cloudflare-api-token-fixture-0123456789')
  assert.deepEqual(request.options.body, { email: account.email })
  assert.equal(f.ledger.at(-1).action, 'cloudflare_access_revoke_all_sessions')
  assert.deepEqual(f.sessionRevocations, [account.id])
})


test('Cloudflare Access refreshes JWKS once when a newly rotated key id is not cached', async () => {
  const rotatedJwk = { ...jwk, kid: 'cloudflare-rotated-key' }
  const requests = []
  const app = {
    gateway: {
      async request(_config, path) {
        requests.push(path)
        return { keys: [requests.length === 1 ? jwk : rotatedJwk] }
      },
    },
  }
  const auth = new CloudflareAccessAuth(app, { teamDomain: TEAM, audience: AUD, now: () => NOW })
  const identity = await auth.verifyRequest({
    headers: { 'cf-access-jwt-assertion': signAssertion({}, { kid: 'cloudflare-rotated-key' }) },
  })
  assert.equal(identity.subject, 'cf-user-subject')
  assert.deepEqual(requests, ['/cdn-cgi/access/certs', '/cdn-cgi/access/certs'])
})

test('Cloudflare Access does not treat a false vendor result as a successful revocation', async () => {
  const f = fixture({
    accountId: 'a'.repeat(32),
    apiToken: 'cloudflare-api-token-fixture-0123456789',
    response: { success: true, result: false },
  })
  await assert.rejects(f.auth.revokeAllUserSessions(account.email, { confirmAllSessions: true }), { code: 'cloudflare_access_revocation_failed' })
  assert.deepEqual(f.sessionRevocations, [])
  assert.equal(f.ledger.length, 0)
})

test('Cloudflare Access revocation preserves local status when Cloudflare does not confirm success', async () => {
  const f = fixture({
    accountId: 'a'.repeat(32),
    apiToken: 'cloudflare-api-token-fixture-0123456789',
    response: { success: false, errors: [{ code: 1000 }] },
  })
  await assert.rejects(f.auth.revokeAllUserSessions(account.email, { confirmAllSessions: true }), { code: 'cloudflare_access_revocation_failed' })
  assert.equal(f.ledger.length, 0)
})
