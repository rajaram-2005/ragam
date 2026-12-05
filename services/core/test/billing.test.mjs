import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { BillingStore, billingPeriod } from '../src/online/billing.mjs'
import { OnlineApp } from '../src/online/app.mjs'

const rate = { provider: 'openai', model: 'fixture-model', inputPaisePerMillion: 100, outputPaisePerMillion: 200 }
const settings = (extra = {}) => ({ expectedRevision: 0, rates: [rate], customers: [{ accountId: 'a', creditLimitPaise: 50000 }], ...extra })
const event = (extra = {}) => ({ eventId: 'event-1', accountId: 'a', provider: rate.provider, model: rate.model, usage: { prompt_tokens: 2, completion_tokens: 3, costUsd: 0.002 }, ...extra })
function store(t, file) { const b = new BillingStore(file); t.after(() => b.close()); return b }
const period = () => new Date().toISOString().slice(0, 7)

test('billing is INR postpaid setup-only and cannot enable payments through configuration', (t) => {
  const b = store(t)
  assert.deepEqual(b.config().rates, [])
  b.configure(settings({ paymentsEnabled: true, processor: 'invented' }))
  for (const view of [b.config(), b.statement('a'), b.providerCosts()]) {
    assert.equal(view.paymentsEnabled, false); assert.equal(view.collectionsEnabled, false)
    assert.equal(view.creditLimitsEnforced, false); assert.equal(view.processor, null)
    assert.equal(view.currency, 'INR'); assert.equal(view.mode, 'postpaid')
  }
  assert.equal(b.statement('a').documentStatus, 'draft_non_payable')
})

test('billing validates finite integer prices, duplicates, bounds and optimistic revisions', (t) => {
  const b = store(t)
  for (const n of [-1, 0.5, NaN, Infinity, '10', 100000001]) {
    assert.throws(() => b.configure(settings({ rates: [{ ...rate, inputPaisePerMillion: n }] })), { code: 'invalid_billing_configuration' })
    assert.throws(() => b.configure(settings({ customers: [{ accountId: 'a', creditLimitPaise: n }] })), { code: 'invalid_billing_configuration' })
  }
  for (const body of [settings({ rates: [rate, rate] }), settings({ customers: [{ accountId: 'a', creditLimitPaise: 0 }, { accountId: 'a', creditLimitPaise: 1 }] }), settings({ rates: Array(201).fill(rate) }), {}]) assert.throws(() => b.configure(body))
  assert.equal(b.configure(settings()).revision, 1)
  assert.throws(() => b.configure(settings()), { code: 'billing_revision_conflict' })
})

test('draft rating snapshots exact rates and aggregates fractional paise before rounding', (t) => {
  const b = store(t); b.configure(settings())
  const snapshot = b.rateFor('openai', rate.model)
  b.configure(settings({ expectedRevision: 1, rates: [{ ...rate, inputPaisePerMillion: 90000 }] }))
  b.recordUsage(event({ rate: snapshot }))
  b.recordUsage(event({ eventId: 'event-2', rate: snapshot }))
  const s = b.statement('a')
  assert.equal(s.totalMicroPaise, '1600'); assert.equal(s.totalPaise, '1')
  assert.equal(s.items[0].rate.revision, 1)
  assert.equal(s.creditLimitPaise, 50000)
  assert.equal(b.rateFor('another-provider', rate.model), null)
})

test('billing event retries are idempotent and conflicting IDs never overwrite evidence', (t) => {
  const b = store(t); b.configure(settings())
  const e = event({ rate: b.rateFor('openai', rate.model) })
  assert.equal(b.recordUsage(e).recorded, true)
  assert.equal(b.recordUsage(e).recorded, false)
  assert.throws(() => b.recordUsage({ ...e, accountId: 'b' }), { code: 'billing_event_conflict' })
  assert.throws(() => b.recordUsage({ ...e, usage: null }), { code: 'billing_event_conflict' })
  assert.equal(b.statement('a').events, 1)
})

test('missing rates and usage stay unrated; verification is never a customer draft charge', (t) => {
  const b = store(t); b.configure(settings()); const r = b.rateFor('openai', rate.model)
  for (const [i, usage] of [null, { prompt_tokens: 1 }, { prompt_tokens: -1, completion_tokens: 2 }, { prompt_tokens: '1', completion_tokens: 2 }].entries()) b.recordUsage(event({ eventId: `unknown-${i}`, rate: r, usage }))
  b.recordUsage(event({ eventId: 'no-rate' }))
  b.recordUsage(event({ eventId: 'verification', rate: r, kind: 'verification' }))
  const s = b.statement('a')
  assert.equal(s.events, 5); assert.equal(s.unratedEvents, 5); assert.equal(s.totalPaise, '0')
  assert.equal(s.items[0].rating, 'operator_verification')
})

test('billing stores restart durably, privately and without prompt or credential fields', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-billing-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'billing.sqlite'); const b = new BillingStore(file)
  b.configure(settings()); b.recordUsage(event({ prompt: 'do-not-store-prompt', apiKey: 'synthetic-do-not-store-secret', rate: b.rateFor('openai', rate.model) })); b.close(); b.close()
  const reopened = store(t, file)
  assert.equal(reopened.statement('a').events, 1)
  assert.equal(reopened.config().revision, 1)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.doesNotMatch(readFileSync(file).toString(), /do-not-store/)
})

test('statements paginate without truncating totals at 500 events and isolate accounts and periods', (t) => {
  const b = store(t); b.configure(settings()); const r = b.rateFor('openai', rate.model)
  for (let i = 0; i < 510; i++) b.recordUsage(event({ eventId: `many-${i}`, rate: r }))
  b.recordUsage(event({ eventId: 'private-b', accountId: 'b' }))
  const s = b.statement('a')
  assert.equal(s.events, 510); assert.equal(s.items.length, 100)
  assert.equal(s.totalMicroPaise, '408000')
  const seen = new Set(s.items.map((e) => e.seq)); let cursor = s.nextCursor
  while (cursor) { const page = b.statement('a', period(), cursor); for (const e of page.items) { assert.equal(seen.has(e.seq), false); seen.add(e.seq) }; cursor = page.nextCursor }
  assert.equal(seen.size, 510); assert.equal(b.statement('b').events, 1)
  assert.equal(b.statement('a', '2000-01').events, 0)
  for (const value of ['2026-13', 'bad', '2026-1', '2100-01']) assert.throws(() => billingPeriod(value), { code: 'invalid_billing_period' })
  for (const value of [0, -1, Infinity, 1.5]) assert.throws(() => b.statement('a', period(), value), { code: 'invalid_billing_cursor' })
})

test('provider USD cost estimates are separate from INR selling prices and unknown is not free', (t) => {
  const b = store(t); b.configure(settings())
  b.recordUsage(event({ rate: b.rateFor('openai', rate.model) }))
  b.recordUsage(event({ eventId: 'unknown', usage: { cost: 999 } })) // No guessed currency.
  b.recordUsage(event({ eventId: 'bad-cost', usage: { costUsd: -1 } }))
  b.recordUsage(event({ eventId: 'openrouter-cost', provider: 'openrouter', providerKind: 'openrouter', usage: { cost: 0.003 } }))
  const c = b.providerCosts()
  assert.equal(c.reportedCosts[0].amountMicros, '5000'); assert.equal(c.reportedCosts[0].currency, 'USD')
  assert.equal(c.unknownCostEvents, 2)
  assert.equal(b.statement('a').totalMicroPaise, '800')
})

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
const close = (s) => new Promise((resolve) => { s.closeAllConnections(); s.close(resolve) })
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-billing-http-')), calls = []
  const peer = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null
    calls.push({ method: req.method, body }); res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(req.method === 'GET' ? { data: [{ id: rate.model }] } : { model: rate.model, choices: [{ message: { content: 'Fixture response.' } }], usage: { prompt_tokens: 2, completion_tokens: 3, costUsd: 0.002 } }))
  })
  const peerUrl = await listen(peer)
  const app = new OnlineApp({ dataDir: dir, trustedOrigins: [peerUrl], timeoutMs: 2000, maxAccounts: 3 })
  const server = app.server(), url = await listen(server)
  const request = async (method, path, body, auth = {}) => {
    const response = await fetch(url + path, { method, headers: { ...auth, ...(body ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] }
  }
  const owner = await request('POST', '/api/auth/register', { email: 'billing-owner@example.test', password: 'long-fixture-password-123' })
  const member = await request('POST', '/api/auth/register', { email: 'billing-member@example.test', password: 'long-fixture-password-456' })
  assert.equal(owner.status, 201); assert.equal(member.status, 201)
  t.after(async () => { await close(server); await close(peer); app.close(); rmSync(dir, { recursive: true, force: true }) })
  return { app, dir, calls, request, owner, member, peerUrl }
}

test('billing HTTP settings require interactive owner; statements enforce scopes and tenancy across aliases', async (t) => {
  const f = await fixture(t), owner = { cookie: f.owner.cookie }, member = { cookie: f.member.cookie }
  assert.equal((await f.request('GET', '/api/billing/config')).status, 401)
  assert.equal((await f.request('GET', '/api/billing/config', null, member)).status, 403)
  const bearer = { authorization: `Bearer ${f.app.apiKeys.issue({ scopes: ['universal'], accountId: f.owner.data.account.id }).secret}` }
  for (const prefix of ['/api', '/api/v1', '/api/aetheris/v1']) {
    assert.equal((await f.request('GET', prefix + '/billing/config', null, bearer)).status, 403)
    assert.equal((await f.request('PUT', prefix + '/billing/config', settings(), bearer)).status, 403)
    assert.equal((await f.request('GET', prefix + '/billing/provider-costs', null, member)).status, 403)
    const s = await f.request('GET', prefix + '/billing/statement?accountId=not-yours', null, member)
    assert.equal(s.status, 200); assert.equal(s.data.accountId, f.member.data.account.id)
  }
  const emptyKey = { authorization: `Bearer ${f.app.apiKeys.issue({ scopes: [], accountId: f.owner.data.account.id }).secret}` }
  assert.equal((await f.request('GET', '/api/billing/statement', null, emptyKey)).status, 403)
  assert.equal((await f.request('PUT', '/api/billing/config', settings({ customers: [] }), owner)).data.error, 'billing_model_unavailable')
  assert.equal(f.calls.length, 0, 'billing configuration never calls a vendor')
  assert.equal((await f.request('GET', '/api/billing/statement?period=invalid', null, owner)).status, 400)
})

test('real Chat/provider fixture path records usage, keeps keys encrypted and never collects payment', async (t) => {
  const f = await fixture(t), owner = { cookie: f.owner.cookie }
  assert.equal((await f.request('PUT', '/api/providers/openai', { baseUrl: `${f.peerUrl}/v1`, apiKey: 'synthetic-billing-provider-key' }, owner)).status, 200)
  assert.equal((await f.request('POST', '/api/providers/openai/test', {}, owner)).status, 200)
  const saved = await f.request('PUT', '/api/v1/billing/config', settings({ customers: [{ accountId: f.owner.data.account.id, creditLimitPaise: 50000 }] }), owner)
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.equal((await f.request('PUT', '/api/billing/config', settings({ expectedRevision: 1, customers: [{ accountId: 'not-an-account', creditLimitPaise: 10 }] }), owner)).data.error, 'billing_account_unavailable')
  assert.equal((await f.request('PUT', '/api/models/selection', { model: rate.model }, owner)).status, 200)
  const current = await f.request('GET', '/api/providers', null, owner)
  const chat = await f.request('POST', '/api/chat', { prompt: 'Say hello.', model: rate.model, localOnly: false, authorization: { confirmed: true, providerRevision: current.data.revision } }, owner)
  assert.equal(chat.status, 200, JSON.stringify(chat.data))
  const s = await f.request('GET', '/api/aetheris/v1/billing/statement', null, owner)
  assert.equal(s.data.totalMicroPaise, '800'); assert.equal(s.data.paymentsEnabled, false)
  assert.equal(s.data.items[0].inputTokens, 2); assert.equal(s.data.items[0].outputTokens, 3)
  assert.equal((await f.request('GET', '/api/billing/statement', null, { cookie: f.member.cookie })).data.events, 0)
  assert.equal((await f.request('GET', '/api/billing/provider-costs', null, owner)).data.reportedCosts[0].amountMicros, '2000')
  assert.equal(f.calls.filter((c) => c.method === 'POST').length, 1)
  assert.doesNotMatch(readFileSync(join(f.dir, 'provider.json'), 'utf8'), /synthetic-billing-provider-key/)
  assert.equal(f.app.ledger.query({ category: 'billing' }).length, 1)
})
