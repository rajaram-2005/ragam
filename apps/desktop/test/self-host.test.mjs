import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, statSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, request as httpRequest } from 'node:http'
import { personalDataDir, startSelfHost } from '../../../scripts/self-host.mjs'

function files(t) {
  const root = mkdtempSync(join(tmpdir(), 'ragam-personal-')), webRoot = join(root, 'web'), dataDir = join(root, 'private')
  mkdirSync(webRoot); writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>Private Ragam</title>')
  return { root, webRoot, dataDir, env: { RAGAM_SELF_HOST_DATA_DIR: dataDir } }
}
async function start(t, extra = {}) {
  const f = files(t)
  let running
  t.after(async () => { await running?.shutdown(); rmSync(f.root, { recursive: true, force: true }) })
  running = await startSelfHost({ ...f, env: { ...f.env, ...extra }, stdout: () => {} })
  const request = async (method, path, body) => {
    const response = await fetch(running.url + path, { method, headers: body ? { 'content-type': 'application/json', 'x-aetheris-request': '1', origin: running.url } : {}, ...(body ? { body: JSON.stringify(body) } : {}) })
    return { status: response.status, body: await response.json() }
  }
  return { ...f, ...running, request }
}

test('personal data paths are OS-user scoped across Windows, macOS and Linux', () => {
  assert.equal(personalDataDir({ env: {}, platform: 'win32', home: 'C:\\Users\\Alice' }), 'C:\\Users\\Alice\\AppData\\Local\\Ragam\\self-host\\connectors')
  assert.equal(personalDataDir({ env: {}, platform: 'darwin', home: '/Users/alice' }), '/Users/alice/Library/Application Support/Ragam/self-host/connectors')
  assert.equal(personalDataDir({ env: {}, platform: 'linux', home: '/home/alice' }), '/home/alice/.local/share/Ragam/self-host/connectors')
  assert.equal(personalDataDir({ env: { XDG_DATA_HOME: '/private/data' }, platform: 'linux', home: '/home/alice' }), '/private/data/Ragam/self-host/connectors')
  assert.throws(() => personalDataDir({ env: { RAGAM_SELF_HOST_DATA_DIR: 'relative' } }), /absolute/)
  assert.throws(() => personalDataDir({ env: { XDG_DATA_HOME: 'relative' }, platform: 'linux' }), /absolute/)
})

test('personal launch forces two loopback listeners, no accounts and no offline restriction despite inherited public settings', async (t) => {
  const f = await start(t, { AETHERIS_MODE: 'hosted', AETHERIS_CORE_HOST: '0.0.0.0', AETHERIS_CORE_PORT: '443', AETHERIS_LOCAL_SINGLE_USER: 'false', AETHERIS_ALLOW_ACCOUNT_REGISTRATION: 'true', AETHERIS_TRUSTED_WEB_ORIGINS: 'https://external.example' })
  assert.equal(f.web.address().address, '127.0.0.1'); assert.equal(f.core.server.address().address, '127.0.0.1')
  const auth = await f.request('GET', '/api/auth')
  assert.equal(auth.body.authenticated, true); assert.equal(auth.body.mode, 'local'); assert.equal('email' in auth.body.account, false)
  assert.equal((await f.request('POST', '/api/auth/register', {})).status, 404)
  assert.equal((await f.request('GET', '/api/config')).body.offlineEnforced, false)
  assert.equal((await f.request('GET', '/api/ready')).body.localRuntime, undefined)
  assert.equal((await f.request('GET', '/api/providers/catalog')).status, 200)
  assert.match(await fetch(f.url).then((r) => r.text()), /Private Ragam/)
})

test('personal launch denies DNS-rebinding Host, foreign Origin and mutations without approval header', async (t) => {
  const f = await start(t)
  const rebound = await new Promise((done, reject) => {
    const req = httpRequest(f.url + '/api/config', { headers: { host: 'attacker.example' } }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)) })
    req.on('error', reject); req.end()
  })
  assert.equal(rebound, 403)
  for (const headers of [{ 'content-type': 'application/json' }, { 'content-type': 'application/json', 'x-aetheris-request': '1', origin: 'https://attacker.example' }]) {
    const res = await fetch(f.url + '/api/memory', { method: 'POST', headers, body: JSON.stringify({ text: 'must not be stored' }) })
    assert.equal(res.status, 403)
  }
})

test('independent people have separate private histories and restart preserves the same workspace', async (t) => {
  const first = await start(t), second = await start(t)
  const created = await first.request('POST', '/api/sessions', { title: 'private-first-person' })
  assert.equal(created.status, 201)
  assert.equal((await second.request('GET', '/api/sessions')).body.sessions.length, 0)
  const id = (await first.request('GET', '/api/auth')).body.account.id
  await first.shutdown(); await first.shutdown()
  const reopened = await startSelfHost({ env: first.env, webRoot: first.webRoot, stdout: () => {} })
  try {
    const auth = await fetch(reopened.url + '/api/auth').then((r) => r.json())
    assert.equal(auth.account.id, id)
    const sessions = await fetch(reopened.url + '/api/sessions').then((r) => r.json())
    assert.ok(sessions.sessions.some((s) => s.id === created.body.id))
  } finally { await reopened.shutdown() }
  if (process.platform !== 'win32') assert.equal(statSync(join(first.dataDir, 'billing.sqlite')).mode & 0o777, 0o600)
})

test('workspace lock rejects simultaneous launch, releases on stop and never deletes user data', async (t) => {
  const f = await start(t)
  await assert.rejects(startSelfHost({ env: f.env, webRoot: f.webRoot, stdout: () => {} }), /already running/)
  const retained = join(f.dataDir, 'keep.txt'); writeFileSync(retained, 'private marker')
  await f.shutdown()
  assert.equal(existsSync(join(f.dataDir, '.ragam-self-host.lock')), false)
  assert.equal(existsSync(retained), true)
})

test('failed startup releases its lock; missing Web build does not create private state', async (t) => {
  const f = files(t)
  t.after(() => rmSync(f.root, { recursive: true, force: true }))
  await assert.rejects(startSelfHost({ ...f, webRoot: join(f.webRoot, 'missing'), stdout: () => {} }), /Built UI is missing/)
  assert.equal(existsSync(f.dataDir), false)
  await assert.rejects(startSelfHost({ ...f, env: { ...f.env, AETHERIS_OAUTH_PROVIDERS: '{invalid' }, stdout: () => {} }), /AETHERIS_OAUTH_PROVIDERS/)
  assert.equal(existsSync(join(f.dataDir, '.ragam-self-host.lock')), false)
})

test('optional local model connector discovers exact installed IDs and requires per-request consent without offline mode', async (t) => {
  const calls = []
  const peer = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null
    calls.push({ path: req.url, body })
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(req.url.endsWith('/models') ? { data: [{ id: 'downloaded-model:exact' }] } : { model: body.model, choices: [{ message: { content: 'Local fixture reply.' } }] }))
  })
  await new Promise((done) => peer.listen(0, '127.0.0.1', done))
  t.after(() => { peer.closeAllConnections(); return new Promise((done) => peer.close(done)) })
  const origin = `http://127.0.0.1:${peer.address().port}`
  const f = await start(t, { AETHERIS_TRUSTED_ORIGINS: origin })
  assert.equal((await f.request('PUT', '/api/providers/ollama', { baseUrl: origin + '/v1' })).status, 200)
  assert.equal((await f.request('POST', '/api/providers/ollama/test', {})).status, 200)
  assert.equal((await f.request('PUT', '/api/providers/active', { id: 'ollama' })).status, 200)
  const model = 'downloaded-model:exact'
  assert.equal((await f.request('PUT', '/api/models/selection', { model })).status, 200)
  const before = calls.length
  assert.equal((await f.request('POST', '/api/chat', { prompt: 'hello', model })).body.error, 'consent_required')
  assert.equal(calls.length, before)
  const provider = (await f.request('GET', '/api/providers')).body
  const reply = await f.request('POST', '/api/chat', { prompt: 'hello', model, authorization: { confirmed: true, providerRevision: provider.revision } })
  assert.equal(reply.status, 200, JSON.stringify(reply.body))
  assert.equal(calls.at(-1).body.model, model)
  assert.equal(calls.at(-1).path, '/v1/chat/completions')
})


test('reviewed workspace operations remain available without offline mode, with approval and bearer denial', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ragam-reviewed-'))
  const file = join(root, 'note.txt'); writeFileSync(file, 'original')
  const f = await start(t, { AETHERIS_WORKSPACE_ROOT: root })
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const disabled = await start(t)
  assert.equal((await disabled.request('GET', '/api/workspace/read?path=note.txt')).body.error, 'workspace_disabled')
  assert.equal((await f.request('GET', '/api/v1/workspace/read?path=note.txt')).body.content, 'original')
  const plan = await f.request('POST', '/api/aetheris/v1/workspace/preview', { path: 'note.txt', content: 'reviewed' })
  assert.equal(plan.status, 200)
  assert.equal(readFileSync(file, 'utf8'), 'original')
  const action = '/api/workspace/' + plan.body.id + '/apply'
  assert.equal((await f.request('POST', action, { approved: false })).status, 403)
  const key = f.core.app.apiKeys.issue({ accountId: f.core.app.localAccountId, scopes: ['universal'] }).secret
  const denied = await fetch(f.url + action, { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'x-aetheris-request': '1' }, body: JSON.stringify({ approved: true, expectedDigest: plan.body.beforeDigest }) })
  assert.equal(denied.status, 403)
  const applied = await f.request('POST', action, { approved: true, expectedDigest: plan.body.beforeDigest })
  assert.equal(applied.body.verified, true)
  assert.equal(readFileSync(file, 'utf8'), 'reviewed')
  assert.equal((await f.request('POST', '/api/workspace/' + plan.body.id + '/rollback', { approved: true, expectedDigest: plan.body.afterDigest })).body.verified, true)
  assert.equal(readFileSync(file, 'utf8'), 'original')
})


test('cold recovery handles partial shutdown and validates archives before volume mutation', () => {
  for (const name of ['Backup-Ragam.ps1', 'Restore-Ragam.ps1']) {
    const script = readFileSync(new URL(`../../../scripts/${name}`, import.meta.url), 'utf8')
    const stop = script.indexOf("Invoke-RagamDocker @('compose', '-f', 'compose.yaml', 'down')")
    assert.ok(script.indexOf('$stopped = $true') < stop, 'recovery is armed before partial shutdown can fail')
    assert.doesNotMatch(script, /--volumes/)
  }
  const helper = readFileSync(new URL('../../../scripts/Ragam-Volume.ps1', import.meta.url), 'utf8')
  const restore = helper.slice(helper.indexOf('function Restore-RagamVolumeArchive'))
  assert.ok(restore.indexOf('Test-RagamArchive -Path $Path') < restore.indexOf('find /target'))
  assert.match(helper, /Assert-RagamArchiveEntries -Names \$names -Modes \$modes/)
  const workflow = readFileSync(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8')
  assert.match(workflow, /scripts\/Test-RagamRecovery.ps1/)
})
