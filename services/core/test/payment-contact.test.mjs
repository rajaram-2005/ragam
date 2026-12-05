import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BillingStore } from '../src/online/billing.mjs'
import { PaymentContact, normaliseWhatsAppPhone } from '../src/online/payment-contact.mjs'
import { OnlineApp } from '../src/online/app.mjs'

// Reserved example number; never put a real contact or payment QR into fixtures.
const phone = '12025550123'
const config = (extra = {}) => ({ expectedRevision: 0, enabled: true, phone, ...extra })
function fixture(t) { const billing = new BillingStore(); t.after(() => billing.close()); return { billing, contact: new PaymentContact(billing.db) } }

test('contact starts disabled without a number, message, gateway or payment action', (t) => {
  const { contact } = fixture(t), view = contact.view()
  assert.equal(view.enabled, false); assert.equal(view.href, null)
  assert.equal(view.automaticPayments, false); assert.equal(view.paymentVerification, false)
  assert.equal('phone' in view, false); assert.equal(contact.view({ owner: true }).phone, '')
})

test('contact phone validation accepts international digits only and cannot inject an external URL or message', () => {
  assert.equal(normaliseWhatsAppPhone('+12025550123'), phone)
  assert.equal(normaliseWhatsAppPhone(' 12025550123 '), phone)
  for (const value of [null, 12025550123, '', '0123456789', '123', '1'.repeat(16), 'https://wa.me/12025550123', '12025550123?text=hello', '12025550123#fragment', '1202 5550123', '12025550123\nmalicious']) assert.throws(() => normaliseWhatsAppPhone(value), { code: 'invalid_contact_phone' })
})

test('enabled contact creates one fixed HTTPS WhatsApp link without prefilled personal data', (t) => {
  const { contact } = fixture(t)
  contact.configure(config({ phone: '+' + phone, text: 'do not include', accountId: 'do-not-include' }))
  assert.equal(contact.view().href, `https://wa.me/${phone}`)
  assert.equal(contact.view({ owner: true }).phone, phone)
  assert.equal('phone' in contact.view(), false)
  assert.equal(new URL(contact.view().href).search, '')
  assert.doesNotMatch(JSON.stringify(contact.view()), /do-not-include|do not include/)
})

test('contact settings reject stale revisions and invalid fields without overwriting the saved number', (t) => {
  const { contact } = fixture(t)
  assert.equal(contact.configure(config()).revision, 1)
  assert.throws(() => contact.configure(config()), { code: 'payment_contact_revision_conflict' })
  for (const extra of [{ expectedRevision: -1 }, { expectedRevision: 0.5 }, { enabled: 'true' }]) assert.throws(() => contact.configure(config(extra)), { code: 'invalid_payment_contact' })
  assert.equal(contact.view().href, `https://wa.me/${phone}`)
})

test('disabling contact hides the link and can clear the phone without enabling any collection', (t) => {
  const { contact } = fixture(t); contact.configure(config())
  contact.configure(config({ expectedRevision: 1, enabled: false }))
  assert.equal(contact.view().href, null); assert.equal('phone' in contact.view(), false)
  assert.equal(contact.view({ owner: true }).phone, phone)
  contact.configure(config({ expectedRevision: 2, enabled: false, phone: '' }))
  assert.equal(contact.view({ owner: true }).phone, '')
  assert.throws(() => contact.configure(config({ expectedRevision: 3, phone: '' })), { code: 'invalid_contact_phone' })
})

test('retirement disables old QR sharing once but preserves every private QR and receipt history row', (t) => {
  const billing = new BillingStore(); t.after(() => billing.close())
  billing.db.exec("CREATE TABLE manual_upi_settings(id INTEGER, revision INTEGER, enabled INTEGER, qr BLOB); INSERT INTO manual_upi_settings VALUES(1,4,1,X'010203'); CREATE TABLE manual_upi_claims(id TEXT,status TEXT); INSERT INTO manual_upi_claims VALUES('legacy-fixture','owner_confirmed');")
  new PaymentContact(billing.db)
  let old = billing.db.prepare('SELECT * FROM manual_upi_settings').get()
  assert.equal(old.enabled, 0); assert.equal(old.revision, 5); assert.deepEqual(Buffer.from(old.qr), Buffer.from([1, 2, 3]))
  assert.equal(billing.db.prepare('SELECT status FROM manual_upi_claims').get().status, 'owner_confirmed')
  new PaymentContact(billing.db)
  old = billing.db.prepare('SELECT * FROM manual_upi_settings').get()
  assert.equal(old.revision, 5, 'retirement is idempotent on restart')
})

test('private contact survives restart with mode 0600 and no disabled disclosure to customers', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-contact-')), file = join(dir, 'billing.sqlite')
  const b = new BillingStore(file), c = new PaymentContact(b.db)
  c.configure(config({ enabled: false })); b.close()
  const again = new BillingStore(file), contact = new PaymentContact(again.db)
  t.after(() => { again.close(); rmSync(dir, { recursive: true, force: true }) })
  assert.equal(contact.view({ owner: true }).phone, phone)
  assert.doesNotMatch(JSON.stringify(contact.view()), new RegExp(phone))
  assert.equal(statSync(file).mode & 0o777, 0o600)
})

test('contact configuration leaves pricing, usage drafts and payment-disabled billing flags unchanged', (t) => {
  const { billing, contact } = fixture(t)
  billing.configure({ expectedRevision: 0, rates: [{ provider: 'openai', model: 'fixture', inputPaisePerMillion: 100, outputPaisePerMillion: 200 }], customers: [{ accountId: 'a', creditLimitPaise: 5000 }] })
  const before = billing.config(), statement = billing.statement('a')
  contact.configure(config())
  assert.deepEqual(billing.config(), before); assert.deepEqual(billing.statement('a'), statement)
  assert.equal(billing.config().paymentsEnabled, false)
})

async function httpFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-contact-http-'))
  const app = new OnlineApp({ dataDir: dir, maxAccounts: 3 }), server = app.server()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const request = async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, { method, headers: { ...headers, ...(body ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] }
  }
  const owner = await request('POST', '/api/auth/register', { email: 'contact-owner@example.test', password: 'long-fixture-owner-password' })
  const member = await request('POST', '/api/auth/register', { email: 'contact-member@example.test', password: 'long-fixture-member-password' })
  assert.equal(owner.status, 201); assert.equal(member.status, 201)
  t.after(async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); app.close(); rmSync(dir, { recursive: true, force: true }) })
  return { app, request, owner: { cookie: owner.cookie }, member: { cookie: member.cookie }, memberId: member.body.account.id }
}

test('contact HTTP routes require sign-in and interactive owner configuration across both API aliases', async (t) => {
  const f = await httpFixture(t)
  const key = { authorization: `Bearer ${f.app.apiKeys.issue({ accountId: f.memberId, scopes: ['universal'] }).secret}` }
  for (const prefix of ['/api', '/api/v1', '/api/aetheris/v1']) {
    assert.equal((await f.request('GET', prefix + '/billing/contact')).status, 401)
    assert.equal((await f.request('PUT', prefix + '/billing/contact', config(), f.member)).status, 403)
    assert.equal((await f.request('PUT', prefix + '/billing/contact', config(), key)).status, 403)
    assert.equal((await f.request('GET', prefix + '/billing/contact', null, f.member)).body.href, null)
  }
  assert.equal((await f.request('PUT', '/api/v1/billing/contact', config(), f.owner)).status, 200)
  const member = await f.request('GET', '/api/aetheris/v1/billing/contact', null, f.member)
  assert.equal(member.body.href, `https://wa.me/${phone}`); assert.equal('phone' in member.body, false)
  const noScopes = { authorization: `Bearer ${f.app.apiKeys.issue({ accountId: f.memberId, scopes: [] }).secret}` }
  assert.equal((await f.request('GET', '/api/billing/contact', null, noScopes)).status, 403)
  assert.doesNotMatch(JSON.stringify(f.app.ledger.query({ category: 'billing' })), new RegExp(phone))
})

test('removed QR, claim and review endpoints stay unreachable while draft billing remains available', async (t) => {
  const f = await httpFixture(t)
  const key = { authorization: `Bearer ${f.app.apiKeys.issue({ accountId: f.memberId, scopes: ['universal'] }).secret}` }
  for (const prefix of ['/api', '/api/v1', '/api/aetheris/v1']) {
    for (const [method, suffix] of [['GET', ''], ['PUT', ''], ['GET', '/qr'], ['GET', '/claims'], ['POST', '/claims'], ['POST', '/claims/00000000-0000-4000-8000-000000000001/review']]) {
      const path = prefix + '/billing/manual-upi' + suffix, body = method === 'GET' ? undefined : {}
      assert.equal((await f.request(method, path, body, f.owner)).status, prefix !== '/api' && method !== 'GET' ? 405 : 404, path)
      assert.equal((await f.request(method, path, body, key)).status, 403, path)
    }
  }
  assert.equal((await f.request('GET', '/api/billing/statement', null, f.member)).body.documentStatus, 'draft_non_payable')
  assert.equal((await f.request('GET', '/api/billing/provider-costs', null, f.owner)).status, 200)
})
