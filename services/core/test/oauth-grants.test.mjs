import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OnlineStore } from '../src/online/store.mjs'
import { OAuthGrantStore } from '../src/online/oauth-grants.mjs'

const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-oauth-grants-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const owner = 'owner-account-fixture'
const tokens = { accessToken: 'access-token-fixture', tokenType: 'Bearer', refreshToken: 'refresh-token-fixture', expiresAt: 1_800_000_000_000 }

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
  assert.deepEqual(grants.tokens(created.id, owner), tokens)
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
  const rotated = { accessToken: 'rotated-access-token', tokenType: 'Bearer', refreshToken: 'rotated-refresh-token', expiresAt: 1_800_000_003_600 }
  const updated = grants.replaceTokens(created.id, owner, rotated)
  assert.equal(updated.expiresAt, rotated.expiresAt)
  assert.deepEqual(updated.scopes, ['chat:write'])
  assert.deepEqual(grants.tokens(created.id, owner), rotated)
  const replaced = grants.replaceTokens(created.id, owner, { accessToken: 'final-access', tokenType: 'Bearer', expiresAt: null }, ['chat:read'])
  assert.equal(replaced.hasRefreshToken, false)
  assert.deepEqual(replaced.scopes, ['chat:read'])
  assert.deepEqual(grants.tokens(created.id, owner), { accessToken: 'final-access', tokenType: 'Bearer', refreshToken: null, expiresAt: null })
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
