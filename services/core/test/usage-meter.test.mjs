// Usage metering + billing-readiness foundation (Directive §14, §9).
//
// The meter records every metered inference/generation event in the shared
// append-only audit ledger under a `usage` category and aggregates it into
// account-scoped summaries. It never charges anyone: cost estimates are
// recorded for readiness only. These tests assert validation, ledger storage,
// aggregation, the optional cost estimator, and — through the real HTTP
// surface — that one account's usage is never visible to another.

import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { AuditLedger, AUDIT_OUTCOMES } from '../src/audit/ledger.mjs'
import { UsageMeter, USAGE_CATEGORY, USAGE_MODALITIES } from '../src/online/usage-meter.mjs'
import { OnlineApp } from '../src/online/app.mjs'

const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)))
const close = (server) => new Promise((done) => { server.closeAllConnections(); server.close(done) })
const cookieOf = (response) => response.headers.get('set-cookie').split(';')[0]

function newMeter(ledger, costEstimator = null) {
  return new UsageMeter({ ledger, costEstimator })
}

test('UsageMeter rejects events without an account or a valid modality', () => {
  const meter = newMeter(new AuditLedger(':memory:'))
  assert.throws(() => meter.record({ modality: 'text' }), /accountId/)
  assert.throws(() => meter.record({ accountId: 'a1', modality: 'nonsense' }), /modality/)
  assert.throws(() => meter.record({ accountId: 'a1', modality: 'text', kind: 'nonsense' }), /kind/)
})

test('UsageMeter records events in the audit ledger under the usage category', () => {
  const ledger = new AuditLedger(':memory:')
  const meter = newMeter(ledger)
  const event = meter.record({ accountId: 'a1', provider: 'openai', model: 'gpt-x', modality: 'text', kind: 'inference', units: 42, costEstimateUsd: 0.0123 })
  assert.equal(event.category, USAGE_CATEGORY)
  assert.equal(event.usage.provider, 'openai')
  assert.equal(event.usage.units, 42)
  assert.equal(ledger.count(USAGE_CATEGORY), 1)
  const stored = ledger.query({ category: USAGE_CATEGORY })[0]
  assert.equal(stored.subject, 'a1')
  assert.equal(stored.detail.model, 'gpt-x')
})

test('UsageMeter list filters by account and returns newest first', () => {
  const ledger = new AuditLedger(':memory:')
  const meter = newMeter(ledger)
  meter.record({ accountId: 'a1', provider: 'p1', modality: 'text', units: 1 })
  meter.record({ accountId: 'a2', provider: 'p2', modality: 'image', units: 2 })
  meter.record({ accountId: 'a1', provider: 'p1', modality: 'text', units: 3 })
  const a1 = meter.list({ accountId: 'a1' })
  assert.equal(a1.length, 2)
  assert.equal(a1[0].usage.units, 3, 'newest first')
  assert.equal(meter.list({ accountId: 'a2' }).length, 1)
  assert.equal(meter.list({ accountId: 'missing' }).length, 0)
})

test('UsageMeter summary aggregates units by provider, model and modality', () => {
  const ledger = new AuditLedger(':memory:')
  const meter = newMeter(ledger)
  meter.record({ accountId: 'a1', provider: 'openai', model: 'gpt-x', modality: 'text', units: 10, costEstimateUsd: 0.01 })
  meter.record({ accountId: 'a1', provider: 'openai', model: 'gpt-x', modality: 'text', units: 5, costEstimateUsd: 0.02 })
  meter.record({ accountId: 'a1', provider: 'anthropic', model: 'claude-y', modality: 'text', units: 7 })
  meter.record({ accountId: 'a2', provider: 'openai', model: 'gpt-x', modality: 'text', units: 999 })
  const summary = meter.summary({ accountId: 'a1' })
  assert.equal(summary.events, 3)
  assert.equal(summary.totalUnits, 22)
  assert.equal(summary.byProvider.openai, 15)
  assert.equal(summary.byProvider.anthropic, 7)
  assert.equal(summary.byModel.gpt_x ?? summary.byModel['gpt-x'], 15)
  assert.equal(summary.byModality.text, 22)
  assert.equal(summary.totalCostEstimateUsd, 0.03)
  assert.equal(summary.estimatedEvents, 2)
  assert.match(summary.note, /no billing or charge is executed/)
})

test('UsageMeter uses the optional cost estimator when no explicit estimate is given', () => {
  const ledger = new AuditLedger(':memory:')
  const meter = newMeter(ledger, ({ modality, provider }) => (provider === 'openai' ? 0.5 : null))
  meter.record({ accountId: 'a1', provider: 'openai', modality: 'text', units: 1 })
  meter.record({ accountId: 'a1', provider: 'other', modality: 'text', units: 1 })
  const summary = meter.summary({ accountId: 'a1' })
  assert.equal(summary.totalCostEstimateUsd, 0.5)
  assert.equal(summary.estimatedEvents, 1)
})

test('UsageMeter never stores credentials — only provider, model, modality and units', () => {
  const ledger = new AuditLedger(':memory:')
  const meter = newMeter(ledger)
  meter.record({ accountId: 'a1', provider: 'openai', model: 'gpt-x', modality: 'text', units: 1, detail: { ok: true } })
  const stored = ledger.query({ category: USAGE_CATEGORY })[0]
  const serialized = JSON.stringify(stored)
  assert.doesNotMatch(serialized, /apiKey|api_key|secret|password|token/i)
  assert.equal(stored.detail.provider, 'openai')
})

test('UsageMeter is wired into OnlineApp and the usage endpoints are account-scoped', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-usage-test-'))
  const gateway = createServer((req, res) => { res.end(JSON.stringify({ data: [] })) })
  const gatewayUrl = await listen(gateway)
  const app = new OnlineApp({ dataDir: dir, trustedOrigins: [gatewayUrl], timeoutMs: 2000, ownerEmail: 'owner@example.test', registrationEnabled: true })
  const server = app.server()
  const url = await listen(server)
  t.after(async () => { await close(server); await close(gateway); app.ledger.close() })

  assert.ok(app.usage, 'the meter is instantiated on the app')
  assert.equal(app.usage.ledger, app.ledger, 'the meter reuses the app audit ledger')

  const request = async (method, path, body, { cookie = '' } = {}) => {
    const response = await fetch(url + path, {
      method,
      headers: { cookie, ...(body ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data, headers: response.headers }
  }

  const owner = { email: 'owner@example.test', password: 'a-long-owner-password' }
  const member = { email: 'member@example.test', password: 'a-long-member-password' }
  const ownerReg = await request('POST', '/api/auth/register', owner)
  const ownerCookie = cookieOf(ownerReg)
  const memberReg = await request('POST', '/api/auth/register', member)
  const memberCookie = cookieOf(memberReg)
  assert.equal(ownerReg.status, 201)
  assert.equal(memberReg.status, 201)

  // Record metered events directly on each account's meter (the same object the
  // inference paths use) and confirm isolation through the HTTP surface.
  app.usage.record({ accountId: ownerReg.data.account.id, provider: 'openai', model: 'gpt-x', modality: 'text', units: 10, costEstimateUsd: 0.01 })
  app.usage.record({ accountId: memberReg.data.account.id, provider: 'anthropic', model: 'claude-y', modality: 'text', units: 5 })

  const ownerUsage = await request('GET', '/api/usage', null, { cookie: ownerCookie })
  assert.equal(ownerUsage.status, 200)
  assert.equal(ownerUsage.data.totalUnits, 10, 'owner sees only their own usage')
  assert.equal(ownerUsage.data.byProvider.openai, 10)
  assert.doesNotMatch(JSON.stringify(ownerUsage.data), /anthropic/, 'owner cannot see another account usage')

  const memberUsage = await request('GET', '/api/usage', null, { cookie: memberCookie })
  assert.equal(memberUsage.data.totalUnits, 5)
  assert.equal(memberUsage.data.byProvider.anthropic, 5)

  const ownerEvents = await request('GET', '/api/usage/events', null, { cookie: ownerCookie })
  assert.equal(ownerEvents.status, 200)
  assert.equal(ownerEvents.data.events.length, 1)
  assert.equal(ownerEvents.data.events[0].usage.provider, 'openai')

  // The usage events are also present in the shared audit ledger.
  assert.equal(app.ledger.count(USAGE_CATEGORY), 2)
})

test('UsageMeter modalities match the declared set', () => {
  assert.deepEqual([...USAGE_MODALITIES], ['text', 'image', 'video', 'audio'])
  assert.equal(AUDIT_OUTCOMES.SUCCESS, 'success')
})
