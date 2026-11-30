// Automation Studio tests (Directive §11, Phase 8).
//
// The Automation Studio is a persisted workspace for owner-defined
// automation workflows. These tests assert workflows are validated
// fail-closed on save, owner-scoped, plan and run through the deterministic
// engine, that provider capabilities are refused without consent, and that
// every action is audited.

import test from 'node:test'
import assert from 'node:assert/strict'

import { AutomationStudio, AutomationStudioError, TASK_KINDS } from '../src/orchestration/automation-studio.mjs'
import { AuditLedger } from '../src/audit/ledger.mjs'

// A workflow that only uses locally-executable, deterministic capabilities
// which pass without caller-supplied input (the engine refuses to fabricate
// document parsing, so those need real context and are not used here).
const LOCAL_WORKFLOW = {
  name: 'Index knowledge and run a calculation',
  description: 'Index the local knowledge base, then assemble benchmark evidence.',
  kind: 'document',
  profile: 'lite',
  privacyMode: 'local-only',
  remoteExecutionConsent: false,
  requiredCapabilities: ['knowledge.index', 'benchmark.evidence'],
  steps: [
    { id: 'index', capability: 'knowledge.index', inputRefs: [] },
    { id: 'evidence', capability: 'benchmark.evidence', dependsOn: ['index'], inputRefs: [] },
  ],
}

function makeStudio() {
  const ledger = new AuditLedger(':memory:')
  return { ledger, studio: new AutomationStudio({ ledger }) }
}

test('a valid local workflow is saved and listed', () => {
  const { studio } = makeStudio()
  const saved = studio.create(LOCAL_WORKFLOW, { ownerId: 'acct-1' })
  assert.ok(saved.id)
  assert.equal(saved.name, 'Index knowledge and run a calculation')
  assert.equal(saved.stepCount, 2)
  assert.equal(saved.privacyMode, 'local-only')

  const listed = studio.list({ ownerId: 'acct-1' })
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, saved.id)
  // The stored record does not leak the full envelope to the listing.
  assert.equal(listed[0].envelope, undefined)
})

test('a workflow with a blocked capability saves but plans as blocked', () => {
  const { studio } = makeStudio()
  const saved = studio.create({
    ...LOCAL_WORKFLOW,
    name: 'Needs a provider',
    requiredCapabilities: ['image.generate'],
    steps: [{ id: 'gen', capability: 'image.generate', inputRefs: [] }],
  })
  const plan = studio.plan(saved.id)
  assert.equal(plan.blocked.length, 1)
  assert.equal(plan.blocked[0].capability, 'image.generate')
})

test('an invalid workflow is refused at save time (fail-closed)', () => {
  const { studio } = makeStudio()
  assert.throws(() => studio.create({ ...LOCAL_WORKFLOW, name: '' }),
    (error) => error instanceof AutomationStudioError && error.field === 'name')
  assert.throws(() => studio.create({ ...LOCAL_WORKFLOW, steps: [] }),
    (error) => error instanceof AutomationStudioError)
  assert.throws(() => studio.create({}), AutomationStudioError)
  assert.throws(() => studio.create({ ...LOCAL_WORKFLOW, privacyMode: 'external', remoteExecutionConsent: false }),
    (error) => error instanceof AutomationStudioError)
})

test('a local workflow runs deterministically without a provider call', () => {
  const { studio } = makeStudio()
  const saved = studio.create(LOCAL_WORKFLOW, { ownerId: 'acct-1' })
  const result = studio.run(saved.id, { ownerId: 'acct-1' })
  assert.equal(result.status, 'PASS')
  assert.equal(result.providerCalls, 0, 'a local workflow makes no provider calls')
  assert.equal(result.liveCallPerformed, false)
})

test('an external workflow without consent is refused at save, never auto-approved', () => {
  const { studio } = makeStudio()
  // External execution requires explicit consent; the studio never fabricates
  // it, so the workflow cannot even be saved without it.
  assert.throws(() => studio.create({
    ...LOCAL_WORKFLOW,
    name: 'External generation',
    privacyMode: 'external',
    remoteExecutionConsent: false,
    requiredCapabilities: ['image.generate'],
    steps: [{ id: 'gen', capability: 'image.generate', inputRefs: [] }],
  }), (error) => error instanceof AutomationStudioError && error.code === 'remote_consent_required')

  // With consent the workflow saves, but a blocked provider capability keeps
  // the run blocked — consent authorizes the request, it does not conjure a
  // provider that is not configured.
  const saved = studio.create({
    ...LOCAL_WORKFLOW,
    name: 'Consented external',
    privacyMode: 'external',
    remoteExecutionConsent: true,
    requiredCapabilities: ['image.generate'],
    steps: [{ id: 'gen', capability: 'image.generate', inputRefs: [] }],
  })
  const result = studio.run(saved.id)
  assert.equal(result.status, 'BLOCKED')
  assert.equal(result.providerCalls, 0, 'consent never fabricates a provider call')
})

test('workflows are owner-scoped and cannot be touched by another account', () => {
  const { studio } = makeStudio()
  const saved = studio.create(LOCAL_WORKFLOW, { ownerId: 'acct-1' })
  assert.throws(() => studio.run(saved.id, { ownerId: 'acct-2' }),
    (error) => error instanceof AutomationStudioError && error.code === 'owner_mismatch')
  assert.throws(() => studio.remove(saved.id, { ownerId: 'acct-2' }),
    (error) => error instanceof AutomationStudioError && error.code === 'owner_mismatch')
  assert.throws(() => studio.get('missing-id'),
    (error) => error instanceof AutomationStudioError && error.code === 'workflow_not_found')
})

test('create, plan, run and delete are audited', () => {
  const { ledger, studio } = makeStudio()
  const saved = studio.create(LOCAL_WORKFLOW, { ownerId: 'acct-1' })
  studio.plan(saved.id)
  studio.run(saved.id)
  studio.remove(saved.id)

  const events = ledger.query({ category: 'automation' })
  const actions = events.map((e) => e.action).sort()
  assert.deepEqual(actions, ['automation_create', 'automation_delete', 'automation_plan', 'automation_run'])
  assert.ok(events.every((e) => e.outcome === 'success'))
})

test('the task kinds include the creative and automation modalities', () => {
  assert.ok(TASK_KINDS.includes('image'))
  assert.ok(TASK_KINDS.includes('video'))
  assert.ok(TASK_KINDS.includes('audio'))
  assert.ok(TASK_KINDS.includes('document'))
})

test('the Automation Studio is served over HTTP as owner', async (t) => {
  const { createServer } = await import('node:http')
  const { mkdtempSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { OnlineApp } = await import('../src/online/app.mjs')

  const dir = mkdtempSync(join(tmpdir(), 'ragam-automation-routes-'))
  const app = new OnlineApp({ dataDir: dir, ownerEmail: 'owner@example.test', registrationEnabled: true, timeoutMs: 2000 })
  const server = app.server()
  const url = await new Promise((done) => server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)))
  t.after(() => { server.closeAllConnections(); server.close(() => {}); app.ledger.close() })

  const request = async (method, path, body, { cookie = '' } = {}) => {
    const headers = { cookie, 'x-aetheris-request': '1' }
    if (body) headers['content-type'] = 'application/json'
    const response = await fetch(url + path, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })
    const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data, headers: response.headers }
  }
  const cookieOf = (response) => response.headers.get('set-cookie').split(';')[0]

  const reg = await request('POST', '/api/auth/register', { email: 'owner@example.test', password: 'a-long-owner-password' })
  const ownerCookie = cookieOf(reg)
  assert.equal(reg.status, 201)

  // Save a workflow; an invalid one is refused fail-closed.
  const created = await request('POST', '/api/automation', LOCAL_WORKFLOW, { cookie: ownerCookie })
  assert.equal(created.status, 201)
  const id = created.data.id

  const invalid = await request('POST', '/api/automation', { ...LOCAL_WORKFLOW, steps: [] }, { cookie: ownerCookie })
  assert.equal(invalid.status, 400)

  // List, plan and run it.
  const listed = await request('GET', '/api/automation', null, { cookie: ownerCookie })
  assert.equal(listed.status, 200)
  assert.equal(listed.data.workflows.length, 1)

  const plan = await request('POST', `/api/automation/${id}/plan`, {}, { cookie: ownerCookie })
  assert.equal(plan.status, 200)
  assert.equal(plan.data.blocked.length, 0)

  const run = await request('POST', `/api/automation/${id}/run`, {}, { cookie: ownerCookie })
  assert.equal(run.status, 200)
  assert.equal(run.data.status, 'PASS')
  assert.equal(run.data.providerCalls, 0)

  // A member cannot manage workflows.
  const memberReg = await request('POST', '/api/auth/register', { email: 'member@example.test', password: 'a-long-member-password' })
  const memberCookie = cookieOf(memberReg)
  const refused = await request('GET', '/api/automation', null, { cookie: memberCookie })
  assert.equal(refused.status, 403)

  const deleted = await request('DELETE', `/api/automation/${id}`, null, { cookie: ownerCookie })
  assert.equal(deleted.status, 200)
})
