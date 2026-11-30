// Plugin marketplace tests (Directive §11, Phase 2).
//
// The marketplace is a declared catalog of plugin offerings that can be
// browsed and installed. It never downloads or executes remote code: hosted
// offers are installed by registering their manifest, remote offers must be
// connected through the reviewed protocol. These tests assert catalog
// validation (fail-closed), browsing/filtering, install state, hosted install
// through a real registry, refusal to install remote offers, and audit
// recording.

import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { PluginRegistry, PLUGIN_STATES } from '../src/plugins/registry.mjs'
import { AuditLedger } from '../src/audit/ledger.mjs'
import { createMarketplace, MarketplaceError } from '../src/plugins/marketplace.mjs'
import { DEFAULT_MARKETPLACE_OFFERS } from '../src/plugins/catalog.mjs'
import { PROTOCOLS } from '../src/plugins/manifest.mjs'
import { OnlineApp } from '../src/online/app.mjs'

function makeMarketplace(offers = DEFAULT_MARKETPLACE_OFFERS, options = {}) {
  const ledger = new AuditLedger(':memory:')
  const registry = new PluginRegistry({ ledger, ...(options.registryOptions ?? {}) })
  const marketplace = createMarketplace({ offers, registry, ledger })
  return { ledger, registry, marketplace }
}

test('the default catalog offers are well-formed', () => {
  const { marketplace } = makeMarketplace()
  assert.deepEqual(marketplace.ids(), ['partner.ops-console', 'ragam.knowledge-reader', 'ragam.repository-inspector', 'ragam.text-tools'])
  const summary = marketplace.summary()
  assert.equal(summary.total, 4)
  assert.equal(summary.hosted, 3)
  assert.equal(summary.remote, 1)
  assert.equal(summary.installed, 0)
})

test('the marketplace rejects a malformed offer at construction (fail-closed)', () => {
  const bad = [{ manifest: { id: 'Bad Id', name: 'x', version: '1.0.0', protocol: PROTOCOLS.LOCAL_TOOL, scopes: [], capabilities: [] } }]
  assert.throws(() => makeMarketplace(bad), MarketplaceError)
  assert.throws(() => makeMarketplace([{ nope: true }]), MarketplaceError)
  assert.throws(() => createMarketplace({ offers: 'not an array', registry: new PluginRegistry() }), MarketplaceError)
})

test('list() browses, filters by query and protocol, and decorates install state', () => {
  const { marketplace } = makeMarketplace()
  const all = marketplace.list()
  assert.equal(all.length, 4)
  assert.ok(all.every((o) => o.installed === false && o.updateAvailable === false))

  const hosted = marketplace.list({ protocol: PROTOCOLS.LOCAL_TOOL })
  assert.equal(hosted.length, 3)
  assert.ok(hosted.every((o) => o.hosted === true && o.installable === true))

  const remote = marketplace.list({ protocol: PROTOCOLS.HTTP_API })
  assert.equal(remote.length, 1)
  assert.equal(remote[0].connectable, true)
  assert.equal(remote[0].installable, false)

  const byQuery = marketplace.list({ query: 'knowledge' })
  assert.equal(byQuery.length, 1)
  assert.equal(byQuery[0].id, 'ragam.knowledge-reader')
})

test('get() returns a single offer and throws for unknown ids', () => {
  const { marketplace } = makeMarketplace()
  const offer = marketplace.get('ragam.repository-inspector')
  assert.equal(offer.name, 'Repository Inspector')
  assert.equal(offer.capabilities[0].name, 'summarize')
  assert.throws(() => marketplace.get('nope'), /no marketplace offer/)
})

test('install() installs a hosted offer through the registry and updates state', () => {
  const { registry, marketplace } = makeMarketplace()
  const result = marketplace.install('ragam.repository-inspector')
  assert.equal(result.state, PLUGIN_STATES.INSTALLED)
  assert.equal(result.fromMarketplace, true)
  assert.equal(registry.has('ragam.repository-inspector'), true)

  const after = marketplace.get('ragam.repository-inspector')
  assert.equal(after.installed, true)
  assert.equal(after.installedVersion, '1.0.0')
  assert.equal(after.updateAvailable, false)

  const summary = marketplace.summary()
  assert.equal(summary.installed, 1)
  assert.equal(summary.available, 3)
})

test('install() refuses a remote offer — it must be connected, not installed as code', () => {
  const { marketplace } = makeMarketplace()
  assert.throws(() => marketplace.install('partner.ops-console'), /connect it through the reviewed protocol/)
  assert.throws(() => marketplace.install('unknown.id'), /no marketplace offer/)
})

test('install() records marketplace_install in the audit ledger', () => {
  const { ledger, marketplace } = makeMarketplace()
  marketplace.install('ragam.knowledge-reader')
  const events = ledger.query({ category: 'plugin' }).filter((e) => e.action === 'marketplace_install')
  assert.equal(events.length, 1)
  assert.equal(events[0].subject, 'ragam.knowledge-reader')
  assert.equal(events[0].outcome, 'success')
})

test('a newer catalog version reports updateAvailable against an installed one', () => {
  const older = { manifest: { id: 'a.b', name: 'B', version: '1.0.0', protocol: PROTOCOLS.LOCAL_TOOL, scopes: [], capabilities: [{ name: 'c1', description: 'd', inputSchema: {} }] }, hosted: true }
  const newer = { manifest: { id: 'a.b', name: 'B', version: '2.0.0', protocol: PROTOCOLS.LOCAL_TOOL, scopes: [], capabilities: [{ name: 'c1', description: 'd', inputSchema: {} }] }, hosted: true }
  // One registry, shared across catalog versions.
  const ledger = new AuditLedger(':memory:')
  const registry = new PluginRegistry({ ledger })
  const first = createMarketplace({ offers: [older], registry, ledger })
  first.install('a.b')
  // The catalog updates to a newer version on the same registry.
  const updated = createMarketplace({ offers: [newer], registry, ledger })
  const state = updated.get('a.b')
  assert.equal(state.installed, true)
  assert.equal(state.installedVersion, '1.0.0')
  assert.equal(state.updateAvailable, true)
})

test('the marketplace is served over HTTP and install is owner-only', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-marketplace-test-'))
  const gateway = createServer((req, res) => { res.end(JSON.stringify({ data: [] })) })
  const gatewayUrl = await new Promise((done) => gateway.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${gateway.address().port}`)))
  const app = new OnlineApp({ dataDir: dir, trustedOrigins: [gatewayUrl], timeoutMs: 2000, ownerEmail: 'owner@example.test', registrationEnabled: true })
  const server = app.server()
  const url = await new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)))
  t.after(async () => { server.closeAllConnections(); server.close(() => {}); gateway.closeAllConnections(); gateway.close(() => {}); app.ledger.close() })

  assert.ok(app.pluginMarketplace, 'the marketplace is instantiated on the app')

  const request = async (method, path, body, { cookie = '' } = {}) => {
    const response = await fetch(url + path, {
      method,
      headers: { cookie, ...(body ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data, headers: response.headers }
  }
  const cookieOf = (response) => response.headers.get('set-cookie').split(';')[0]

  // Browse the marketplace (any signed-in account).
  const ownerReg = await request('POST', '/api/auth/register', { email: 'owner@example.test', password: 'a-long-owner-password' })
  const ownerCookie = cookieOf(ownerReg)
  assert.equal(ownerReg.status, 201)

  const listed = await request('GET', '/api/plugins/marketplace', null, { cookie: ownerCookie })
  assert.equal(listed.status, 200)
  assert.equal(listed.data.offers.length, 4)
  assert.equal(listed.data.summary.total, 4)

  const offer = await request('GET', '/api/plugins/marketplace/ragam.text-tools', null, { cookie: ownerCookie })
  assert.equal(offer.status, 200)
  assert.equal(offer.data.offer.id, 'ragam.text-tools')

  // Install a hosted offer with no elevated scopes as owner.
  const installed = await request('POST', '/api/plugins/marketplace/ragam.text-tools/install', {}, { cookie: ownerCookie })
  assert.equal(installed.status, 201)
  assert.equal(installed.data.state, PLUGIN_STATES.INSTALLED)
  assert.equal(installed.data.fromMarketplace, true)

  // A hosted offer that requests a scope this installation does not grant is
  // refused fail-closed (the default registry grants only service.external).
  const scopeRefused = await request('POST', '/api/plugins/marketplace/ragam.repository-inspector/install', {}, { cookie: ownerCookie })
  assert.equal(scopeRefused.status, 400)

  // Install is owner-only: a member is refused.
  const memberReg = await request('POST', '/api/auth/register', { email: 'member@example.test', password: 'a-long-member-password' })
  const memberCookie = cookieOf(memberReg)
  const refused = await request('POST', '/api/plugins/marketplace/ragam.knowledge-reader/install', {}, { cookie: memberCookie })
  assert.equal(refused.status, 403)

  // Installing a remote offer is refused even for the owner.
  const remoteRefused = await request('POST', '/api/plugins/marketplace/partner.ops-console/install', {}, { cookie: ownerCookie })
  assert.equal(remoteRefused.status, 400)
})
