import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPublicKey, createSign, generateKeyPairSync, verify as cryptoVerify } from 'node:crypto'
import {
  CloudflareAccessAdapter,
  GitHubAppAdapter,
  GoogleADCAdapter,
  cloudflareServiceTokenHeaders,
  githubAppJwt,
} from '../src/online/special-provider-auth.mjs'

const dir = () => mkdtempSync(join(tmpdir(), 'ragam-special-auth-'))
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const decode = (value) => JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
function signJwt(privateKey, claims, header = { alg: 'RS256', typ: 'JWT', kid: 'cf-key' }) {
  const signingInput = `${encode(header)}.${encode(claims)}`
  const signer = createSign('RSA-SHA256')
  signer.update(signingInput); signer.end()
  return `${signingInput}.${signer.sign(privateKey).toString('base64url')}`
}
function publicJwk(publicKey, kid = 'cf-key') {
  return { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'RS256' }
}

test('GitHub App JWT uses RS256 and the documented bounded issue/expiry window', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const now = 1_800_000_000_000
  const token = githubAppJwt({ appId: '123456', privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), now: () => now })
  const parts = token.split('.')
  assert.equal(parts.length, 3)
  assert.deepEqual(decode(parts[0]), { alg: 'RS256', typ: 'JWT' })
  const claims = decode(parts[1])
  assert.equal(claims.iss, '123456')
  assert.equal(claims.iat, Math.floor(now / 1000) - 60)
  assert.equal(claims.exp, Math.floor(now / 1000) + 540)
  assert.equal(cryptoVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), publicKey, Buffer.from(parts[2], 'base64url')), true)
  assert.throws(() => githubAppJwt({ appId: 'not-an-id', privateKey: 'bad' }), { code: 'github_app_invalid_configuration' })
})

test('GitHub App installation tokens are restricted, cached per owner and never returned by probe', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const calls = []
  const now = 1_800_000_000_000
  const gateway = {
    async request(config, path, options) {
      calls.push({ config, path, options })
      if (path.endsWith('/access_tokens')) {
        return { token: 'github-installation-token', expires_at: new Date(now + 3600_000).toISOString(), permissions: { contents: 'read' }, repository_selection: 'selected' }
      }
      if (path === '/installation/repositories') return { total_count: 2, repositories: [{ id: 1 }, { id: 2 }] }
      throw new Error('unexpected GitHub App fixture request')
    },
  }
  const app = new GitHubAppAdapter({ gateway, appId: '123456', privateKey: pem, installationIds: [987], now: () => now })
  const first = await app.getInstallationToken(987, { ownerAccountId: 'owner-a', repositoryIds: [1, 2], permissions: { contents: 'read' } })
  const second = await app.getInstallationToken(987, { ownerAccountId: 'owner-a', repositoryIds: [1, 2], permissions: { contents: 'read' } })
  assert.equal(first.cacheHit, false)
  assert.equal(second.cacheHit, true)
  assert.equal(calls.filter((item) => item.path.endsWith('/access_tokens')).length, 1)
  const body = calls[0].options.body
  assert.deepEqual(body, { repositoryIds: [1, 2], permissions: { contents: 'read' } })
  const jwt = calls[0].options.headers.authorization.slice('Bearer '.length)
  assert.equal(decode(jwt.split('.')[1]).iss, '123456')
  const probe = await app.probe(987, 'owner-a')
  assert.deepEqual(probe, { installationId: 987, authenticated: true, repositoryCount: 2, expiresAt: now + 3600_000, checkedAt: new Date(now).toISOString() })
  assert.equal(JSON.stringify(probe).includes('github-installation-token'), false)
  await app.getInstallationToken(987, { ownerAccountId: 'owner-b', repositoryIds: [1, 2], permissions: { contents: 'read' } })
  assert.equal(calls.filter((item) => item.path.endsWith('/access_tokens')).length, 2)
  await assert.rejects(app.getInstallationToken(999, { ownerAccountId: 'owner-a' }), { code: 'github_app_installation_not_allowed' })
  await assert.rejects(app.getInstallationToken(987, { ownerAccountId: 'owner-a', repositories: ['../../private'] }), { code: 'github_app_invalid_repository_filter' })
})

test('Google ADC reads the configured service-account file, signs a scoped JWT and caches access tokens', async (t) => {
  const root = dir(); t.after(() => rmSync(root, { recursive: true, force: true }))
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const path = join(root, 'service-account.json')
  writeFileSync(path, JSON.stringify({ type: 'service_account', client_email: 'fixture@project.iam.gserviceaccount.com', private_key: pem }), { mode: 0o600 })
  const calls = []
  const now = 1_800_000_000_000
  const gateway = { async request(config, endpoint, options) {
    calls.push({ config, endpoint, options })
    return { access_token: 'google-access-token', token_type: 'Bearer', expires_in: 3600 }
  } }
  const adc = new GoogleADCAdapter({ gateway, env: { GOOGLE_APPLICATION_CREDENTIALS: path }, now: () => now, metadataEnabled: false })
  const first = await adc.getAccessToken()
  const second = await adc.getAccessToken()
  assert.equal(first.accessToken, 'google-access-token')
  assert.equal(first.source, 'service_account')
  assert.equal(second.expiresAt, now + 3600_000)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].config.baseUrl, 'https://oauth2.googleapis.com')
  const body = new URLSearchParams(calls[0].options.body)
  assert.equal(body.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer')
  const assertion = body.get('assertion')
  const [header, payload, signature] = assertion.split('.')
  assert.deepEqual(decode(header), { alg: 'RS256', typ: 'JWT' })
  assert.equal(decode(payload).iss, 'fixture@project.iam.gserviceaccount.com')
  assert.equal(decode(payload).scope, 'https://www.googleapis.com/auth/cloud-platform')
  assert.equal(cryptoVerify('RSA-SHA256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, 'base64url')), true)
  assert.equal(JSON.stringify(first).includes('google-access-token'), true)
})

test('Google ADC supports authorized-user refresh without exposing its refresh token in metadata', async (t) => {
  const root = dir(); t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'authorized-user.json')
  writeFileSync(path, JSON.stringify({ type: 'authorized_user', client_id: 'client-id', client_secret: 'client-secret', refresh_token: 'refresh-token' }), { mode: 0o600 })
  const calls = []
  const adc = new GoogleADCAdapter({
    gateway: { async request(_config, endpoint, options) { calls.push({ endpoint, options }); return { access_token: 'user-access-token', expires_in: 1800, token_type: 'Bearer' } } },
    env: { GOOGLE_APPLICATION_CREDENTIALS: path },
    metadataEnabled: false,
  })
  const result = await adc.getAccessToken(['https://www.googleapis.com/auth/cloud-platform'])
  assert.equal(result.source, 'authorized_user')
  assert.equal(calls[0].endpoint, '/token')
  assert.equal(new URLSearchParams(calls[0].options.body).get('refresh_token'), 'refresh-token')
  assert.equal(result.refreshToken, undefined)
})

test('Google ADC supports file-sourced Workload Identity Federation and service-account impersonation', async (t) => {
  const root = dir(); t.after(() => rmSync(root, { recursive: true, force: true }))
  const subjectPath = join(root, 'subject-token')
  writeFileSync(subjectPath, JSON.stringify({ assertion: 'oidc-subject-token' }), { mode: 0o600 })
  const credentialPath = join(root, 'external-account.json')
  writeFileSync(credentialPath, JSON.stringify({
    type: 'external_account',
    audience: '//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/pool/providers/provider',
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    token_url: 'https://sts.googleapis.com/v1/token',
    credential_source: { file: subjectPath, format: { type: 'json', subject_token_field_name: 'assertion' } },
    service_account_impersonation_url: 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/fixture@project.iam.gserviceaccount.com:generateAccessToken',
  }), { mode: 0o600 })
  const calls = []
  const adc = new GoogleADCAdapter({
    gateway: { async request(config, endpoint, options) {
      calls.push({ config, endpoint, options })
      if (endpoint === '/v1/token') return { access_token: 'federated-token', token_type: 'Bearer', expires_in: 900 }
      return { accessToken: 'impersonated-token', expireTime: '2027-01-01T00:00:00Z' }
    } },
    env: { GOOGLE_APPLICATION_CREDENTIALS: credentialPath },
    now: () => 1_800_000_000_000,
    metadataEnabled: false,
  })
  const result = await adc.getAccessToken(['https://www.googleapis.com/auth/cloud-platform'])
  assert.equal(result.accessToken, 'impersonated-token')
  assert.equal(result.source, 'workload_identity_impersonation')
  const sts = new URLSearchParams(calls[0].options.body)
  assert.equal(sts.get('subject_token'), 'oidc-subject-token')
  assert.equal(sts.get('audience'), '//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/pool/providers/provider')
  assert.equal(calls[1].options.headers.authorization, 'Bearer federated-token')
  assert.equal(JSON.stringify(result).includes('oidc-subject-token'), false)
})

test('Google ADC supports attached metadata service-account tokens only at the fixed metadata host', async () => {
  const calls = []
  const adc = new GoogleADCAdapter({
    gateway: { async request(config, path, options) {
      calls.push({ config, path, options })
      return { access_token: 'metadata-access', expires_in: 300, token_type: 'Bearer' }
    } },
    env: {},
    now: () => 1_800_000_000_000,
    metadataEnabled: true,
  })
  const result = await adc.getAccessToken()
  assert.equal(result.source, 'attached_service_account_metadata')
  assert.equal(calls[0].config.baseUrl, 'http://metadata.google.internal')
  assert.match(calls[0].path, /^\/computeMetadata\/v1\/instance\/service-accounts\/default\/token\?/)
  assert.equal(calls[0].options.headers['metadata-flavor'], 'Google')
  assert.equal(calls[0].options.trustEndpoint, true)
})

test('Cloudflare Access verifies the application JWT signature, issuer, audience and expiry', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const now = 1_800_000_000_000
  const teamDomain = 'https://ragam-team.cloudflareaccess.com'
  const audience = 'application-audience-tag'
  const token = signJwt(privateKey, {
    iss: teamDomain, aud: [audience], sub: 'user-subject',
    iat: Math.floor(now / 1000), nbf: Math.floor(now / 1000) - 10, exp: Math.floor(now / 1000) + 3600,
  })
  let requests = 0
  const adapter = new CloudflareAccessAdapter({
    gateway: { async request(config, path) {
      requests += 1
      assert.equal(config.baseUrl, teamDomain)
      assert.equal(path, '/cdn-cgi/access/certs')
      return { keys: [publicJwk(publicKey)] }
    } },
    teamDomain, audience, now: () => now,
  })
  const result = await adapter.validate(token)
  assert.equal(result.valid, true)
  assert.equal(result.expiresAt, now + 3600_000)
  assert.equal(requests, 1)
  assert.throws(() => new CloudflareAccessAdapter({ gateway: adapter.gateway, teamDomain: 'http://attacker.example', audience }), { code: 'cloudflare_access_invalid_configuration' })
})

test('Cloudflare Access refreshes signing keys once on unknown kid and rejects claims/signature tampering', async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const now = 1_800_000_000_000
  const teamDomain = 'https://ragam-team.cloudflareaccess.com'
  const audience = 'app-aud'
  const make = (patch = {}) => signJwt(privateKey, {
    iss: teamDomain, aud: audience, sub: 'subject',
    iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + 3600, ...patch,
  }, { alg: 'RS256', typ: 'JWT', kid: 'new-kid' })
  let calls = 0
  const adapter = new CloudflareAccessAdapter({
    gateway: { async request() { calls += 1; return { keys: [publicJwk(publicKey, 'new-kid')] } } },
    teamDomain, audience, now: () => now,
  })
  assert.equal((await adapter.validate(make())).valid, true)
  assert.equal(calls, 1)
  const wrongAudience = signJwt(privateKey, { iss: teamDomain, aud: 'wrong-audience', sub: 'subject', exp: Math.floor(now / 1000) + 60 })
  await assert.rejects(adapter.validate(wrongAudience), { code: 'cloudflare_access_invalid_claims' })
  const wrongIssuer = signJwt(privateKey, { iss: 'https://attacker.cloudflareaccess.com', aud: audience, sub: 'subject', exp: Math.floor(now / 1000) + 60 })
  await assert.rejects(adapter.validate(wrongIssuer), { code: 'cloudflare_access_invalid_claims' })
  const tamperedParts = make().split('.')
  tamperedParts[2] = Buffer.from('incorrect-signature').toString('base64url')
  await assert.rejects(adapter.validate(tamperedParts.join('.')), { code: 'cloudflare_access_invalid_signature' })
})

test('Cloudflare service-token headers validate values and remain separate from user JWT validation', () => {
  const headers = cloudflareServiceTokenHeaders('client-id', 'client-secret')
  assert.deepEqual(headers, { 'cf-access-client-id': 'client-id', 'cf-access-client-secret': 'client-secret' })
  assert.throws(() => cloudflareServiceTokenHeaders('bad\nheader', 'secret'), { code: 'special_auth_invalid_configuration' })
})
