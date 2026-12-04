import test from 'node:test'
import assert from 'node:assert/strict'
import { createAetherisApi, AetherisApiError, AETHERIS_API_VERSION } from '../src/online/aetheris-api.mjs'
import { PROVIDERS } from '../src/providers/catalog.mjs'
import { AuditLedger } from '../src/audit/ledger.mjs'

test('Aetheris API exposes a versioned provider catalogue without credentials', () => {
  const api = createAetherisApi()
  const result = api.dispatch({ method: 'GET', path: 'providers', session: { accountId: 'acct-test' } })
  assert.equal(result.api, 'aetheris')
  assert.equal(result.version, AETHERIS_API_VERSION)
  assert.equal(result.providers.length, PROVIDERS.length)
  assert.ok(result.providers.every((item) => !Object.hasOwn(item, 'apiKey') && !Object.hasOwn(item, 'secret')))
})

test('provider detail reports adapter and live qualification independently', () => {
  const api = createAetherisApi()
  const openai = api.dispatch({ method: 'GET', path: 'providers/openai', session: { accountId: 'acct-test' } })
  assert.equal(openai.id, 'openai')
  assert.equal(openai.adapterImplemented, true)
  assert.equal(openai.qualification, 'pending')
})

test('pending provider wire is refused rather than silently substituted', () => {
  const api = createAetherisApi()
  assert.throws(() => api.inspectWire('diffusers'), (error) =>
    error instanceof AetherisApiError && error.code === 'wire_not_implemented' && error.status === 409)
})

test('authentication, methods and unknown endpoints fail closed', () => {
  const api = createAetherisApi()
  assert.throws(() => api.dispatch({ path: 'providers' }), (error) => error.status === 401)
  assert.throws(() => api.dispatch({ method: 'POST', path: 'providers', session: {} }), (error) => error.status === 405)
  assert.throws(() => api.dispatch({ path: 'unknown', session: {} }), (error) => error.status === 404)
})

test('provider filters operate over the existing catalogue', () => {
  const api = createAetherisApi()
  assert.ok(api.listProviders({ category: 'media' }).every((item) => item.category === 'media'))
  assert.ok(api.listProviders({ search: 'anthropic' }).some((item) => item.id === 'anthropic'))
})

test('Aetheris API reads are audited', () => {
  const ledger = new AuditLedger(':memory:')
  const api = createAetherisApi({ ledger })
  api.dispatch({ path: 'providers', session: { accountId: 'acct-test' } })
  assert.ok(ledger.query({ category: 'aetheris_api' }).some((event) => event.action === 'providers_list'))
  ledger.close()
})
