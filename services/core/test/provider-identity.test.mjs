import test from 'node:test'
import assert from 'node:assert/strict'
import { normaliseProviderGrant, providerGrantFingerprint, grantAllows } from '../src/online/provider-identity.mjs'

const grant = (overrides = {}) => ({
  accountId: 'provider-account-1',
  identityIssuer: 'https://identity.example.test',
  subject: 'subject-42',
  audience: 'https://api.example.test',
  scopes: ['models.read', 'chat.write'],
  ...overrides,
})

test('provider grant identity is stable independent of input scope order', () => {
  const a = grant()
  const b = grant({ scopes: ['chat.write', 'models.read', 'models.read'] })
  assert.equal(providerGrantFingerprint('example-provider', a), providerGrantFingerprint('example-provider', b))
})

test('provider grant identity separates accounts, subjects, issuers and audiences', () => {
  const base = providerGrantFingerprint('example-provider', grant())
  for (const changed of [
    grant({ accountId: 'provider-account-2' }),
    grant({ subject: 'subject-99' }),
    grant({ identityIssuer: 'https://other-identity.example.test' }),
    grant({ audience: 'https://other-api.example.test' }),
  ]) {
    assert.notEqual(providerGrantFingerprint('example-provider', changed), base)
  }
})

test('scope-aware sharing allows subsets only for the same provider identity and audience', () => {
  assert.equal(grantAllows(grant(), grant({ scopes: ['models.read'] })), true)
  assert.equal(grantAllows(grant(), grant({ scopes: ['admin.write'] })), false)
  assert.equal(grantAllows(grant(), grant({ accountId: 'provider-account-2', scopes: ['models.read'] })), false)
  assert.equal(grantAllows(grant(), grant({ audience: 'https://other-api.example.test', scopes: ['models.read'] })), false)
})

test('provider grants reject malformed ids, identities, audiences and scopes', () => {
  assert.throws(() => normaliseProviderGrant(grant({ accountId: '../other' })), /stable provider account id/)
  assert.throws(() => normaliseProviderGrant(grant({ subject: '' })), /issuer, subject and audience/)
  assert.throws(() => normaliseProviderGrant(grant({ scopes: ['admin *'] })), /invalid value/)
  assert.throws(() => providerGrantFingerprint('../provider', grant()), /Invalid provider id/)
})
