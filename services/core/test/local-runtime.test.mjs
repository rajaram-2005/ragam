import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, symlinkSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { Workspace } from '../src/online/workspace.mjs'
function temp(t) { const dir = mkdtempSync(join(tmpdir(), 'ragam-personal-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir }

test('workspace preview requires approval, checks account and digest, verifies apply and supports guarded rollback after restart', (t) => {
  const dir = temp(t), root = join(dir, 'work'); mkdirSync(root); writeFileSync(join(root, 'app.txt'), 'old\n')
  let workspace = new Workspace({ root, stateDir: join(dir, 'approvals') })
  const plan = workspace.preview({ path: 'app.txt', content: 'new\n' }, 'owner')
  assert.equal(readFileSync(join(root, 'app.txt'), 'utf8'), 'old\n')
  assert.throws(() => workspace.transition(plan.id, { approved: false }, 'owner'), { code: 'approval_required' })
  assert.throws(() => workspace.transition(plan.id, { approved: true, expectedDigest: plan.beforeDigest }, 'other'), { code: 'not_found' })
  const cancelled = new AbortController(); cancelled.abort()
  assert.throws(() => workspace.transition(plan.id, { approved: true, signal: cancelled.signal }, 'owner'), { code: 'cancelled' })
  const result = workspace.transition(plan.id, { approved: true, expectedDigest: plan.beforeDigest }, 'owner')
  assert.equal(result.verified, true); assert.equal(readFileSync(join(root, 'app.txt'), 'utf8'), 'new\n')
  assert.throws(() => workspace.transition(plan.id, { approved: true, expectedDigest: plan.beforeDigest }, 'owner'))
  workspace = new Workspace({ root, stateDir: join(dir, 'approvals') })
  assert.equal(workspace.transition(plan.id, { approved: true, expectedDigest: plan.afterDigest }, 'owner', true).state, 'rolled_back')
  assert.equal(readFileSync(join(root, 'app.txt'), 'utf8'), 'old\n')
  const stale = workspace.preview({ path: 'app.txt', content: 'untrusted tool output\n' }, 'owner')
  writeFileSync(join(root, 'app.txt'), 'owner edit\n')
  assert.throws(() => workspace.transition(stale.id, { approved: true, expectedDigest: stale.beforeDigest }, 'owner'), { code: 'workspace_conflict' })
  assert.equal(readFileSync(join(root, 'app.txt'), 'utf8'), 'owner edit\n')
  assert.throws(() => workspace.read('../outside'))
  writeFileSync(join(dir, 'private'), 'private'); symlinkSync(join(dir, 'private'), join(root, 'link'))
  assert.throws(() => workspace.read('link'))
})

test('default launch is personal connector-enabled self-host, not a process-wide offline boundary', (t) => {
  const dir = temp(t)
  const script = `
    import assert from 'node:assert/strict'; import dns from 'node:dns'; import net from 'node:net';
    import { main } from './services/core/src/server.mjs';
    const originalFetch = globalThis.fetch, originalLookup = dns.lookup, originalConnect = net.connect;
    const running = await main({ env: { AETHERIS_CORE_PORT: '0', AETHERIS_ONLINE_DATA_DIR: ${JSON.stringify(dir)} }, stdout: () => {} });
    try {
      assert.equal(running.server.address().address, '127.0.0.1');
      assert.equal(running.config.localSingleUser, true);
      assert.equal(globalThis.fetch, originalFetch); assert.equal(dns.lookup, originalLookup); assert.equal(net.connect, originalConnect);
      const base = 'http://127.0.0.1:' + running.server.address().port;
      const auth = await fetch(base + '/api/auth').then(r=>r.json());
      assert.equal(auth.mode, 'local'); assert.equal(auth.account.role, 'owner');
      const ready = await fetch(base + '/api/ready').then(r=>r.json());
      assert.equal(ready.localRuntime, undefined);
      assert.equal((await fetch(base + '/api/providers/catalog')).status, 200);
      await assert.rejects(main({ env: { AETHERIS_MODE: 'local' }, stdout: () => {} }), /Only AETHERIS_MODE=self_hosted is supported/);
      await assert.rejects(main({ env: { AETHERIS_CORE_HOST: '0.0.0.0' }, stdout: () => {} }), /loopback/);
    } finally { await running.shutdown() }
  `
  execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: new URL('../../../', import.meta.url), timeout: 10000, stdio: 'pipe' })
})

test('removed account, offline-runtime and stub media APIs return 404 and are absent from discovery', async (t) => {
  const { OnlineApp } = await import('../src/online/app.mjs')
  const { CAPABILITY_MANIFEST } = await import('../src/online/capability-manifest.mjs')
  const app = new OnlineApp({ dataDir: temp(t) }), server = app.server()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); app.close() })
  const base = `http://127.0.0.1:${server.address().port}`
  const removed = [
    ['POST', '/api/auth/register'], ['POST', '/api/auth/login'], ['POST', '/api/auth/logout'],
    ['POST', '/api/auth/password'], ['POST', '/api/auth/password-reset/request'], ['POST', '/api/auth/password-reset/confirm'],
    ['GET', '/api/auth/microsoft-entra/start'], ['POST', '/api/auth/cloudflare-access'],
    ['GET', '/api/runtime'], ['POST', '/api/runtime/probe'],
    ['POST', '/api/image/edit'], ['POST', '/api/image/understand'], ['POST', '/api/video/understand'],
    ['POST', '/api/voice/synthesize'], ['POST', '/api/voice/transcribe'],
    ['GET', '/api/hosted/providers'],
  ]
  for (const [method, path] of removed) {
    const response = await fetch(base + path, { method, headers: { 'x-aetheris-request': '1', origin: base }, ...(method === 'POST' ? { body: '{}' } : {}) })
    assert.equal(response.status, 404, `${method} ${path}`)
    assert.ok(!CAPABILITY_MANIFEST.some(op => op.path === path), path)
  }
  const catalog = await fetch(base + '/api/providers/catalog').then(r => r.json())
  assert.equal(catalog.providers.length, 44)
  assert.ok(catalog.providers.every(entry => entry.wire && entry.status !== 'pending'))
  assert.ok(catalog.providers.some(entry => entry.id === 'ollama'))
  assert.ok(catalog.providers.some(entry => entry.id === 'openai'))
  assert.equal((await fetch(base + '/api/auth')).headers.get('set-cookie'), null)
})

test('hosted and offline startup modes fail without creating or changing workspace data', async (t) => {
  const { main } = await import('../src/server.mjs')
  const dir = temp(t), marker = join(dir, 'private-data.txt')
  writeFileSync(marker, 'preserve existing data')
  for (const mode of ['hosted', 'local', 'offline', 'hybrid']) {
    await assert.rejects(main({ env: { AETHERIS_MODE: mode, AETHERIS_ONLINE_DATA_DIR: dir }, stdout: () => {} }), /Only AETHERIS_MODE=self_hosted is supported/)
    assert.equal(readFileSync(marker, 'utf8'), 'preserve existing data')
  }
})
