import test from 'node:test'
import assert from 'node:assert/strict'
import { createPublicKey, createSign, generateKeyPairSync, verify as cryptoVerify } from 'node:crypto'
import { GitHubAppAdapter, githubAppJwt } from '../src/online/github-app-auth.mjs'
import { parseGitHubAppConfig } from '../src/server.mjs'

const decode = (value) => JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))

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
  assert.deepEqual(body, { repository_ids: [1, 2], permissions: { contents: 'read' } })
  const jwt = calls[0].options.headers.authorization.slice('Bearer '.length)
  assert.equal(decode(jwt.split('.')[1]).iss, '123456')
  const probe = await app.probe(987, 'owner-a')
  assert.deepEqual(probe, { installationId: 987, authenticated: true, repositoryCount: 2, expiresAt: now + 3600_000, checkedAt: new Date(now).toISOString() })
  assert.equal(JSON.stringify(probe).includes('github-installation-token'), false)
  await app.getInstallationToken(987, { ownerAccountId: 'owner-b', repositoryIds: [1, 2], permissions: { contents: 'read' } })
  assert.equal(calls.filter((item) => item.path.endsWith('/access_tokens')).length, 3) // restricted owner-a, unfiltered probe, restricted owner-b
  await assert.rejects(app.getInstallationToken(999, { ownerAccountId: 'owner-a' }), { code: 'github_app_installation_not_allowed' })
  await assert.rejects(app.getInstallationToken(987, { ownerAccountId: 'owner-a', repositories: ['../../private'] }), { code: 'github_app_invalid_repository_filter' })
})


test('GitHub App revokes every cached token for the selected installation and owner only', async () => {
  const now = 1_800_000_000_000
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const calls = []
  const gateway = {
    async request(_config, path, options) {
      calls.push({ path, options })
      if (path.endsWith('/access_tokens')) return { token: `github-installation-token-${calls.length}`, expires_at: new Date(now + 3600_000).toISOString(), permissions: { contents: 'read' } }
      if (path === '/installation/token') return null
      throw new Error('unexpected GitHub App endpoint')
    },
  }
  const app = new GitHubAppAdapter({
    gateway,
    appId: '123456',
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    installationIds: [987],
    now: () => now,
  })
  await app.getInstallationToken(987, { ownerAccountId: 'owner-a', repositories: ['repo-a'] })
  await app.getInstallationToken(987, { ownerAccountId: 'owner-a', repositories: ['repo-b'] })
  await app.getInstallationToken(987, { ownerAccountId: 'owner-b', repositories: ['repo-a'] })
  await assert.rejects(app.revokeInstallationTokens(987, 'owner-a'), { code: 'confirmation_required' })
  const result = await app.revokeInstallationTokens(987, 'owner-a', { confirm: true })
  assert.equal(result.revoked, 2)
  const revokeCalls = calls.filter((item) => item.path === '/installation/token')
  assert.equal(revokeCalls.length, 2)
  assert.ok(revokeCalls.every((item) => item.options.method === 'DELETE'))
  assert.ok(revokeCalls.every((item) => item.options.headers.authorization.startsWith('Bearer github-installation-token-')))
  await app.getInstallationToken(987, { ownerAccountId: 'owner-b', repositories: ['repo-a'] })
  assert.equal(calls.filter((item) => item.path.endsWith('/access_tokens')).length, 3, 'the other owner cache remains isolated')
})

test('GitHub App retains an unrevoked cached grant if the vendor revocation call fails', async () => {
  const now = 1_800_000_000_000
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  let failRevoke = true, tokenCalls = 0
  const app = new GitHubAppAdapter({
    gateway: {
      async request(_config, path) {
        if (path.endsWith('/access_tokens')) {
          tokenCalls++
          return { token: 'github-installation-token', expires_at: new Date(now + 3600_000).toISOString() }
        }
        if (path === '/installation/token' && failRevoke) throw Object.assign(new Error('vendor unavailable'), { code: 'provider_unreachable' })
        if (path === '/installation/token') return null
        throw new Error('unexpected GitHub App endpoint')
      },
    },
    appId: '123456',
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    installationIds: [987],
    now: () => now,
  })
  await app.getInstallationToken(987, { ownerAccountId: 'owner-a' })
  await assert.rejects(app.revokeInstallationTokens(987, 'owner-a', { confirm: true }), { code: 'provider_unreachable' })
  failRevoke = false
  const token = await app.getInstallationToken(987, { ownerAccountId: 'owner-a' })
  assert.equal(token.cacheHit, true)
  assert.equal(tokenCalls, 1)
})
test('GitHub App configuration parser accepts a protected PEM and requires installation allowlisting', () => {
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n')
  const parsed = parseGitHubAppConfig(JSON.stringify({ appId: 123456, privateKey: pem, installationIds: [987, 654, 987] }))
  assert.deepEqual(parsed, { appId: '123456', privateKey: pem.replace(/\\n/g, '\n'), installationIds: [987, 654] })
  assert.equal(parseGitHubAppConfig(''), null)
  assert.throws(() => parseGitHubAppConfig('not-json'), /valid JSON object/)
  assert.throws(() => parseGitHubAppConfig(JSON.stringify({ appId: 123, privateKey: pem })), /installationIds/)
  assert.throws(() => parseGitHubAppConfig(JSON.stringify({ appId: 123, privateKey: pem, installationIds: [0] })), /positive installationIds/)
})


test('GitHub App environment configuration is strict and converts escaped PEM newlines', () => {
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n')
  const parsed = parseGitHubAppConfig(JSON.stringify({ appId: 123456, privateKey: pem, installationIds: [987, 654, 987] }))
  assert.equal(parsed.appId, '123456')
  assert.equal(parsed.privateKey, pem.replace(/\\n/g, '\n'))
  assert.deepEqual(parsed.installationIds, [987, 654])
  assert.equal(parseGitHubAppConfig(''), null)
  assert.throws(() => parseGitHubAppConfig('not-json'), /valid JSON object/)
  assert.throws(() => parseGitHubAppConfig('[]'), /JSON object/)
  assert.throws(() => parseGitHubAppConfig(JSON.stringify({ appId: '123', privateKey: pem })), /installationIds/)
  assert.throws(() => parseGitHubAppConfig(JSON.stringify({ appId: '123', privateKey: pem, installationIds: [0] })), /positive installationIds/)
})


test('GitHub App adapter refuses token acquisition after shutdown', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const app = new GitHubAppAdapter({
    gateway: { async request() { throw new Error('network must not be called') } },
    appId: '123456',
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    installationIds: [987],
  })
  app.close()
  await assert.rejects(app.getInstallationToken(987, { ownerAccountId: 'owner-a' }), { code: 'github_app_closed' })
})

