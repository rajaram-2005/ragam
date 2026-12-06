// Historical account-store data/cryptography regressions, not supported login routes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { AccountStore, MAX_FAILED_LOGINS, ROLES, RESET_CODE_TTL_MS, hashPassword, verifyPassword } from '../src/online/accounts.mjs'
const OWNER = { email: 'owner@example.test', password: 'a-long-owner-password' }
const MEMBER = { email: 'member@example.test', password: 'a-long-member-password' }

test('a cold copy of the persistent account directory restores the owner and remains closed to sign-up', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'aetheris-account-restore-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const source = join(root, 'source')
  const backup = join(root, 'restored')
  const original = new AccountStore({ dir: source, ownerEmail: OWNER.email, registrationEnabled: false, maxAccounts: 1 })
  original.register(OWNER)
  original.close()

  // This models a stopped-service, cold backup: the whole persistent data directory,
  // including SQLite state, is copied before a fresh Core store opens the restored copy.
  cpSync(source, backup, { recursive: true })
  const restored = new AccountStore({ dir: backup, ownerEmail: OWNER.email, registrationEnabled: false, maxAccounts: 1 })
  t.after(() => restored.close())
  assert.equal(restored.count(), 1)
  assert.equal(restored.authenticate(OWNER).role, ROLES.OWNER)
  assert.throws(() => restored.register(MEMBER), (error) => error.code === 'registration_closed')
})

test('Microsoft Entra federated authentication requires a pre-provisioned local account and respects account lockout', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-federated-account-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new AccountStore({ dir, ownerEmail: OWNER.email, registrationEnabled: false, maxAccounts: 1 })
  t.after(() => store.close())
  const created = store.register(OWNER)
  const subject = '123e4567-e89b-02d3-0123-456789abcdef'
  const authenticated = store.authenticateFederated({
    email: OWNER.email,
    providerId: 'microsoft-entra',
    subject,
  })
  assert.equal(authenticated.id, created.id)
  assert.equal(authenticated.email, OWNER.email)
  assert.equal(authenticated.role, ROLES.OWNER)
  assert.throws(() => store.authenticateFederated({
    email: MEMBER.email,
    providerId: 'microsoft-entra',
    subject,
  }), { code: 'invalid_credentials' })
  assert.throws(() => store.authenticateFederated({
    email: OWNER.email,
    providerId: 'github',
    subject,
  }), { code: 'invalid_federated_identity' })

  for (let i = 0; i < MAX_FAILED_LOGINS; i++) {
    assert.throws(() => store.authenticate({ email: OWNER.email, password: 'incorrect-password' }))
  }
  assert.throws(() => store.authenticateFederated({
    email: OWNER.email,
    providerId: 'microsoft-entra',
    subject,
  }), { code: 'account_locked' })
})

// ---------------------------------------------------------------------------
// What an account can do
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Password reset and change
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// The store on its own
// ---------------------------------------------------------------------------

test('the account store stands alone: caps, roles, reset lifetime and a repeatable close', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-store-only-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const codes = []
  const store = new AccountStore({ dir, maxAccounts: 1, onResetCode: (info) => codes.push(info) })
  t.after(() => store.close())

  const owner = store.register({ email: 'only@example.test', password: 'a-long-only-password' })
  assert.equal(owner.role, ROLES.OWNER)
  assert.throws(() => store.register({ email: 'second@example.test', password: 'a-long-second-password' }), /already has 1 account/)
  assert.equal(store.count(), 1)
  assert.equal(store.findByEmail('ONLY@example.test').id, owner.id)
  assert.equal(store.get(owner.id).email, 'only@example.test')
  assert.equal(store.findByEmail('absent@example.test'), null)

  // A requested code replaces the previous one, so an old code cannot be replayed later.
  const first = store.requestReset('only@example.test')
  const second = store.requestReset('only@example.test')
  assert.notEqual(first.code, second.code)
  assert.throws(() => store.confirmReset({ email: 'only@example.test', code: first.code, password: 'a-brand-new-password' }), /not valid/)
  assert.equal(store.confirmReset({ email: 'only@example.test', code: second.code, password: 'a-brand-new-password' }).id, owner.id)
  assert.equal(store.authenticate({ email: 'only@example.test', password: 'a-brand-new-password' }).id, owner.id)
  // An expired code is a dead code.
  const expired = store.requestReset('only@example.test', { now: Date.now() - RESET_CODE_TTL_MS - 1000 })
  assert.throws(() => store.confirmReset({ email: 'only@example.test', code: expired.code, password: 'another-new-password' }), /not valid/)
  assert.equal(store.requestReset('absent@example.test').created, false)
  assert.ok(codes.length >= 2, 'the host delivery hook is called for real accounts')
  // Closing twice must not throw: shutdown paths are allowed to overlap.
  store.close(); store.close()
})

test('reset codes for two accounts coexist, and a weak first attempt does not burn the code', (t) => {
  // Regression: requestReset rewrote the installation-wide plaintext file with
  // a single account, and confirmReset cleared it for everyone. That made a
  // second account's reset request silently invalidate the first account's
  // code. Both codes must survive independent requests and consumption.
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-store-resets-many-'))
  const store = new AccountStore({ dir, maxAccounts: 4 })
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })

  const owner = store.register(OWNER)
  const member = store.register(MEMBER)
  assert.equal(owner.role, ROLES.OWNER)
  assert.equal(member.role, ROLES.MEMBER)

  const ownerReset = store.requestReset(OWNER.email)
  const memberReset = store.requestReset(MEMBER.email)
  const resetFile = join(dir, 'password-resets.json')
  const entries = JSON.parse(readFileSync(resetFile, 'utf8'))
  assert.equal(Object.keys(entries).length, 2)
  assert.equal(entries[owner.id].code, ownerReset.code)
  assert.equal(entries[member.id].code, memberReset.code)
  assert.equal(store.pendingResets().length, 2)
  assert.equal(statSync(resetFile).mode & 0o777, 0o600)

  // A wrong code and a reused password are validation failures, not token use.
  assert.throws(() => store.confirmReset({
    email: OWNER.email, code: 'not-the-code', password: 'a-brand-new-password',
  }), { code: 'invalid_reset_code' })
  assert.throws(() => store.confirmReset({
    email: OWNER.email, code: ownerReset.code, password: OWNER.password,
  }), { code: 'weak_password' })
  assert.equal(store.pendingResets().length, 2, 'a rejected attempt must not consume either code')

  assert.equal(store.confirmReset({
    email: OWNER.email, code: ownerReset.code, password: 'a-brand-new-password',
  }).id, owner.id)
  assert.equal(store.pendingResets().length, 1, 'only the consumed account is removed')
  assert.equal(store.pendingResets()[0].email, MEMBER.email)
  assert.equal(store.confirmReset({
    email: MEMBER.email, code: memberReset.code, password: 'a-brand-member-password',
  }).id, member.id)
  assert.equal(store.pendingResets().length, 0)
  assert.equal(statSync(resetFile).mode & 0o777, 0o600)
})

test('historical password bytes remain hashed and malformed hashes fail closed', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-historical-password-'))
  const store = new AccountStore({ dir })
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })
  store.register(OWNER)
  assert.ok(!readFileSync(join(dir, 'accounts.sqlite'), 'latin1').includes(OWNER.password))
  const hash = hashPassword(OWNER.password)
  assert.notEqual(hash, hashPassword(OWNER.password))
  assert.equal(verifyPassword(OWNER.password, hash), true)
  assert.equal(verifyPassword(OWNER.password + 'x', hash), false)
  assert.equal(verifyPassword(OWNER.password, 'malformed'), false)
})
