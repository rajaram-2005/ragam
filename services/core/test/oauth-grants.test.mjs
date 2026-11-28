import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OnlineStore } from '../src/online/store.mjs'
import { OAuthGrantStore, OAuthTokenManager } from '../src/online/oauth-grants.mjs'

const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-oauth-grants-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const owner = 'owner-account-fixture'
const tokens = { accessToken: 'access-token-fixture', tokenType: 'Bearer', refreshToken: 'refresh-token-fixture', expiresAt: 1_800_000_000_000, refreshExpiresAt: null }

test('OAuth grants are encrypted, account-owned, isolated, and survive restart', (t) => {
  const dir = temp(t), vault = new OnlineStore(dir)
  const grants = new OAuthGrantStore({ dir, vault })
  const created = grants.save({
    providerId: 'google',
    ownerAccountId: owner,
    accountLabel: 'Work account',
    issuer: 'https://accounts.google.com',
    scopes: ['openid', 'email', 'openid'],
    tokens,
  })
  assert.match(created.id, /^[0-9a-f-]{36}$/i)
  assert.equal(created.providerId, 'google')
  assert.equal(created.hasRefreshToken, true)
  assert.deepEqual(created.scopes, ['email', 'openid'])
  assert.equal(JSON.stringify(created).includes(tokens.accessToken), false)
  assert.deepEqual(grants.tokens(created.id, owner), { ...tokens, refreshExpiresAt: null })
  assert.throws(() => grants.tokens(created.id, 'different-account'), { code: 'oauth_grant_not_found' })
  assert.deepEqual(grants.list('google', owner), [created])
  assert.deepEqual(grants.list('google', 'different-account'), [])
  const raw = readFileSync(join(dir, 'oauth-grants.json'), 'utf8')
  assert.equal(raw.includes(tokens.accessToken), false)
  assert.equal(raw.includes(tokens.refreshToken), false)
  assert.equal(statSync(join(dir, 'oauth-grants.json')).mode & 0o777, 0o600)

  const restarted = new OAuthGrantStore({ dir, vault: new OnlineStore(dir) })
  assert.deepEqual(restarted.tokens(created.id, owner), tokens)
  assert.equal(restarted.list(null, owner).length, 1)
})

test('OAuth grant refresh replaces the encrypted token pair without broadening scopes', (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  const created = grants.save({ providerId: 'slack', ownerAccountId: owner, scopes: ['chat:write'], tokens })
  const rotated = { accessToken: 'rotated-access-token', tokenType: 'Bearer', refreshToken: 'rotated-refresh-token', expiresAt: 1_800_003_600_000, refreshExpiresAt: null }
  const updated = grants.replaceTokens(created.id, owner, rotated)
  assert.equal(updated.expiresAt, rotated.expiresAt)
  assert.deepEqual(updated.scopes, ['chat:write'])
  assert.deepEqual(grants.tokens(created.id, owner), rotated)
  assert.throws(() => grants.replaceTokens(created.id, owner, { accessToken: 'final-access', tokenType: 'Bearer', expiresAt: null }, ['chat:read']), { code: 'oauth_scope_escalation' })
  assert.deepEqual(grants.tokens(created.id, owner), rotated)
})

test('OAuth grants reject unsafe identifiers, issuers, labels and token bundles', (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  assert.throws(() => grants.save({ providerId: '../secrets', ownerAccountId: owner, tokens }), { code: 'oauth_invalid_grant' })
  assert.throws(() => grants.save({ providerId: 'google', ownerAccountId: owner, issuer: 'http://accounts.google.com', tokens }), { code: 'oauth_invalid_grant' })
  assert.throws(() => grants.save({ providerId: 'google', ownerAccountId: owner, accountLabel: 'bad\nlabel', tokens }), { code: 'oauth_invalid_account_label' })
  assert.throws(() => grants.save({ providerId: 'google', ownerAccountId: owner, tokens: { ...tokens, tokenType: 'MAC' } }), { code: 'oauth_invalid_token_set' })
})

test('OAuth grant removal is local, owner-scoped and irreversible from the store API', (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  const created = grants.save({ providerId: 'discord', ownerAccountId: owner, tokens })
  assert.throws(() => grants.remove(created.id, 'another-owner'), { code: 'oauth_grant_not_found' })
  assert.equal(grants.remove(created.id, owner).id, created.id)
  assert.deepEqual(grants.list(null, owner), [])
  assert.throws(() => grants.tokens(created.id, owner), { code: 'oauth_grant_not_found' })
})
test('OAuth token manager coalesces concurrent refreshes and persists rotated credentials', async (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  const expired = { ...tokens, expiresAt: 1_700_000_000_000, refreshExpiresAt: 1_800_000_003_000 }
  const created = grants.save({ providerId: 'slack', ownerAccountId: owner, scopes: ['chat:write'], tokens: expired })
  const provider = {
    providerId: 'slack', clientId: 'slack-client', clientSecret: null, clientAuthMethod: 'none',
    authorizationEndpoint: 'https://id.example.test/authorize',
    tokenEndpoint: 'https://id.example.test/token',
    redirectUri: 'https://ragam.example.test/callback',
    allowedOrigins: ['https://id.example.test'], oidc: false, scopes: ['chat:write'],
  }
  let resolveExchange, exchanges = 0
  const response = new Promise((resolve) => { resolveExchange = resolve })
  const manager = new OAuthTokenManager({
    grants, providers: { slack: provider }, now: () => 1_800_000_000_000,
    request: async (providerConfig, request) => {
      exchanges += 1
      assert.equal(providerConfig.providerId, 'slack')
      assert.equal(new URL(request.url).origin, 'https://id.example.test')
      assert.equal(new URLSearchParams(request.body).get('grant_type'), 'refresh_token')
      return response
    },
  })
  const first = manager.accessToken(created.id, owner, ['chat:write'])
  const second = manager.accessToken(created.id, owner, ['chat:write'])
  resolveExchange({ access_token: 'rotated-access', refresh_token: 'rotated-refresh', token_type: 'Bearer', expires_in: 3600, scope: 'chat:write' })
  assert.deepEqual(await Promise.all([first, second]), ['rotated-access', 'rotated-access'])
  assert.equal(exchanges, 1)
  assert.deepEqual(grants.tokens(created.id, owner), {
    accessToken: 'rotated-access', tokenType: 'Bearer', refreshToken: 'rotated-refresh', expiresAt: 1_800_003_600_000, refreshExpiresAt: 1_800_000_003_000,
  })
})

test('OAuth token manager enforces required scopes and refuses scope escalation during refresh', async (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  const created = grants.save({ providerId: 'discord', ownerAccountId: owner, scopes: ['identify'], tokens: { ...tokens, expiresAt: 1_700_000_000_000 } })
  const provider = {
    providerId: 'discord', clientId: 'discord-client', clientSecret: null, clientAuthMethod: 'none',
    authorizationEndpoint: 'https://id.example.test/authorize',
    tokenEndpoint: 'https://id.example.test/token',
    redirectUri: 'https://ragam.example.test/callback',
    allowedOrigins: ['https://id.example.test'], oidc: false, scopes: ['identify'],
  }
  const manager = new OAuthTokenManager({
    grants, providers: { discord: provider }, now: () => 1_800_000_000_000,
    request: async (_providerConfig, _request) => ({ access_token: 'unexpected', token_type: 'Bearer', expires_in: 3600, scope: 'identify guilds' }),
  })
  await assert.rejects(manager.accessToken(created.id, owner, ['guilds']), { code: 'oauth_scope_insufficient' })
  await assert.rejects(manager.accessToken(created.id, owner, ['identify']), { code: 'oauth_scope_escalation' })
  assert.deepEqual(grants.tokens(created.id, owner), { ...tokens, expiresAt: 1_700_000_000_000, refreshExpiresAt: null })
})



test('explicit OAuth refresh rotates a still-valid access token immediately', async (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  const created = grants.save({
    providerId: 'slack',
    ownerAccountId: owner,
    scopes: ['chat:write'],
    tokens: {
      accessToken: 'still-valid-access',
      tokenType: 'Bearer',
      refreshToken: 'refresh-now',
      expiresAt: 1_800_003_600_000,
      refreshExpiresAt: null,
    },
  })
  const provider = {
    providerId: 'slack', clientId: 'slack-client', clientSecret: null, clientAuthMethod: 'none',
    authorizationEndpoint: 'https://id.example.test/authorize',
    tokenEndpoint: 'https://id.example.test/token',
    redirectUri: 'https://ragam.example.test/callback',
    allowedOrigins: ['https://id.example.test'], oidc: false, scopes: ['chat:write'],
  }
  let calls = 0
  const manager = new OAuthTokenManager({
    grants,
    providers: { slack: provider },
    now: () => 1_800_000_000_000,
    request: async (_provider, _request) => {
      calls += 1
      return { access_token: 'force-rotated', refresh_token: 'force-refresh-rotated', token_type: 'Bearer', expires_in: 3600, scope: 'chat:write' }
    },
  })
  assert.equal(await manager.accessToken(created.id, owner, ['chat:write']), 'still-valid-access')
  assert.equal(calls, 0)
  assert.equal(await manager.refreshNow(created.id, owner, ['chat:write']), 'force-rotated')
  assert.equal(calls, 1)
  assert.equal(await manager.accessToken(created.id, owner, ['chat:write']), 'force-rotated')
  assert.equal(calls, 1)
})

test('OAuth token manager refuses expired refresh credentials without network calls', async (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  const created = grants.save({
    providerId: 'discord',
    ownerAccountId: owner,
    scopes: ['identify'],
    tokens: {
      accessToken: 'old-access',
      tokenType: 'Bearer',
      refreshToken: 'expired-refresh',
      expiresAt: 1_700_000_000_000,
      refreshExpiresAt: 1_700_000_001_000,
    },
  })
  let calls = 0
  const manager = new OAuthTokenManager({
    grants,
    providers: { discord: { providerId: 'discord' } },
    request: async () => { calls += 1; throw new Error('must not call an expired refresh token') },
    now: () => 1_800_000_000_000,
  })
  await assert.rejects(manager.accessToken(created.id, owner), { code: 'oauth_refresh_token_expired' })
  assert.equal(calls, 0)
})

test('OAuth token manager rejects expired grants without a refresh token', async (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  const created = grants.save({ providerId: 'discord', ownerAccountId: owner, scopes: ['identify'], tokens: { accessToken: 'old-access', tokenType: 'Bearer', expiresAt: 1_700_000_000_000 } })
  const manager = new OAuthTokenManager({ grants, providers: {}, request: async (_providerConfig, _request) => { throw new Error('must not call') }, now: () => 1_800_000_000_000 })
  await assert.rejects(manager.accessToken(created.id, owner), { code: 'oauth_token_expired' })
})
test('OAuth grant store bounds per-provider and per-installation grant counts', (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  for (let index = 0; index < 20; index++) {
    grants.save({ providerId: 'google', ownerAccountId: owner, accountLabel: `Google ${index + 1}`, tokens })
  }
  assert.equal(grants.list('google', owner).length, 20)
  assert.throws(() => grants.save({ providerId: 'google', ownerAccountId: owner, tokens }), { code: 'oauth_grant_capacity' })
  grants.save({ providerId: 'github', ownerAccountId: 'another-owner', tokens })
  assert.equal(grants.list('github', 'another-owner').length, 1)
})


test('OAuth grant revocation invalidates an in-flight refresh before token rotation can persist', async (t) => {
  const dir = temp(t), vault = new OnlineStore(dir), grants = new OAuthGrantStore({ dir, vault })
  const created = grants.save({ providerId: 'slack', ownerAccountId: owner, scopes: ['chat:write'], tokens: { ...tokens, expiresAt: 1_700_000_000_000 } })
  let resolveResponse
  const response = new Promise((resolve) => { resolveResponse = resolve })
  const provider = {
    providerId: 'slack', clientId: 'slack-client', clientSecret: null, clientAuthMethod: 'none',
    authorizationEndpoint: 'https://id.example.test/authorize',
    tokenEndpoint: 'https://id.example.test/token',
    redirectUri: 'https://ragam.example.test/callback',
    allowedOrigins: ['https://id.example.test'], oidc: false, scopes: ['chat:write'],
  }
  const manager = new OAuthTokenManager({
    grants, providers: { slack: provider }, now: () => 1_800_000_000_000,
    request: async () => response,
  })
  const pending = manager.accessToken(created.id, owner, ['chat:write'])
  manager.invalidate(created.id)
  resolveResponse({ access_token: 'late-access', refresh_token: 'late-refresh', token_type: 'Bearer', expires_in: 3600, scope: 'chat:write' })
  await assert.rejects(pending, { code: 'oauth_grant_revoked' })
  assert.deepEqual(grants.tokens(created.id, owner), { ...tokens, expiresAt: 1_700_000_000_000, refreshExpiresAt: null })
})

