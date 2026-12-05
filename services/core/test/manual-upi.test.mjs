import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BillingStore } from '../src/online/billing.mjs'
import { ManualUpi, manualUpiPng } from '../src/online/manual-upi.mjs'
import { encodePng } from '../src/klyvaron/hsg/png.mjs'
import { OnlineApp } from '../src/online/app.mjs'

// Synthetic blank image. Never use a person's payment QR or real bank reference.
const png = encodePng(new Uint8Array(64 * 64 * 4).fill(255), 64, 64)
const config = (extra = {}) => ({ expectedRevision: 0, enabled: true, recipientName: 'Fixture recipient', qrBase64: png.toString('base64'), ...extra })
const claim = (extra = {}) => ({ expectedRevision: 1, amountPaise: 1234, reference: '123456789012', ...extra })
const confirm = (extra = {}) => ({ expectedRevision: 0, decision: 'confirm', bankReceiptChecked: true, verifiedAmountPaise: 1234, verifiedReference: '123456789012', ...extra })
function fixture(t) { const billing = new BillingStore(); t.after(() => billing.close()); return { billing, manual: new ManualUpi(billing.db) } }

test('manual UPI starts disabled without QR, gateway, automatic confirmation or billing settlement', (t) => {
  const { billing, manual } = fixture(t)
  assert.equal(manual.settings().enabled, false); assert.equal(manual.settings().automaticConfirmation, false)
  assert.equal(manual.settings().gateway, null)
  assert.throws(() => manual.qr(), { code: 'manual_upi_disabled' })
  assert.throws(() => manual.claim('a', claim()), { code: 'manual_upi_disabled' })
  assert.equal(billing.statement('a').documentStatus, 'draft_non_payable')
  assert.equal(billing.statement('a').events, 0)
})

test('QR upload validation rejects active formats, oversized files, bad dimensions and truncated PNG', () => {
  assert.deepEqual(manualUpiPng(png.toString('base64')), png)
  for (const bad of ['', 'https://example.invalid/qr.png', '<svg/>', 'data:image/png;base64,' + png.toString('base64'), 'x'.repeat(700004), png.subarray(0, -10).toString('base64'), Buffer.from('<html>not png</html>').toString('base64')]) assert.throws(() => manualUpiPng(bad), { code: 'invalid_manual_upi' })
  const huge = Buffer.from(png); huge.writeUInt32BE(100000, 16)
  assert.throws(() => manualUpiPng(huge.toString('base64')), { code: 'invalid_manual_upi' })
})

test('private recipient configuration is revision-protected and can retain or disable the stored QR', (t) => {
  const { manual } = fixture(t)
  assert.throws(() => manual.configure(config({ qrBase64: undefined })), { code: 'invalid_manual_upi' })
  assert.equal(manual.configure(config()).revision, 1)
  assert.throws(() => manual.configure(config()), { code: 'manual_upi_revision_conflict' })
  assert.throws(() => manual.configure(config({ expectedRevision: 1, recipientName: 'bad\nname' })), { code: 'invalid_manual_upi' })
  manual.configure(config({ expectedRevision: 1, qrBase64: undefined, enabled: false }))
  assert.equal(manual.settings().hasQr, true)
  assert.throws(() => manual.qr(), { code: 'manual_upi_disabled' })
  manual.configure(config({ expectedRevision: 2, qrBase64: undefined }))
  assert.deepEqual(manual.qr(), png)
})

test('claims validate positive integer amounts, bank references, current recipient and pending limits', (t) => {
  const { manual } = fixture(t); manual.configure(config())
  for (const amountPaise of [0, -1, 1.5, '1234', 100000001, NaN]) assert.throws(() => manual.claim('a', claim({ amountPaise })), { code: 'invalid_manual_upi' })
  assert.throws(() => manual.claim('a', claim({ reference: 'bad <ref>' })), { code: 'invalid_manual_upi' })
  assert.throws(() => manual.claim('a', claim({ expectedRevision: 0 })), { code: 'manual_upi_revision_conflict' })
  const c = manual.claim('a', claim({ reference: ' abcdef123456 ', status: 'paid' }))
  assert.equal(c.status, 'pending_owner_review'); assert.equal(c.reference, 'ABCDEF123456')
  assert.equal(manual.claim('a', claim({ reference: 'abcdef123456' })).id, c.id)
  for (let i = 0; i < 9; i++) manual.claim('a', claim({ reference: `TESTREF000${i}` }))
  assert.throws(() => manual.claim('a', claim({ reference: 'TESTREF99999' })), { code: 'manual_upi_pending_limit' })
})

test('one bank reference cannot be reused across accounts or amounts and claims are account-isolated', (t) => {
  const { manual } = fixture(t); manual.configure(config())
  manual.claim('a', claim())
  assert.throws(() => manual.claim('b', claim()), { code: 'manual_upi_reference_conflict' })
  assert.throws(() => manual.claim('a', claim({ amountPaise: 1 })), { code: 'manual_upi_reference_conflict' })
  assert.equal(manual.list('b').claims.length, 0)
  assert.equal(manual.list('owner', { owner: true }).claims.length, 1)
})

test('confirmation requires independent matching bank attestation and never credits a balance or reprices usage', (t) => {
  const { manual, billing } = fixture(t); manual.configure(config()); const c = manual.claim('a', claim())
  for (const update of [{ bankReceiptChecked: false }, { verifiedAmountPaise: 1 }, { verifiedReference: 'NOTTHERIGHTREF' }]) assert.throws(() => manual.review('owner', c.id, confirm(update)), { code: 'bank_receipt_check_required' })
  assert.throws(() => manual.review('owner', c.id, confirm({ expectedRevision: 1 })), { code: 'manual_upi_claim_conflict' })
  const reviewed = manual.review('owner', c.id, confirm())
  assert.equal(reviewed.status, 'owner_confirmed'); assert.equal(reviewed.reviewedBy, 'owner'); assert.equal(reviewed.automaticConfirmation, false)
  assert.throws(() => manual.review('owner', c.id, confirm()), { code: 'manual_upi_claim_conflict' })
  assert.equal(billing.statement('a').totalPaise, '0'); assert.equal(billing.statement('a').events, 0)
})

test('rejection does not refund, disabled recipients keep prior claims reviewable and recipient snapshots immutable', (t) => {
  const { manual } = fixture(t); manual.configure(config()); const c = manual.claim('a', claim())
  manual.configure(config({ expectedRevision: 1, enabled: false, recipientName: 'Changed display', qrBase64: undefined }))
  const rejected = manual.review('owner', c.id, { expectedRevision: 0, decision: 'reject' })
  assert.equal(rejected.status, 'owner_rejected'); assert.equal(rejected.recipientName, 'Fixture recipient'); assert.equal(rejected.recipientRevision, 1)
  assert.throws(() => manual.claim('a', claim({ expectedRevision: 2, reference: 'DIFFERENT0001' })), { code: 'manual_upi_disabled' })
  assert.equal(manual.list('a').claims[0].status, 'owner_rejected')
})

test('manual instructions and decisions persist privately and owner queue pagination does not leak or skip accounts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-upi-')), file = join(dir, 'billing.sqlite')
  const b = new BillingStore(file); const m = new ManualUpi(b.db); m.configure(config())
  for (let i = 0; i < 55; i++) { const c = m.claim('a', claim({ reference: `PAGEREF00${i}` })); m.review('owner', c.id, { expectedRevision: 0, decision: 'reject' }) }
  b.close()
  const again = new BillingStore(file), manual = new ManualUpi(again.db)
  t.after(() => { again.close(); rmSync(dir, { recursive: true, force: true }) })
  assert.deepEqual(manual.qr(), png); assert.equal(statSync(file).mode & 0o777, 0o600)
  const page = manual.list('a'), next = manual.list('a', { before: page.nextCursor })
  assert.equal(page.claims.length, 50); assert.equal(next.claims.length, 5); assert.equal(next.nextCursor, null)
  assert.equal(new Set([...page.claims, ...next.claims].map((c) => c.id)).size, 55)
  assert.equal(manual.list('b').claims.length, 0)
  assert.throws(() => manual.list('a', { before: -1 }), { code: 'invalid_manual_upi' })
})

async function httpFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-upi-http-'))
  const app = new OnlineApp({ dataDir: dir, maxAccounts: 3 }), server = app.server()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const request = async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] }
  }
  const owner = await request('POST', '/api/auth/register', { email: 'upi-owner@example.test', password: 'long-fixture-owner-password' })
  const member = await request('POST', '/api/auth/register', { email: 'upi-member@example.test', password: 'long-fixture-member-password' })
  assert.equal(owner.status, 201); assert.equal(member.status, 201)
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); app.close(); rmSync(dir, { recursive: true, force: true }) })
  return { app, base, request, owner: { cookie: owner.cookie }, member: { cookie: member.cookie }, memberId: member.body.account.id }
}

test('manual UPI HTTP instructions and QR are private, bearer scopes do not grant owner review or configuration', async (t) => {
  const f = await httpFixture(t)
  for (const suffix of ['', '/qr', '/claims']) assert.equal((await fetch(f.base + '/api/billing/manual-upi' + suffix)).status, 401)
  const key = { authorization: `Bearer ${f.app.apiKeys.issue({ accountId: f.memberId, scopes: ['universal'] }).secret}` }
  for (const prefix of ['/api', '/api/v1', '/api/aetheris/v1']) {
    assert.equal((await f.request('PUT', prefix + '/billing/manual-upi', config(), f.member)).status, 403)
    assert.equal((await f.request('PUT', prefix + '/billing/manual-upi', config(), key)).status, 403)
    assert.equal((await f.request('GET', prefix + '/billing/manual-upi', null, f.member)).body.automaticConfirmation, false)
  }
  assert.equal((await f.request('PUT', '/api/billing/manual-upi', config(), f.owner)).status, 200)
  const qr = await fetch(f.base + '/api/billing/manual-upi/qr', { headers: f.member })
  assert.equal(qr.headers.get('content-type'), 'image/png'); assert.match(qr.headers.get('cache-control'), /no-store/)
  assert.deepEqual(Buffer.from(await qr.arrayBuffer()), png)
  const readOnly = { authorization: `Bearer ${f.app.apiKeys.issue({ accountId: f.memberId, scopes: ['usage.read'] }).secret}` }
  assert.equal((await f.request('POST', '/api/billing/manual-upi/claims', claim(), readOnly)).status, 403)
})

test('HTTP claim submission stays pending until matching interactive owner review; aliases preserve identity and audit omits references', async (t) => {
  const f = await httpFixture(t)
  await f.request('PUT', '/api/billing/manual-upi', config(), f.owner)
  const c = await f.request('POST', '/api/v1/billing/manual-upi/claims', claim({ accountId: 'attacker-chosen', status: 'owner_confirmed' }), f.member)
  assert.equal(c.status, 200); assert.equal(c.body.status, 'pending_owner_review'); assert.equal(c.body.accountId, f.memberId)
  const path = `/api/aetheris/v1/billing/manual-upi/claims/${c.body.id}/review`
  assert.equal((await f.request('POST', path, confirm(), f.member)).status, 403)
  const key = { authorization: `Bearer ${f.app.apiKeys.issue({ accountId: f.memberId, scopes: ['universal'] }).secret}` }
  assert.equal((await f.request('POST', path, confirm(), key)).status, 403)
  assert.equal((await f.request('POST', path, confirm({ bankReceiptChecked: false }), f.owner)).status, 403)
  const confirmed = await f.request('POST', path, confirm(), f.owner)
  assert.equal(confirmed.body.status, 'owner_confirmed'); assert.equal(confirmed.body.automaticConfirmation, false)
  assert.equal((await f.request('POST', path, confirm(), f.owner)).status, 409)
  const privateQueue = await f.request('GET', '/api/billing/manual-upi/claims?accountId=another-account', null, f.member)
  assert.ok(privateQueue.body.claims.every((c) => c.accountId === f.memberId))
  assert.doesNotMatch(JSON.stringify(f.app.ledger.query({ category: 'billing' })), /123456789012|qrBase64|Fixture recipient/)
  assert.equal((await f.request('GET', '/api/billing/statement', null, f.member)).body.documentStatus, 'draft_non_payable')
})
