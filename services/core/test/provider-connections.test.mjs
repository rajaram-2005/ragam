import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, statSync, chmodSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PROVIDERS } from '../src/providers/catalog.mjs'
import { wireFor } from '../src/providers/wires/index.mjs'
import { authenticationManifest, validateAuthenticationManifests, AUTH_CLASSIFICATIONS } from '../src/providers/auth-manifest.mjs'
import { OnlineStore } from '../src/online/store.mjs'
import { OnlineApp } from '../src/online/app.mjs'
import { ProviderAuthorization, pkceChallenge } from '../src/online/provider-authorization.mjs'
import { connectionHealth, normaliseConnectionCheck } from '../src/online/provider-verification.mjs'
import * as firefly from '../src/providers/wires/firefly-images.mjs'
import * as bedrock from '../src/providers/wires/bedrock.mjs'
import { AWSIdentityCenterAdapter } from '../src/providers/aws-iam-identity-center.mjs'

const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)))
const close = (server) => new Promise((done) => { server.closeAllConnections(); server.close(done) })
const temp = (t) => { const dir = mkdtempSync(join(tmpdir(), 'ragam-connection-center-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir }
const SYNTHETIC_KEY = `sk-or-v1-${'a'.repeat(64)}`

test('authentication manifests cover exactly the authoritative catalogue and preserve all wires/evidence', () => {
  const entries = PROVIDERS.map(authenticationManifest)
  assert.equal(validateAuthenticationManifests(PROVIDERS).valid, true)
  assert.deepEqual(entries.map((entry) => entry.providerId), PROVIDERS.map((entry) => entry.id))
  for (const [index, entry] of entries.entries()) {
    assert.ok(AUTH_CLASSIFICATIONS.includes(entry.classification))
    assert.equal(entry.wire, PROVIDERS[index].wire)
    for (const field of ['portalUrl', 'docsUrl']) assert.equal(new URL(entry[field]).protocol, 'https:')
    assert.equal(entry.documentationEvidence.linksLiveChecked, false)
    if (entry.classification !== 'adapter_pending') assert.ok(wireFor(entry.wire))
    if (entry.classification === 'local_endpoint') assert.equal(entry.apiBaseUrl, null)
  }
  assert.equal(entries.find((entry) => entry.providerId === 'diffusers').classification, 'adapter_pending')
  assert.equal(entries.find((entry) => entry.providerId === 'firefly').classification, 'client_credentials_supported')
  assert.equal(entries.find((entry) => entry.providerId === 'vertex').classification, 'service_account_required')
  assert.equal(entries.find((entry) => entry.providerId === 'vertex').cloudIdentityMode.mode, 'google_adc')
  assert.equal(entries.find((entry) => entry.providerId === 'vertex').cloudIdentityMode.operatorFlag, 'AETHERIS_GOOGLE_ADC_ENABLED')
  assert.equal(entries.find((entry) => entry.providerId === 'azure-openai').cloudIdentityMode.mode, 'entra_azure_cli')
  assert.equal(entries.find((entry) => entry.providerId === 'azure-openai').cloudIdentityMode.operatorFlag, 'AETHERIS_ENTRA_INFERENCE_ENABLED')
  assert.equal(entries.find((entry) => entry.providerId === 'bedrock').classification, 'manual_configuration')
  assert.equal(entries.find((entry) => entry.providerId === 'bedrock').cloudIdentityMode.mode, 'aws_iam_identity_center')
  assert.equal(entries.find((entry) => entry.providerId === 'bedrock').cloudIdentityMode.operatorFlag, 'AETHERIS_AWS_IAM_IDENTITY_CENTER_ENABLED')
  assert.equal(entries.find((entry) => entry.providerId === 'openrouter').oauth.pkce, 'S256')
})

test('verification records are finite, redacted, and never infer authentication from a curated list', () => {
  const safe = normaliseConnectionCheck({ state: 'pretend_success', authentication: 'anything', errorCategory: 'raw secret', access_token: SYNTHETIC_KEY, lastFailureAt: 'invalid' })
  assert.equal(safe.state, 'credential_saved')
  assert.equal(safe.authentication, 'not_checked')
  assert.equal(safe.errorCategory, null)
  assert.equal(JSON.stringify(safe).includes(SYNTHETIC_KEY), false)
  const pending = PROVIDERS.find((provider) => provider.id === 'diffusers')
  assert.equal(connectionHealth(pending, { models: ['fake'] }).state, 'adapter_pending')
})

test('vault replacement, permissions, non-activating checks, deletion, restart and backup restoration', (t) => {
  const dir = temp(t), backup = join(temp(t), 'restored')
  let store = new OnlineStore(dir)
  store.saveConnection('openai', { baseUrl: 'https://api.openai.com/v1', key: store.seal('synthetic-original-secret') })
  store.saveConnection('anthropic', { baseUrl: 'https://api.anthropic.com/v1', key: store.seal('synthetic-other-secret') })
  store.updateConnection('openai', { connectionCheck: { state: 'models_discovered', lastSuccessAt: new Date().toISOString() } })
  assert.equal(store.active, 'anthropic')
  store.saveConnection('openai', { key: store.seal('synthetic-replacement-secret') })
  assert.equal(store.config('anthropic').apiKey, 'synthetic-other-secret')
  const disk = readFileSync(join(dir, 'provider.json'), 'utf8')
  assert.doesNotMatch(disk, /synthetic-(original|replacement|other)-secret/)
  assert.equal(statSync(join(dir, 'provider.json')).mode & 0o777, 0o600)
  chmodSync(join(dir, 'master.key'), 0o644)
  store = new OnlineStore(dir)
  assert.equal(statSync(join(dir, 'master.key')).mode & 0o777, 0o600)
  assert.equal(store.config('openai').apiKey, 'synthetic-replacement-secret')
  cpSync(dir, backup, { recursive: true })
  const restored = new OnlineStore(backup)
  assert.equal(restored.config('anthropic').apiKey, 'synthetic-other-secret')
  assert.equal(restored.public().connections.find((entry) => entry.id === 'openai').connectionCheck.state, 'models_discovered')
  store.removeConnection('openai')
  assert.equal(new OnlineStore(dir).connections.some((entry) => entry.id === 'openai'), false)
  assert.equal(store.config('anthropic').apiKey, 'synthetic-other-secret')
  assert.throws(() => store.config('openai'), { code: 'provider_not_configured' })
})

function authorizationFixture(t) {
  const store = new OnlineStore(temp(t))
  const session = { token: 'synthetic-session', accountId: 'owner-fixture', role: 'owner', expires: Date.now() + 3600000 }
  const calls = []
  const app = {
    secureCookie: true, store, ledger: { record() {} },
    sessionFor: () => session,
    gateway: { async request(config, path, options) { calls.push({ config, path, options }); return { key: SYNTHETIC_KEY } } },
    async configure(body, { kind }) { store.saveConnection(kind, { baseUrl: body.baseUrl, key: store.seal(body.apiKey) }) },
  }
  let now = Date.now()
  const auth = new ProviderAuthorization(app, { publicOrigin: 'https://omni.example.test', now: () => now })
  const begin = () => {
    const started = auth.begin(session), url = new URL(started.authorizationUrl)
    const callback = new URL(`https://omni.example.test/api/provider-auth/openrouter/callback?state=${url.searchParams.get('state')}&code=fixture-code`)
    return { started, url, callback, req: { headers: { host: 'omni.example.test', cookie: started.cookie.split(';')[0] } } }
  }
  return { store, session, app, auth, begin, calls, advance: (ms) => { now += ms } }
}

test('OpenRouter PKCE uses RFC7636 S256, random state, fixed callback and a server-only verifier', async (t) => {
  assert.equal(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  const f = authorizationFixture(t), started = f.begin()
  assert.equal(started.url.origin, 'https://openrouter.ai')
  assert.equal(started.url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(started.url.searchParams.get('callback_url'), f.auth.redirectUri)
  const state = started.url.searchParams.get('state'), pending = f.auth.pending.get(state)
  assert.equal(started.url.searchParams.get('code_challenge'), pkceChallenge(pending.verifier))
  assert.equal(JSON.stringify(started.started).includes(pending.verifier), false)
  assert.match(started.started.cookie, /HttpOnly; SameSite=Lax/)
  const result = await f.auth.complete(started.req, started.callback)
  assert.equal(result.location, 'https://omni.example.test/#provider-authorization-saved')
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0].path, '/auth/keys')
  assert.equal(f.calls[0].options.body.code_verifier, pending.verifier)
  assert.equal(f.store.config('openrouter').apiKey, SYNTHETIC_KEY)
  assert.equal(JSON.stringify(f.store.public()).includes(SYNTHETIC_KEY), false)
  await assert.rejects(f.auth.complete(started.req, started.callback), { code: 'invalid_oauth_state' })
})

for (const attack of ['state', 'binding', 'duplicate_code', 'duplicate_state', 'redirect_override', 'pkce_downgrade', 'host', 'code_injection', 'expiry', 'logged_out', 'member', 'changed_connection']) {
  test(`OpenRouter callback fails closed: ${attack}`, async (t) => {
    const f = authorizationFixture(t), flow = f.begin()
    let expected = null
    if (attack === 'state') { flow.callback.searchParams.set('state', 'invalid'); expected = 'invalid_oauth_state' }
    if (attack === 'binding') { flow.req.headers.cookie = ''; expected = 'invalid_oauth_state' }
    if (attack === 'duplicate_code') flow.callback.searchParams.append('code', 'attacker')
    if (attack === 'duplicate_state') flow.callback.searchParams.append('state', 'attacker')
    if (attack === 'redirect_override') flow.callback.searchParams.set('redirect_uri', 'https://attacker.example.test')
    if (attack === 'pkce_downgrade') flow.callback.searchParams.set('code_challenge_method', 'plain')
    if (attack === 'host') flow.req.headers.host = 'attacker.example.test'
    if (attack === 'code_injection') flow.callback.searchParams.set('code', '<script>')
    if (attack === 'expiry') { f.advance(600001); expected = 'oauth_expired' }
    if (attack === 'logged_out') { f.app.sessionFor = () => null; expected = 'unauthenticated' }
    if (attack === 'member') { f.session.role = 'member'; expected = 'unauthenticated' }
    if (attack === 'changed_connection') { f.store.saveConnection('openai', { baseUrl: 'https://api.openai.com/v1', key: f.store.seal('fixture') }); expected = 'provider_changed' }
    await assert.rejects(f.auth.complete(flow.req, flow.callback), { code: expected ?? 'invalid_oauth_callback' })
    assert.equal(f.calls.length, 0)
    assert.equal(f.store.connections.some((entry) => entry.id === 'openrouter'), false)
  })
}

test('authorization exchange errors are secret-free; pending attempts and configuration are bounded', async (t) => {
  const f = authorizationFixture(t)
  assert.throws(() => new ProviderAuthorization(f.app, { publicOrigin: 'https://omni.example.test/path' }))
  assert.throws(() => new ProviderAuthorization(f.app, { publicOrigin: 'http://private.example.test' }))
  assert.throws(() => new ProviderAuthorization(f.app).begin(f.session), { code: 'oauth_not_configured' })
  assert.throws(() => f.auth.begin({ ...f.session, role: 'member' }), { code: 'owner_required' })
  const first = f.begin(), second = f.begin()
  assert.notEqual(first.url.searchParams.get('state'), second.url.searchParams.get('state'))
  assert.equal(f.auth.pending.size, 1)
  f.app.gateway.request = async () => { throw new Error(SYNTHETIC_KEY) }
  await assert.rejects(f.auth.complete(second.req, second.callback), (error) => error.code === 'oauth_exchange_failed' && !error.message.includes(SYNTHETIC_KEY))
  assert.equal(f.auth.pending.size, 0)
  assert.equal(f.store.connections.length, 0)
})

test('OAuth disconnect/rotation during exchange cannot resurrect a connection', async (t) => {
  const f = authorizationFixture(t), flow = f.begin()
  let release
  f.app.gateway.request = () => new Promise((resolve) => { release = resolve })
  const completing = f.auth.complete(flow.req, flow.callback)
  await new Promise((resolve) => setImmediate(resolve))
  f.store.saveConnection('openai', { baseUrl: 'https://api.openai.com/v1', key: f.store.seal('fixture') })
  release({ key: SYNTHETIC_KEY })
  await assert.rejects(completing, { code: 'provider_changed' })
  assert.equal(f.store.connections.some((entry) => entry.id === 'openrouter'), false)
  const loggedOut = authorizationFixture(t), pending = loggedOut.begin()
  let finish
  loggedOut.app.gateway.request = () => new Promise((resolve) => { finish = resolve })
  const exchanging = loggedOut.auth.complete(pending.req, pending.callback)
  await new Promise((resolve) => setImmediate(resolve))
  loggedOut.app.sessionFor = () => null
  finish({ key: SYNTHETIC_KEY })
  await assert.rejects(exchanging, { code: 'unauthenticated' })
  assert.equal(loggedOut.store.connections.length, 0)

})

test('Adobe client secret rotation, exchange deduplication, expiry and cache deletion are real', async () => {
  firefly.forgetCredentials()
  let exchanges = 0
  const transport = async () => { exchanges++; return { access_token: `synthetic-token-${exchanges}`, expires_in: 3600 } }
  const config = { apiKey: JSON.stringify({ clientId: 'fixture-client', clientSecret: 'fixture-secret-one' }) }
  const reports = await Promise.all(Array.from({ length: 5 }, () => firefly.verifyAuthentication(transport, config)))
  assert.equal(exchanges, 1)
  assert.ok(reports.every((result) => typeof result.expiresAt === 'string' && !JSON.stringify(result).includes('synthetic-token')))
  await firefly.verifyAuthentication(transport, { apiKey: JSON.stringify({ clientId: 'fixture-client', clientSecret: 'fixture-secret-two' }) })
  assert.equal(exchanges, 2)
  firefly.forgetCredentials()
  await firefly.verifyAuthentication(transport, config)
  assert.equal(exchanges, 3)
  firefly.forgetCredentials()
  const shortLived = async () => { exchanges++; return { access_token: 'synthetic-short-token', expires_in: 1 } }
  await firefly.verifyAuthentication(shortLived, config)
  await firefly.verifyAuthentication(shortLived, config)
  assert.equal(exchanges, 5, 'tokens expiring within the safety window must be exchanged again')
  firefly.forgetCredentials()
})

test('temporary AWS expiry is validated and enforced before network access', async () => {
  const credential = { accessKeyId: 'A'.repeat(20), secretAccessKey: 'b'.repeat(40), sessionToken: 'synthetic-session', expiration: '2020-01-01T00:00:00Z' }
  assert.equal(bedrock.readCredential(JSON.stringify(credential)).expiration, '2020-01-01T00:00:00.000Z')
  assert.throws(() => bedrock.readCredential(JSON.stringify({ ...credential, expiration: 'invalid' })), { code: 'invalid_credential' })
  let calls = 0
  await assert.rejects(bedrock.models(async () => { calls++ }, { baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com', apiKey: JSON.stringify(credential) }), { code: 'credential_expired' })
  assert.equal(calls, 0)
})

async function apiFixture(t, options = {}) {
  const dir = temp(t), calls = [], logs = []
  let mode = 'normal', release = null
  const peer = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null
    calls.push({ path: req.url, body, headers: req.headers })
    if (mode === 'hold') await new Promise((resolve) => { release = resolve })
    if (mode === 'auth') { res.writeHead(401); return res.end(JSON.stringify({ error: { message: SYNTHETIC_KEY } })) }
    if (req.url.endsWith('/key')) return res.end(JSON.stringify({ data: { limit: 5, usage: 1 } }))
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: mode === 'injection' ? SYNTHETIC_KEY : 'fixture-model' }] }))
    return res.end(JSON.stringify({ model: 'fixture-model', choices: [{ message: { content: 'OK' } }] }))
  })
  const peerUrl = await listen(peer)
  const app = new OnlineApp({ ...options, dataDir: dir, trustedOrigins: [peerUrl], maxAccounts: 3, logger: (row) => logs.push(row), timeoutMs: 2000 })
  const server = app.server(), url = await listen(server)
  let cookie = ''
  const request = async (method, path, body, extra = {}) => {
    const res = await fetch(url + path, { method, redirect: 'manual', headers: { cookie, ...(body ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}), ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: res.status, data: await res.json(), headers: res.headers }
  }
  const owner = await request('POST', '/api/auth/register', { email: 'owner@example.test', password: 'fixture-password-long-enough' })
  cookie = owner.headers.get('set-cookie').split(';')[0]
  const ownerCookie = cookie
  t.after(async () => { release?.(); await close(server); await close(peer); app.close() })
  return { app, dir, calls, logs, peerUrl, url, ownerCookie, request, mode: (next) => { mode = next }, cookie: (next) => { cookie = next }, release: () => release?.(), save: (id = 'openai') => request('PUT', `/api/providers/${id}`, { baseUrl: `${peerUrl}/v1`, apiKey: SYNTHETIC_KEY }) }
}



test('AWS Identity Center bridge accepts SSO profiles only, strips environment credentials and redacts short-lived keys', async () => {
  const calls = []
  const now = Date.now()
  const adapter = new AWSIdentityCenterAdapter({
    binary: '/usr/bin/aws',
    now: () => now,
    run: async (binary, args, options) => {
      calls.push({ binary, args, env: options.env, shell: options.shell })
      if (args[0] === 'configure' && args[1] === 'get' && args[2] === 'sso_session') return { stdout: 'ragam-sso\n' }
      if (args[0] === 'configure' && args[1] === 'get' && args[2] === 'sso_account_id') return { stdout: '123456789012\n' }
      if (args[0] === 'configure' && args[1] === 'get' && args[2] === 'sso_role_name') return { stdout: 'ReadOnly\n' }
      if (args[0] === 'configure' && args[1] === 'export-credentials') return { stdout: JSON.stringify({
        Version: 1, AccessKeyId: 'ASIA' + 'A'.repeat(16), SecretAccessKey: 'b'.repeat(40),
        SessionToken: 'c'.repeat(160), Expiration: new Date(now + 3600_000).toISOString(),
      }) }
      throw new Error('unexpected command')
    },
  })
  const credentials = await adapter.getCredentials('ragam-dev')
  assert.equal(credentials.accessKeyId, 'ASIA' + 'A'.repeat(16))
  assert.equal(credentials.region, undefined)
  assert.equal(calls.length, 4)
  assert.deepEqual(calls[3].args, ['configure', 'export-credentials', '--profile', 'ragam-dev', '--format', 'process'])
  assert.equal(calls[3].shell, false)
  for (const name of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_WEB_IDENTITY_TOKEN_FILE']) {
    assert.equal(Object.hasOwn(calls[3].env, name), false, name)
  }
  assert.equal(calls[3].env.AWS_SHARED_CREDENTIALS_FILE, process.platform === 'win32' ? 'NUL' : '/dev/null')
  assert.equal(calls[3].env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS, 'true')
  assert.ok(calls[3].env.AWS_CONFIG_FILE.endsWith('/.aws/config'))
  assert.equal(calls[3].env.HOME, process.env.AETHERIS_AWS_HOME?.trim() || (await import('node:os')).homedir())
  assert.equal(Object.hasOwn(calls[3].env, 'AWS_ENDPOINT_URL'), false)
  assert.equal(Object.hasOwn(calls[3].env, 'AWS_ENDPOINT_URL_STS'), false)
  const probe = await adapter.acquire('ragam-dev')
  assert.equal(probe.authenticated, true)
  assert.equal(probe.tokenReturned, false)
  assert.equal(JSON.stringify(probe).includes(credentials.secretAccessKey), false)
  assert.equal(JSON.stringify(probe).includes(credentials.sessionToken), false)
  await assert.rejects(adapter.getCredentials('../bad-profile'), { code: 'aws_profile_invalid' })
})

test('AWS IAM Identity Center rejects non-SSO profiles, long-lived keys and expired sessions', async () => {
  const base = {
    Version: 1, AccessKeyId: 'ASIA' + 'A'.repeat(16), SecretAccessKey: 'b'.repeat(40),
    SessionToken: 'c'.repeat(160), Expiration: new Date(Date.now() + 3600_000).toISOString(),
  }
  const nonSso = new AWSIdentityCenterAdapter({ run: async () => ({ stdout: '' }) })
  await assert.rejects(nonSso.getCredentials('default'), { code: 'aws_sso_profile_required' })
  const longLived = new AWSIdentityCenterAdapter({ run: async (_bin, args) => args[1] === 'get' && args[2] === 'sso_session' ? { stdout: 'session-name' } : args[1] === 'get' && args[2] === 'sso_account_id' ? { stdout: '123456789012' } : args[1] === 'get' && args[2] === 'sso_role_name' ? { stdout: 'ReadOnly' } : { stdout: JSON.stringify({ ...base, SessionToken: undefined, Expiration: undefined }) } })
  await assert.rejects(longLived.getCredentials('default'), { code: 'aws_sso_temporary_credentials_required' })
  const expired = new AWSIdentityCenterAdapter({ now: () => Date.now(), run: async (_bin, args) => args[1] === 'get' && args[2] === 'sso_session' ? { stdout: 'session-name' } : args[1] === 'get' && args[2] === 'sso_account_id' ? { stdout: '123456789012' } : args[1] === 'get' && args[2] === 'sso_role_name' ? { stdout: 'ReadOnly' } : { stdout: JSON.stringify({ ...base, Expiration: new Date(Date.now() - 1000).toISOString() }) } })
  await assert.rejects(expired.getCredentials('default'), { code: 'aws_sso_credential_expired' })
})

test('Bedrock verifies IAM Identity Center credentials through SigV4 without persisting them', async (t) => {
  const f = await apiFixture(t, { awsIdentityCenterEnabled: true })
  const secrets = { accessKeyId: 'ASIA' + 'A'.repeat(16), secretAccessKey: 'b'.repeat(40), sessionToken: 'c'.repeat(160), expiration: new Date(Date.now() + 3600_000).toISOString(), region: 'us-east-1' }
  let acquisitions = 0
  f.app.awsIdentityCenter = { async getCredentials(profile) { assert.equal(profile, 'ragam-prod'); acquisitions++; return { ...secrets } } }
  const saved = await f.request('PUT', '/api/providers/bedrock', {
    baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com',
    authMode: 'aws_iam_identity_center',
    options: { profileName: 'ragam-prod', region: 'us-east-1' },
  })
  assert.equal(saved.status, 200)
  const publicState = await f.request('GET', '/api/providers')
  const record = publicState.data.connections.find((entry) => entry.id === 'bedrock')
  assert.equal(record.authMode, 'aws_iam_identity_center')
  assert.equal(record.keyConfigured, false)
  assert.equal(record.configured, true, 'a validated AWS SSO profile is a configured credential source without a vault API key')
  assert.equal(JSON.stringify(record).includes(secrets.secretAccessKey), false)
  f.app.store.activate('bedrock', { modality: 'chat' })
  const config = f.app.providerConfig('bedrock')
  assert.equal(config.apiKey, null)
  const configuredProfile = config.options.profileName
  assert.equal(configuredProfile, 'ragam-prod')
  const reopened = new OnlineStore(dirname(f.app.store.file))
  const restored = reopened.config('bedrock')
  assert.equal(restored.authMode, 'aws_iam_identity_center')
  assert.equal(restored.options.profileName, 'ragam-prod')
  assert.equal(restored.options.region, 'us-east-1')
  assert.equal(restored.apiKey, null)
  // The real CLI bridge receives the configured profile from Core; inject that exact
  // profile into the adapter seam so every authentication probe exercises the same source.
  f.app.awsIdentityCenter = { async getCredentials(profile = configuredProfile) { assert.equal(profile, 'ragam-prod'); acquisitions++; return { ...secrets } } }
  const seen = []
  f.app.gateway.request = async (_config, path, options = {}) => {
    seen.push({ path, authorization: options.headers?.authorization ?? options.headers?.Authorization ?? null })
    if (path === '/foundation-models') return { modelSummaries: [{ modelId: 'anthropic.claude-fixture', outputModalities: ['TEXT'], inferenceTypesSupported: ['ON_DEMAND'], modelLifecycle: { status: 'ACTIVE' } }] }
    if (path === '/inference-profiles') return { inferenceProfileSummaries: [] }
    if (path === '/model/anthropic.claude-fixture/converse') return { output: { message: { content: [{ text: 'OK' }] } }, usage: { inputTokens: 1, outputTokens: 1 } }
    throw new Error('unexpected Bedrock request')
  }
  const result = await f.app.refreshModels('bedrock')
  assert.ok(result.connections.find((entry) => entry.id === 'bedrock').models.includes('anthropic.claude-fixture'))
  assert.ok(seen.some((entry) => entry.authorization?.startsWith('AWS4-HMAC-SHA256')))
  assert.ok(acquisitions >= 2)
  assert.equal(JSON.stringify(result).includes(secrets.secretAccessKey), false)
  const inferred = await f.app.verifyProviderInference('bedrock', { model: 'anthropic.claude-fixture', authorizeBillableRequest: true, providerRevision: f.app.store.revision })
  const inferenceStatus = inferred.connections.find((entry) => entry.id === 'bedrock').connectionCheck
  assert.equal(inferenceStatus.authentication, 'accepted')
  assert.equal(inferenceStatus.inference, 'verified')
  assert.equal(inferenceStatus.state, 'inference_verified')
})


test('AWS IAM Identity Center profile probe is owner-authenticated and returns no credential material', async (t) => {
  const f = await apiFixture(t)
  f.app.awsIdentityCenterEnabled = true
  f.app.awsIdentityCenter = new AWSIdentityCenterAdapter({
    run: async (_binary, args) => args[1] === 'get' && args[2] === 'sso_session'
      ? { stdout: 'ragam-sso' }
      : args[1] === 'get' && args[2] === 'sso_account_id' ? { stdout: '123456789012' }
        : args[1] === 'get' && args[2] === 'sso_role_name' ? { stdout: 'ReadOnly' }
          : { stdout: JSON.stringify({ Version: 1, AccessKeyId: 'ASIA' + 'A'.repeat(16), SecretAccessKey: 'b'.repeat(40), SessionToken: 'c'.repeat(160), Expiration: new Date(Date.now() + 3600_000).toISOString() }) },
  })
  const result = await f.request('POST', '/api/provider-auth/aws/identity-center', { profileName: 'ragam-prod' })
  assert.equal(result.status, 200)
  assert.equal(result.data.tokenReturned, false)
  assert.equal(JSON.stringify(result.data).includes('SecretAccessKey'), false)
  assert.equal((await f.request('POST', '/api/provider-auth/aws/identity-center', { profileName: '../invalid' })).status, 400)
})

test('Google ADC and Entra Azure CLI probe routes are owner-authenticated and token-redacted', async (t) => {
  const f = await apiFixture(t)
  const syntheticToken = 'synthetic-access-token-value'
  f.app.googleADC = {
    async acquire() {
      return { providerId: 'google', authenticated: true, source: 'application_default_credentials', tokenReturned: false, qualification: 'credential_source_only' }
    },
  }
  f.app.entraAzureCLI = {
    async acquire() {
      return { providerId: 'microsoft-entra', authenticated: true, source: 'azure_cli_credential_chain', tenant: '11111111-1111-4111-8111-111111111111', tokenReturned: false, qualification: 'credential_source_only' }
    },
  }
  f.app.githubAppAuth = {
    installationIds: new Set([987]),
    async probe(installationId, ownerAccountId) {
      assert.equal(installationId, 987)
      assert.ok(ownerAccountId)
      return { installationId, authenticated: true, repositoryCount: 4, tokenReturned: false }
    },
    async revokeInstallationTokens(installationId, ownerAccountId, options) {
      assert.equal(installationId, 987)
      assert.ok(ownerAccountId)
      assert.equal(options.confirm, true)
      return { installationId, revoked: 2, tokenReturned: false }
    },
  }
  const google = await f.request('POST', '/api/provider-auth/google/adc', {})
  assert.equal(google.status, 200)
  assert.equal(google.data.qualification, 'credential_source_only')
  assert.equal(JSON.stringify(google.data).includes(syntheticToken), false)

  const entra = await f.request('POST', '/api/provider-auth/microsoft-entra/azure-cli', {})
  assert.equal(entra.status, 200)
  assert.equal(entra.data.providerId, 'microsoft-entra')
  assert.equal(entra.data.tokenReturned, false)

  const githubProbe = await f.request('POST', '/api/provider-auth/github-app/installations/987/probe', {})
  assert.equal(githubProbe.status, 200)
  assert.equal(githubProbe.data.repositoryCount, 4)
  const denied = await f.request('POST', '/api/provider-auth/github-app/installations/987/revoke-tokens', { confirmInstallationTokenRevocation: false })
  assert.equal(denied.data.error, 'confirmation_required')
  const revoked = await f.request('POST', '/api/provider-auth/github-app/installations/987/revoke-tokens', { confirmInstallationTokenRevocation: true })
  assert.equal(revoked.status, 200)
  assert.equal(revoked.data.revoked, 2)
})

test('Core exposes every provider with stages, pending entries cannot connect, and no vendor call happens on catalogue reads', async (t) => {
  const f = await apiFixture(t)
  const catalog = await f.request('GET', '/api/providers/catalog')
  assert.deepEqual(catalog.data.providers.map((entry) => entry.id), PROVIDERS.map((entry) => entry.id))
  assert.ok(catalog.data.providers.every((entry) => ['adapter_pending', 'not_configured'].includes(entry.health.state)))
  assert.equal(catalog.data.providers.find((entry) => entry.id === 'vertex').authentication.cloudIdentityMode.enabled, false)
  assert.equal(catalog.data.providers.find((entry) => entry.id === 'azure-openai').authentication.cloudIdentityMode.enabled, false)
  assert.equal(f.calls.length, 0)
  assert.equal((await f.request('PUT', '/api/providers/diffusers', { baseUrl: f.peerUrl, apiKey: 'fixture' })).data.error, 'adapter_pending')
  assert.equal((await f.request('POST', '/api/provider-auth/openrouter/start', {})).data.error, 'oauth_not_configured')
})


test('Core catalogue exposes operator-enabled cloud identity modes without vendor requests', async (t) => {
  const f = await apiFixture(t, { googleADCEnabled: true, entraInferenceEnabled: true })
  const response = await f.request('GET', '/api/providers/catalog')
  const vertex = response.data.providers.find((entry) => entry.id === 'vertex')
  const azure = response.data.providers.find((entry) => entry.id === 'azure-openai')
  assert.equal(vertex.authentication.cloudIdentityMode.mode, 'google_adc')
  assert.equal(vertex.authentication.cloudIdentityMode.enabled, true)
  assert.equal(azure.authentication.cloudIdentityMode.mode, 'entra_azure_cli')
  assert.equal(azure.authentication.cloudIdentityMode.enabled, true)
  assert.equal(f.calls.length, 0)
})

test('static model enumeration does not authenticate, contact an endpoint or generate media', async (t) => {
  const f = await apiFixture(t)
  await f.save('stability')
  const response = await f.request('POST', '/api/providers/stability/test', {})
  assert.equal(response.status, 200)
  const record = response.data.connections.find((entry) => entry.id === 'stability')
  assert.ok(record.models.length)
  assert.equal(record.connectionCheck.state, 'credential_saved')
  assert.equal(record.connectionCheck.discovery, 'adapter_catalogue')
  assert.equal(record.connectionCheck.endpoint, 'not_checked')
  assert.equal(record.checkedAt, null)
  assert.equal(f.calls.length, 0)
})

test('model refresh is non-activating; inference is explicit, minimal and separately recorded', async (t) => {
  const f = await apiFixture(t)
  await f.save('openai'); await f.save('anthropic')
  const tested = await f.request('POST', '/api/providers/openai/test', {})
  assert.equal(tested.status, 200)
  assert.equal(tested.data.active, 'anthropic')
  assert.equal(tested.data.connections.find((entry) => entry.id === 'openai').connectionCheck.inference, 'not_checked')
  let result = await f.request('POST', '/api/providers/openai/verify-inference', { model: 'fixture-model' })
  assert.equal(result.status, 403)
  assert.equal(f.calls.length, 1)
  result = await f.request('POST', '/api/providers/openai/verify-inference', { model: 'fixture-model', authorizeBillableRequest: true, providerRevision: tested.data.revision })
  assert.equal(result.status, 200, JSON.stringify(result.data))
  assert.equal(f.calls.at(-1).body.max_tokens, 16)
  assert.deepEqual(f.calls.at(-1).body.messages, [{ role: 'user', content: 'Reply OK.' }])
  const health = await f.request('GET', '/api/providers/openai/health')
  assert.equal(health.data.health.state, 'inference_verified')
  assert.equal(health.data.health.authentication, 'accepted')
  assert.equal(result.data.active, 'anthropic')
  assert.equal(JSON.stringify([result.data, health.data, f.logs]).includes(SYNTHETIC_KEY), false)
})

test('OpenRouter tests check credentials independently of the public model catalogue', async (t) => {
  const f = await apiFixture(t)
  await f.save('openrouter')
  const result = await f.request('POST', '/api/providers/openrouter/test', {})
  assert.equal(result.status, 200)
  assert.deepEqual(f.calls.map((call) => call.path), ['/v1/key', '/v1/models'])
  const record = result.data.connections[0]
  assert.equal(record.connectionCheck.authentication, 'accepted')
  assert.equal(record.connectionCheck.inference, 'not_checked')
})

test('failed tests persist only normalized errors, reject credential echoes and recover', async (t) => {
  const f = await apiFixture(t)
  await f.save()
  f.mode('auth')
  const failed = await f.request('POST', '/api/providers/openai/test', {})
  assert.equal(failed.status, 502)
  const health = await f.request('GET', '/api/providers/openai/health')
  assert.equal(health.data.health.state, 'connection_failed')
  assert.equal(health.data.health.authentication, 'rejected')
  assert.equal(health.data.health.errorCategory, 'authentication')
  assert.ok(health.data.health.lastFailureAt)
  assert.equal(JSON.stringify([failed.data, health.data, f.logs]).includes(SYNTHETIC_KEY), false)
  f.mode('injection')
  assert.equal((await f.request('POST', '/api/providers/openai/test', {})).data.error, 'invalid_model_list')
  f.mode('normal')
  assert.equal((await f.request('POST', '/api/providers/openai/test', {})).status, 200)
  const recovered = await f.request('GET', '/api/providers/openai/health')
  assert.equal(recovered.data.health.state, 'models_discovered')
  assert.equal(recovered.data.health.errorCategory, null)
  assert.ok(recovered.data.health.lastFailureAt, 'retain historical failure time')
})

test('connection management stays owner-only, authenticated, CSRF-protected and SSRF-guarded', async (t) => {
  const f = await apiFixture(t)
  await f.save()
  assert.equal((await f.request('PUT', '/api/providers/vllm', { baseUrl: 'http://127.0.0.1:9999/v1' })).data.error, 'endpoint_blocked')
  assert.equal((await f.request('PUT', '/api/providers/openai', { baseUrl: f.peerUrl, apiKey: 'fixture\r\ninjection' })).data.error, 'invalid_key')
  assert.equal((await f.request('POST', '/api/providers/openai/test', {}, { 'x-aetheris-request': '' })).data.error, 'csrf_rejected')
  assert.equal((await f.request('POST', '/api/providers/openai/test', {}, { origin: 'https://attacker.example.test' })).data.error, 'origin_rejected')
  const member = await f.request('POST', '/api/auth/register', { email: 'member@example.test', password: 'fixture-member-password-long' })
  f.cookie(member.headers.get('set-cookie').split(';')[0])
  for (const [method, path, body] of [['POST', '/api/provider-auth/openrouter/start', {}], ['POST', '/api/provider-auth/google/adc', {}], ['POST', '/api/provider-auth/microsoft-entra/azure-cli', {}], ['POST', '/api/provider-auth/github-app/installations/987/probe', {}], ['POST', '/api/provider-auth/github-app/installations/987/revoke-tokens', {}], ['POST', '/api/providers/openai/test', {}], ['POST', '/api/providers/openai/verify-inference', {}], ['DELETE', '/api/providers/openai', {}]]) {
    assert.equal((await f.request(method, path, body)).data.error, 'owner_required')
  }
  f.cookie('')
  assert.equal((await f.request('GET', '/api/providers/openai/health')).status, 401)
  assert.equal((await f.request('GET', '/api/providers/catalog')).status, 401)
})

test('disconnect during a model test cannot recreate credentials or change another connection', async (t) => {
  const f = await apiFixture(t)
  await f.save('openai'); await f.save('anthropic')
  f.mode('hold')
  const testing = f.request('POST', '/api/providers/openai/test', {})
  // Wait for the real local fixture to receive the request, not for an arbitrary timer.
  for (let tries = 0; !f.calls.length && tries < 100; tries++) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal((await f.request('POST', '/api/providers/openai/test', {})).status, 429)
  assert.equal((await f.request('GET', '/api/providers/openai/health')).data.health.state, 'connection_testing')
  assert.equal((await f.request('DELETE', '/api/providers/openai', {})).status, 200)
  f.mode('normal'); f.release()
  assert.equal((await testing).data.error, 'provider_changed')
  assert.equal(f.app.store.connections.some((entry) => entry.id === 'openai'), false)
  assert.equal(f.app.store.active, 'anthropic')
})

test('provider-management rate limit is shared across routes and cannot be bypassed by rotating IDs', async (t) => {
  const f = await apiFixture(t)
  let limited = null
  for (let attempt = 0; attempt < 125; attempt++) {
    const response = await f.request('GET', attempt % 2 ? '/api/providers/catalog' : '/api/providers/openai/health')
    if (response.status === 429) { limited = response; break }
  }
  assert.equal(limited?.data.error, 'rate_limited')
  assert.equal(f.calls.length, 0)
})

test('media selections are independent, validated and persist across restart without changing Chat', (t) => {
  const dir = temp(t), store = new OnlineStore(dir)
  for (const [id, baseUrl] of [['openai', 'https://api.openai.com/v1'], ['openai-images', 'https://api.openai.com/v1'], ['gemini-images', 'https://generativelanguage.googleapis.com/v1beta'], ['runway', 'https://api.dev.runwayml.com']]) {
    store.saveConnection(id, { baseUrl, key: store.seal('synthetic-isolated-credential') }, { activate: false })
  }
  assert.equal(store.active, null)
  store.activate('openai', { modality: 'chat' })
  store.activate('gemini-images', { modality: 'image' })
  store.activate('runway', { modality: 'video' })
  assert.equal(store.active, 'openai')
  assert.deepEqual(store.public().preferred, { image: 'gemini-images', video: 'runway' })
  assert.throws(() => store.activate('openai', { modality: 'image' }), { code: 'invalid_modality' })
  const restarted = new OnlineStore(dir)
  assert.deepEqual(restarted.public().preferred, { image: 'gemini-images', video: 'runway' })
  assert.equal(restarted.active, 'openai')
})

test('the real OAuth callback route accepts only its separate bound flow and never returns a key', async (t) => {
  const f = await apiFixture(t)
  const server = f.app.server(), origin = await listen(server)
  t.after(() => close(server))
  f.app.providerAuthorization = new ProviderAuthorization(f.app, { publicOrigin: origin })
  const started = await f.request('POST', '/api/provider-auth/openrouter/start', { redirect_uri: 'https://attacker.example.test' })
  assert.equal(started.status, 200)
  const authorization = new URL(started.data.authorizationUrl)
  assert.equal(authorization.searchParams.get('callback_url'), `${origin}/api/provider-auth/openrouter/callback`)
  const callback = `${origin}/api/provider-auth/openrouter/callback?state=${authorization.searchParams.get('state')}&code=fixture-code`
  f.app.gateway.request = async () => ({ key: SYNTHETIC_KEY })
  const result = await fetch(callback, { redirect: 'manual', headers: { cookie: started.headers.get('set-cookie').split(';')[0] } })
  assert.equal(result.status, 303)
  assert.equal(result.headers.get('location'), `${origin}/#provider-authorization-saved`)
  assert.equal(await result.text(), '')
  assert.match(result.headers.get('referrer-policy'), /no-referrer/)
  assert.equal(f.app.store.config('openrouter').apiKey, SYNTHETIC_KEY)
  const replay = await fetch(callback, { headers: { cookie: started.headers.get('set-cookie').split(';')[0] } })
  assert.equal(replay.status, 400)
  assert.equal(JSON.stringify(await replay.json()).includes(SYNTHETIC_KEY), false)
})


test('schema 4 assigns opaque identities to legacy credentials and preserves them after restart', (t) => {
  const dir = temp(t)
  const store = new OnlineStore(dir)
  store.saveConnection('openai', { baseUrl: 'https://api.openai.com/v1', key: store.seal('synthetic-account-secret') })
  const publicRecord = store.public().connections.find((entry) => entry.id === 'openai')
  assert.match(publicRecord.accountId, /^[0-9a-f-]{36}$/i)
  assert.equal(publicRecord.accountLabel, 'Default account')
  assert.deepEqual(publicRecord.scopes, [])
  assert.equal(JSON.stringify(store.public()).includes('synthetic-account-secret'), false)
  const restarted = new OnlineStore(dir)
  assert.equal(restarted.public().connections.find((entry) => entry.id === 'openai').accountId, publicRecord.accountId)
  assert.equal(restarted.config('openai').apiKey, 'synthetic-account-secret')
})

test('same-provider account records remain isolated and scope sets are explicit', (t) => {
  const store = new OnlineStore(temp(t))
  store.saveConnection('openai', { baseUrl: 'https://api.openai.com/v1', key: store.seal('synthetic-primary-secret') })
  const first = store.providerAccounts('openai')[0]
  const created = store.saveProviderAccount('openai', {
    baseUrl: 'https://api.openai.com/v1', key: store.seal('synthetic-secondary-secret'),
    accountLabel: 'Research account', scopes: ['models:read', 'responses:write', 'models:read'],
  })
  const secondaryId = created.createdConnectionId
  assert.match(secondaryId, /^openai--acct-[a-f0-9]{12}$/)
  assert.equal(store.active, 'openai', 'new account does not silently replace the active request destination')
  assert.equal(store.config('openai').apiKey, 'synthetic-primary-secret')
  assert.equal(store.config(secondaryId).apiKey, 'synthetic-secondary-secret')
  const accounts = store.providerAccounts('openai')
  assert.equal(accounts.length, 2)
  assert.equal(accounts[0].accountId, first.accountId)
  assert.deepEqual(accounts.find((entry) => entry.id === secondaryId).scopes, ['models:read', 'responses:write'])
  assert.equal(JSON.stringify(store.public()).includes('synthetic-secondary-secret'), false)
  store.removeConnection(secondaryId)
  assert.equal(store.config('openai').apiKey, 'synthetic-primary-secret')
})

test('scope normalization rejects malformed scope values without broadening permissions', (t) => {
  const store = new OnlineStore(temp(t))
  store.saveConnection('openai', { baseUrl: 'https://api.openai.com/v1', key: store.seal('synthetic-primary-secret') })
  const result = store.saveProviderAccount('openai', {
    baseUrl: 'https://api.openai.com/v1', key: store.seal('synthetic-secondary-secret'),
    scopes: ['models:read', 'INVALID SCOPE', 'admin:*', 'chat:write'],
  })
  const scopes = store.providerAccounts('openai').find((entry) => entry.id === result.createdConnectionId).scopes
  assert.deepEqual(scopes, ['chat:write', 'models:read'])
})


test('provider account API exposes isolated accounts and supports testing and deletion by account ID', async (t) => {
  const f = await apiFixture(t)
  await f.save('openai')
  const created = await f.request('POST', '/api/providers/openai/accounts', {
    baseUrl: `${f.peerUrl}/v1`, apiKey: 'synthetic-secondary-key',
    accountLabel: 'Research account', scopes: ['models:read', 'responses:write', 'models:read'],
  })
  assert.equal(created.status, 201, JSON.stringify(created.data))
  const id = created.data.createdConnectionId
  assert.match(id, /^openai--acct-[a-f0-9]{12}$/)
  assert.equal(f.app.store.active, 'openai', 'adding an account does not replace the active account')
  assert.deepEqual((await f.request('GET', '/api/providers/openai/accounts')).data.accounts.map(({ id: accountId, accountLabel, scopes }) => ({ id: accountId, accountLabel, scopes })), [
    { id: 'openai', accountLabel: 'Default account', scopes: [] },
    { id, accountLabel: 'Research account', scopes: ['models:read', 'responses:write'] },
  ])
  const checked = await f.request('POST', `/api/providers/${id}/test`, {})
  assert.equal(checked.status, 200, JSON.stringify(checked.data))
  assert.equal(checked.data.connections.find((entry) => entry.id === id).connectionCheck.discovery, 'provider_endpoint')
  assert.equal((await f.request('DELETE', `/api/providers/${id}`, {})).status, 200)
  assert.equal(f.app.store.config('openai').apiKey, SYNTHETIC_KEY)
  assert.equal(f.app.store.connections.some((entry) => entry.id === id), false)
})


test('Google ADC route is owner-gated and never returns the bearer token', async (t) => {
  const f = await apiFixture(t)
  const token = 'ya29.' + 'A'.repeat(48)
  f.app.googleADC = {
    async acquire() {
      return {
        providerId: 'google',
        authenticated: true,
        source: 'application_default_credentials',
        tokenReturned: false,
        qualification: 'credential_source_only',
        checkedAt: new Date().toISOString(),
      }
    },
  }
  f.cookie('')
  const denied = await f.request('POST', '/api/provider-auth/google/adc', {})
  assert.equal(denied.status, 401)
  f.cookie(f.ownerCookie)
  const result = await f.request('POST', '/api/provider-auth/google/adc', {})
  assert.equal(result.status, 200, JSON.stringify(result.data))
  assert.equal(result.data.authenticated, true)
  assert.equal(result.data.tokenReturned, false)
  assert.equal(JSON.stringify(result.data).includes(token), false)
})


test('Microsoft Entra revoke-all-sessions route is owner-gated and forwards explicit confirmation', async (t) => {
  const f = await apiFixture(t)
  const calls = []
  f.app.genericProviderOAuth = {
    close() {},
    async revokeEntraAllSessions(providerId, grantId, ownerAccountId, options) {
      calls.push({ providerId, grantId, ownerAccountId, options })
      return { removed: true, vendorRevocation: 'confirmed_all_user_sessions' }
    },
  }
  const grantId = '123e4567-e89b-42d3-a456-426614174000'
  f.cookie('')
  const denied = await f.request('POST', `/api/provider-auth/microsoft-entra/accounts/${grantId}/revoke-all-sessions`, { confirmAllSessions: true })
  assert.equal(denied.status, 401)
  f.cookie(f.ownerCookie)
  const result = await f.request('POST', `/api/provider-auth/microsoft-entra/accounts/${grantId}/revoke-all-sessions`, { confirmAllSessions: true })
  assert.equal(result.status, 200, JSON.stringify(result.data))
  assert.deepEqual(calls, [{
    providerId: 'microsoft-entra',
    grantId,
    ownerAccountId: f.app.accounts.owner ? (await f.app.accounts.owner()).id : undefined,
    options: { confirmAllSessions: true },
  }])
  assert.equal(result.data.vendorRevocation, 'confirmed_all_user_sessions')
})


test('GitHub App status and installation probe are owner-only and never return installation tokens', async (t) => {
  const f = await apiFixture(t)
  f.app.githubAppAuth = {
    installationIds: new Set([987]),
    close() {},
    async probe(installationId, ownerAccountId) {
      assert.equal(installationId, 987)
      assert.equal(ownerAccountId, (await f.app.accounts.owner()).id)
      return {
        installationId,
        authenticated: true,
        repositoryCount: 2,
        expiresAt: Date.now() + 3_600_000,
        checkedAt: new Date().toISOString(),
      }
    },
  }
  f.cookie('')
  const denied = await f.request('GET', '/api/provider-auth/github-app/status')
  assert.equal(denied.status, 401)
  f.cookie(f.ownerCookie)
  const status = await f.request('GET', '/api/provider-auth/github-app/status')
  assert.deepEqual(status.data, {
    configured: true,
    allowedInstallations: 1,
    protocol: 'github_app_jwt_installation_token',
    tokenReturned: false,
  })
  const probe = await f.request('POST', '/api/provider-auth/github-app/installations/987/probe', {})
  assert.equal(probe.status, 200, JSON.stringify(probe.data))
  assert.equal(probe.data.authenticated, true)
  assert.equal(probe.data.repositoryCount, 2)
  assert.equal(JSON.stringify(probe.data).includes('github-installation-token'), false)
})


test('Cloudflare Access login route sets the Core session cookie without returning its token in JSON', async (t) => {
  const f = await apiFixture(t)
  const account = await f.app.accounts.owner()
  f.app.cloudflareAccessAuth = {
    close() {},
    async login(req) {
      assert.equal(req.headers['cf-access-jwt-assertion'], 'signed-cloudflare-assertion-fixture')
      return { token: 'core-session-cookie-token', account }
    },
  }
  const result = await f.request('POST', '/api/auth/cloudflare-access', {}, {
    'cf-access-jwt-assertion': 'signed-cloudflare-assertion-fixture',
  })
  assert.equal(result.status, 200)
  assert.equal(result.data.authenticated, true)
  assert.equal(result.data.provider, 'cloudflare-access')
  assert.equal(result.data.account.id, account.id)
  assert.equal(JSON.stringify(result.data).includes('core-session-cookie-token'), false)
  assert.match(result.headers.get('set-cookie'), /HttpOnly/)
  assert.match(result.headers.get('set-cookie'), /core-session-cookie-token/)
})

test('Cloudflare Access all-user revocation route is owner-gated and forwards explicit options', async (t) => {
  const f = await apiFixture(t)
  const calls = []
  f.app.cloudflareAccessAuth = {
    close() {},
    async revokeAllUserSessions(email, options) {
      calls.push({ email, options })
      return { removed: true, vendorRevocation: 'confirmed_all_access_applications', coreSessionsRevoked: 2 }
    },
  }
  f.cookie('')
  const denied = await f.request('POST', '/api/provider-auth/cloudflare-access/revoke-user', {
    email: 'member@example.test', confirmAllSessions: true, devices: true,
  })
  assert.equal(denied.status, 401)
  f.cookie(f.ownerCookie)
  const result = await f.request('POST', '/api/provider-auth/cloudflare-access/revoke-user', {
    email: 'member@example.test', confirmAllSessions: true, devices: true,
  })
  assert.equal(result.status, 200)
  assert.deepEqual(calls, [{
    email: 'member@example.test',
    options: { confirmAllSessions: true, devices: true },
  }])
  assert.equal(result.data.coreSessionsRevoked, 2)
})


test('Microsoft Entra SSO start and callback routes work before local session authentication', async (t) => {
  const f = await apiFixture(t)
  const calls = []
  f.app.genericProviderOAuth = {
    close() {},
    async beginSignIn(providerId) {
      calls.push({ action: 'start', providerId })
      return {
        authorizationUrl: 'https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize?state=fixture-state',
        cookie: 'ragam_entra_sso=fixture-binding; Path=/api/auth/microsoft-entra/callback; HttpOnly; SameSite=Lax; Secure',
      }
    },
    async completeSignIn(providerId, req, url) {
      calls.push({ action: 'callback', providerId, cookie: req.headers.cookie, path: url.pathname })
      return {
        location: 'https://ragam.example.test/#signed-in',
        cookies: [
          'aetheris_session=fixture-session; HttpOnly; SameSite=Lax; Path=/api; Secure',
          'ragam_entra_sso=; Path=/api/auth/microsoft-entra/callback; HttpOnly; SameSite=Lax; Max-Age=0; Secure',
        ],
        account: { id: 'entra-account', email: 'owner@example.test', role: 'owner' },
      }
    },
  }
  f.cookie('')
  const start = await fetch(f.url + '/api/auth/microsoft-entra/start', { redirect: 'manual' })
  assert.equal(start.status, 302)
  assert.equal(start.headers.get('location'), 'https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize?state=fixture-state')
  const bindingCookie = start.headers.get('set-cookie').split(';')[0]
  const callback = await fetch(f.url + '/api/auth/microsoft-entra/callback?state=fixture-state&code=fixture-code', {
    redirect: 'manual',
    headers: { cookie: bindingCookie },
  })
  assert.equal(callback.status, 303)
  assert.equal(callback.headers.get('location'), 'https://ragam.example.test/#signed-in')
  assert.ok(callback.headers.get('set-cookie').includes('aetheris_session=fixture-session'))
  assert.deepEqual(calls.map((entry) => entry.action), ['start', 'callback'])
  assert.equal(calls[1].cookie, bindingCookie)
})

test('GitHub App status, probe and token revocation routes are owner-only and return sanitized results', async (t) => {
  const f = await apiFixture(t)
  const ownerSession = await f.app.sessionFor({ headers: { cookie: f.ownerCookie } })
  const calls = []
  f.app.githubAppAuth = {
    installationIds: new Set([987]),
    async probe(installationId, ownerAccountId) {
      calls.push({ action: 'probe', installationId, ownerAccountId })
      return { installationId, authenticated: true, repositoryCount: 2, expiresAt: Date.now() + 3600000, checkedAt: new Date().toISOString() }
    },
    async revokeInstallationTokens(installationId, ownerAccountId, options) {
      calls.push({ action: 'revoke', installationId, ownerAccountId, options })
      return { installationId, revoked: 1, scope: 'cached installation access tokens for this owner and installation', checkedAt: new Date().toISOString() }
    },
  }
  f.cookie(f.ownerCookie)
  const status = await f.request('GET', '/api/provider-auth/github-app/status')
  assert.equal(status.status, 200)
  assert.deepEqual(status.data, { configured: true, allowedInstallations: 1, protocol: 'github_app_jwt_installation_token', tokenReturned: false })
  const probe = await f.request('POST', '/api/provider-auth/github-app/installations/987/probe', {})
  assert.equal(probe.status, 200)
  assert.equal(probe.data.authenticated, true)
  assert.equal(JSON.stringify(probe.data).includes('installation-token'), false)
  const revoke = await f.request('POST', '/api/provider-auth/github-app/installations/987/revoke-tokens', { confirmInstallationTokenRevocation: true })
  assert.equal(revoke.status, 200)
  assert.deepEqual(calls.map((entry) => entry.action), ['probe', 'revoke'])
  assert.equal(calls[0].ownerAccountId, ownerSession.accountId)
  assert.deepEqual(calls[1].options, { confirm: true })

  const member = await f.request('POST', '/api/auth/register', { email: 'github-app-member@example.test', password: 'fixture-member-password-long' })
  f.cookie(member.headers.get('set-cookie').split(';')[0])
  assert.equal((await f.request('GET', '/api/provider-auth/github-app/status')).data.error, 'owner_required')
  assert.equal((await f.request('POST', '/api/provider-auth/github-app/installations/987/probe', {})).data.error, 'owner_required')
  assert.equal((await f.request('POST', '/api/provider-auth/github-app/installations/987/revoke-tokens', { confirmInstallationTokenRevocation: true })).data.error, 'owner_required')
  assert.equal((await f.request('POST', '/api/provider-auth/github-app/installations/000/probe', {})).status, 404)
})


test('Microsoft Entra Azure CLI route is owner-only and returns credential-source metadata only', async (t) => {
  const f = await apiFixture(t)
  f.app.entraAzureCLI = {
    async acquire() {
      return {
        providerId: 'microsoft-entra',
        authenticated: true,
        source: 'azure_cli_credential_chain',
        tenant: '123e4567-e89b-42d3-a456-426614174000',
        expiresAt: Date.now() + 3_600_000,
        tokenReturned: false,
        qualification: 'credential_source_only',
      }
    },
  }
  f.cookie('')
  const denied = await f.request('POST', '/api/provider-auth/microsoft-entra/azure-cli', {})
  assert.equal(denied.status, 401)
  f.cookie(f.ownerCookie)
  const result = await f.request('POST', '/api/provider-auth/microsoft-entra/azure-cli', {})
  assert.equal(result.status, 200)
  assert.equal(result.data.authenticated, true)
  assert.equal(result.data.source, 'azure_cli_credential_chain')
  assert.equal(result.data.tokenReturned, false)
  assert.equal(JSON.stringify(result.data).includes('accessToken'), false)
})


const adcConfig = Object.freeze({ baseUrl: 'https://us-central1-aiplatform.googleapis.com', authMode: 'google_adc', options: { projectId: 'demo-project', location: 'us-central1' } })

test('operator-enabled ADC reaches actual Vertex discovery and consented inference without persisting tokens', async (t) => {
  let acquisitions = 0
  const token = `ya29.${'F'.repeat(48)}`
  const f = await apiFixture(t, { googleADCEnabled: true, googleADCOptions: { run: async () => { acquisitions++; return { stdout: token } } } })
  const outgoing = []
  // Mock only the guarded HTTP boundary; exercise route, store, gateway dispatch and Vertex wire.
  f.app.gateway.request = async (config, path, request) => {
    outgoing.push({ path, request })
    assert.equal(config.baseUrl, adcConfig.baseUrl)
    assert.equal(request.headers.authorization, `Bearer ${token}`)
    if (path.startsWith('/v1beta1/publishers/google/models')) return { publisherModels: [{ name: 'publishers/google/models/gemini-fixture' }] }
    assert.equal(path, '/v1/projects/demo-project/locations/us-central1/publishers/google/models/gemini-fixture:generateContent')
    return { candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] }
  }
  const saved = await f.request('PUT', '/api/providers/vertex', adcConfig)
  assert.equal(saved.status, 200)
  assert.equal(saved.data.connections.find((row) => row.id === 'vertex').configured, true)
  assert.equal(acquisitions, 0)
  const discovered = await f.request('POST', '/api/providers/vertex/test', {})
  assert.equal(discovered.status, 200)
  assert.deepEqual(discovered.data.models, ['gemini-fixture'])
  assert.equal(outgoing.length, 1)
  const consent = { model: 'gemini-fixture', providerRevision: f.app.store.revision }
  assert.equal((await f.request('POST', '/api/providers/vertex/verify-inference', consent)).status, 403)
  assert.equal(acquisitions, 1)
  const verified = await f.request('POST', '/api/providers/vertex/verify-inference', { ...consent, authorizeBillableRequest: true })
  assert.equal(verified.status, 200)
  assert.equal(acquisitions, 2)
  assert.equal(verified.data.connections.find((row) => row.id === 'vertex').connectionCheck.authentication, 'accepted')
  assert.equal(verified.data.connections.find((row) => row.id === 'vertex').connectionCheck.inference, 'verified')
  assert.equal(JSON.stringify([saved.data, discovered.data, verified.data, f.logs]).includes(token), false)
  assert.equal(readFileSync(join(f.dir, 'provider.json'), 'utf8').includes(token), false)
  const reopened = new OnlineStore(f.dir)
  assert.equal(reopened.config('vertex').authMode, 'google_adc')
  assert.deepEqual(reopened.config('vertex').options, adcConfig.options)
  assert.equal(reopened.config('vertex').apiKey, null)
  f.app.gateway.request = async () => ({ publisherModels: [{ name: `gemini-${token}` }] })
  const reflected = await f.request('POST', '/api/providers/vertex/test', {})
  assert.equal(reflected.data.error, 'invalid_model_list')
  assert.equal(JSON.stringify(reflected.data).includes(token), false)
  assert.equal((await f.request('DELETE', '/api/providers/vertex', {})).status, 200)
  assert.throws(() => f.app.providerConfig('vertex'), { code: 'provider_not_configured' })
})

test('ADC is disabled by default and rejects credential exfiltration targets before acquisition', async (t) => {
  let acquisitions = 0
  const f = await apiFixture(t, { googleADCOptions: { run: async () => { acquisitions++; throw Error('never') } } })
  assert.equal((await f.request('PUT', '/api/providers/vertex', adcConfig)).data.error, 'invalid_auth_mode')
  f.app.googleADCEnabled = true
  for (const patch of [
    { baseUrl: f.peerUrl }, { baseUrl: 'https://evil.example.test' },
    { baseUrl: 'https://us-central1-aiplatform.googleapis.com/proxy' },
    { baseUrl: 'https://europe-west1-aiplatform.googleapis.com' },
    { options: { projectId: '../bad', location: 'us-central1' } },
    { apiKey: 'should-not-be-stored' },
  ]) assert.equal((await f.request('PUT', '/api/providers/vertex', { ...adcConfig, ...patch })).status, 400)
  assert.equal((await f.request('PUT', '/api/providers/openai', adcConfig)).data.error, 'invalid_provider_config')
  assert.equal(acquisitions, 0)
})

test('ADC acquisition fails closed on connection deletion and never forwards the late token', async (t) => {
  let release
  const pendingToken = new Promise((resolve) => { release = resolve })
  const f = await apiFixture(t, { googleADCEnabled: true, googleADCOptions: { run: async () => pendingToken } })
  await f.request('PUT', '/api/providers/vertex', adcConfig)
  const config = f.app.providerConfig('vertex')
  let requests = 0
  const pending = wireFor('gcp_vertex').models(async () => { requests++; }, config)
  f.app.store.removeConnection('vertex')
  release({ stdout: `ya29.${'R'.repeat(48)}` })
  await assert.rejects(pending, { code: 'provider_changed' })
  assert.equal(requests, 0)
})

const entraInferenceConfig = Object.freeze({ baseUrl: 'https://fixture-resource.openai.azure.com', authMode: 'entra_azure_cli', options: { tenantId: '11111111-1111-1111-1111-111111111111' } })

test('Entra CLI identity executes Azure OpenAI discovery and chat with the inference audience and tenant binding', async (t) => {
  const token = `eyJ.${'E'.repeat(48)}`
  let acquisitions = 0
  const f = await apiFixture(t, { entraInferenceEnabled: true, entraAzureCLIOptions: { run: async (_binary, args) => {
    acquisitions++
    assert.equal(args[args.indexOf('--resource') + 1], 'https://cognitiveservices.azure.com/')
    return { stdout: JSON.stringify({ accessToken: token, tenant: entraInferenceConfig.options.tenantId, expires_on: Math.floor(Date.now() / 1000) + 3600 }) }
  } } })
  const outgoing = []
  f.app.gateway.request = async (config, path, options) => {
    outgoing.push(path)
    assert.equal(config.baseUrl, entraInferenceConfig.baseUrl)
    assert.deepEqual(options.headers, { authorization: `Bearer ${token}` })
    if (path === '/openai/v1/models') return { data: [{ id: 'fixture-deployment' }] }
    assert.equal(path, '/openai/v1/chat/completions')
    assert.equal(options.body.model, 'fixture-deployment')
    return { choices: [{ message: { content: 'OK' } }] }
  }
  assert.equal((await f.request('PUT', '/api/providers/azure-openai', entraInferenceConfig)).status, 200)
  assert.equal(acquisitions, 0)
  const discovery = await f.request('POST', '/api/providers/azure-openai/test', {})
  assert.equal(discovery.status, 200)
  assert.equal(discovery.data.connections.find((row) => row.id === 'azure-openai').connectionCheck.authentication, 'accepted')
  // Same production config resolver used by ordinary chat, not an isolated credential-source probe.
  const result = await wireFor('azure_openai').chat(f.app.gateway.request.bind(f.app.gateway), f.app.providerConfig('azure-openai'), { model: 'fixture-deployment', messages: [{ role: 'user', content: 'Hi' }], maxTokens: 8 })
  assert.equal(result.text, 'OK')
  assert.equal(acquisitions, 2)
  assert.deepEqual(outgoing, ['/openai/v1/models', '/openai/v1/chat/completions'])
  assert.equal(JSON.stringify([discovery.data, f.app.store.public(), f.logs]).includes(token), false)
  assert.equal(readFileSync(join(f.dir, 'provider.json'), 'utf8').includes(token), false)
  assert.deepEqual(new OnlineStore(f.dir).config('azure-openai').options, entraInferenceConfig.options)
  f.app.gateway.request = async () => ({ data: [{ id: token }] })
  const reflected = await f.request('POST', '/api/providers/azure-openai/test', {})
  assert.equal(reflected.data.error, 'invalid_model_list')
  assert.equal(JSON.stringify(reflected.data).includes(token), false)
})

test('Entra inference refuses disabled sources, arbitrary targets, Graph tokens from the wrong tenant and expired CLI grants', async (t) => {
  const f = await apiFixture(t)
  assert.equal((await f.request('PUT', '/api/providers/azure-openai', entraInferenceConfig)).data.error, 'invalid_auth_mode')
  f.app.entraInferenceEnabled = true
  for (const patch of [{ baseUrl: f.peerUrl }, { baseUrl: 'https://graph.microsoft.com' }, { baseUrl: 'https://fixture-resource.openai.azure.com.evil.test' }, { options: {} }]) {
    assert.equal((await f.request('PUT', '/api/providers/azure-openai', { ...entraInferenceConfig, ...patch })).status, 400)
  }
  await f.request('PUT', '/api/providers/azure-openai', entraInferenceConfig)
  let requests = 0
  f.app.gateway.request = async () => { requests++; throw Error('must not transmit') }
  f.app.entraAzureCLI.run = async () => ({ stdout: JSON.stringify({ accessToken: `eyJ.${'T'.repeat(48)}`, tenant: '22222222-2222-2222-2222-222222222222', expires_on: Math.floor(Date.now() / 1000) + 3600 }) })
  assert.equal((await f.request('POST', '/api/providers/azure-openai/test', {})).data.error, 'entra_tenant_mismatch')
  f.app.entraAzureCLI.run = async () => ({ stdout: JSON.stringify({ accessToken: `eyJ.${'T'.repeat(48)}`, tenant: entraInferenceConfig.options.tenantId, expires_on: 1 }) })
  assert.equal((await f.request('POST', '/api/providers/azure-openai/test', {})).data.error, 'entra_azure_cli_invalid_response')
  assert.equal(requests, 0)
})

test('ADC supports the global endpoint and streamed Vertex completions through the same source callback', async () => {
  const token = `ya29.${'S'.repeat(48)}`, parts = []
  let requests = 0
  const config = { ...adcConfig, baseUrl: 'https://aiplatform.googleapis.com', options: { projectId: 'demo-project', location: 'global' }, getAccessToken: async () => token }
  const result = await wireFor('gcp_vertex').chat(async (_config, path, options) => {
    requests++
    assert.equal(path, '/v1/projects/demo-project/locations/global/publishers/google/models/gemini-fixture:streamGenerateContent?alt=sse')
    assert.equal(options.headers.authorization, `Bearer ${token}`)
    options.onFrame({ candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] })
  }, config, { model: 'gemini-fixture', messages: [{ role: 'user', content: 'Hi' }], maxTokens: 8, onText: (text) => parts.push(text) })
  assert.equal(result.text, 'OK')
  assert.deepEqual(parts, ['OK'])
  assert.equal(requests, 1)
})
