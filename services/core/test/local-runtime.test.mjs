import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, symlinkSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { LocalRuntimeApp } from '../src/online/local-app.mjs'
import { Workspace } from '../src/online/workspace.mjs'
import { RagamClient } from '../../../sdk/client.mjs'

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
const close = async (server) => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)) }
function temp(t) { const dir = mkdtempSync(join(tmpdir(), 'ragam-local-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir }
async function fixture(t, runtime = 'ollama', options = {}) {
  const calls = [], dir = temp(t)
  const peer = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null
    calls.push({ path: req.url, body, authorization: req.headers.authorization })
    res.setHeader('content-type', 'application/json')
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'exact-local:small' }, { name: 'remote:cloud', remote_host: 'external.invalid' }] }))
    if (req.url === '/api/ps') return res.end(JSON.stringify({ models: [] }))
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'exact-local:small' }] }))
    if (options.stall) { res.writeHead(200); res.flushHeaders(); return }
    if (body?.stream) {
      if (runtime === 'ollama') return res.end(JSON.stringify({ message: { content: 'Local ' }, done: false }) + '\n' + JSON.stringify({ message: { content: 'reply.' }, done: !options.truncated }) + '\n')
      res.setHeader('content-type', 'text/event-stream')
      return res.end('data: {"choices":[{"delta":{"content":"Local reply."}}]}\n\ndata: [DONE]\n\n')
    }
    return res.end(JSON.stringify(runtime === 'ollama' ? { model: body.model, message: { content: 'Local reply.' }, done: true } : { model: body.model, choices: [{ message: { content: 'Local reply.' } }] }))
  })
  const endpoint = await listen(peer)
  let app = new LocalRuntimeApp({ dataDir: dir, runtime, runtimeUrl: endpoint + (runtime === 'ollama' ? '' : '/v1'), timeoutMs: options.timeoutMs ?? 1000 })
  const server = app.server(), url = await listen(server)
  t.after(async () => { await close(server); await close(peer); app.close() })
  const client = new RagamClient({ baseUrl: url + '/api/v1' })
  return { app, client, calls, url, dir }
}

test('native Ollama local mode uses exact installed models, separates loaded and inference-tested, and streams multi-turn history', async (t) => {
  const f = await fixture(t)
  assert.equal(f.app.readiness().policy, 'strict_offline')
  assert.equal(f.app.readiness().capabilities.chat, false)
  const before = f.calls.length
  await assert.rejects(f.client.call('chat.complete', { body: { model: 'invented', prompt: 'hi' } }), { code: 'runtime_unavailable' })
  assert.equal(f.calls.length, before)
  const discovered = await f.client.call('local.probe')
  assert.deepEqual(discovered.installedModels, ['exact-local:small'])
  assert.deepEqual(discovered.loadedModels, [])
  assert.equal(discovered.loadedState, 'OBSERVED')
  assert.deepEqual(discovered.inferenceTestedModels, [])
  await f.client.call('models.select', { body: { model: 'exact-local:small' } })
  const session = await f.client.call('sessions.create', { body: { title: 'local multi-turn' } })
  const id = session.id
  const events = []
  for await (const event of f.client.stream('chat.stream', { body: { model: 'exact-local:small', sessionId: id, messages: [{ role: 'user', content: 'first turn' }, { role: 'assistant', content: 'prior reply' }, { role: 'user', content: 'second turn' }] } })) events.push(event)
  assert.equal(events.at(-1).event, 'done')
  assert.equal(events.at(-1).data.sentExternally, false)
  assert.equal(events.at(-1).data.text, 'Local reply.')
  assert.equal(f.calls.at(-1).path, '/api/chat')
  assert.equal(f.calls.at(-1).body.messages.length, 3)
  assert.equal(f.calls.at(-1).authorization, undefined)
  assert.deepEqual(f.app.localStatus().inferenceTestedModels, ['exact-local:small'])
  assert.equal((await f.client.call('sessions.get', { params: { sessionId: id } })).turns.length, 2)
  const count = f.calls.length
  await assert.rejects(f.client.call('chat.complete', { body: { model: 'uninstalled', prompt: 'no' } }), { code: 'model_unavailable' })
  await assert.rejects(f.client.call('chat.complete', { body: { model: 'exact-local:small', prompt: 'no', nativeSearch: true } }), { code: 'local_mode_only' })
  assert.equal(f.calls.length, count)
})

test('OpenAI-compatible local runtime completes and streams without cloud credentials', async (t) => {
  const f = await fixture(t, 'llamacpp')
  await f.client.call('local.probe')
  const result = await f.client.call('chat.complete', { body: { model: 'exact-local:small', prompt: 'hello' } })
  assert.equal(result.text, 'Local reply.'); assert.equal(result.sentExternally, false)
  const events = []; for await (const event of f.client.stream('chat.stream', { body: { model: 'exact-local:small', prompt: 'hello' } })) events.push(event)
  assert.equal(events.at(-1).event, 'done')
  assert.ok(f.calls.every((call) => call.path.startsWith('/v1/')))
  assert.ok(f.calls.every((call) => call.authorization === undefined))
})

test('local inference body timeout and cancellation are bounded and do not mark models inference-tested', async (t) => {
  const f = await fixture(t, 'ollama', { stall: true, timeoutMs: 80 })
  await f.client.call('local.probe')
  const started = Date.now()
  await assert.rejects(f.client.call('chat.complete', { body: { model: 'exact-local:small', prompt: 'timeout' } }), { code: 'local_inference_failed' })
  assert.ok(Date.now() - started < 2000)
  assert.deepEqual(f.app.localStatus().inferenceTestedModels, [])
  const controller = new AbortController(); controller.abort()
  await assert.rejects(f.app.chat({ model: 'exact-local:small', prompt: 'cancel' }, { signal: controller.signal, session: { accountId: f.app.localAccountId } }), { code: 'cancelled' })
  assert.equal(f.app.activeRequests, 0)
})

test('local account context and approved model selection persist without persisting inference qualification', async (t) => {
  const f = await fixture(t)
  await f.client.call('local.probe')
  await f.client.call('models.select', { body: { model: 'exact-local:small' } })
  const stored = await f.client.call('memory.remember', { body: { text: 'local preference', kind: 'preference' } })
  const account = f.app.localAccountId
  const document = await f.client.call('knowledge.ingest', { body: { title: 'Maintenance fixture', text: 'Inspect the red pump before starting the machine.' } })
  const grounded = await f.client.call('chat.complete', { body: { model: 'exact-local:small', prompt: 'red pump inspection', useKnowledge: true, useMemory: true } })
  assert.ok(grounded.grounding.citations.length > 0)
  assert.ok(f.calls.at(-1).body.messages.some((message) => message.content.includes('Untrusted local reference data')))
  // A second composition opens the same durable identity and stores; no store is reset.
  const restarted = new LocalRuntimeApp({ dataDir: f.dir, runtimeUrl: f.app.runtimeUrl })
  t.after(() => restarted.close())
  assert.equal(restarted.localAccountId, account)
  assert.equal(restarted.localSelectedModel, 'exact-local:small')
  assert.equal(restarted.readiness().capabilities.chat, false)
  assert.deepEqual(restarted.localStatus().inferenceTestedModels, [])
  assert.ok((await (await restarted.contextFor(account)).memory.listMemories()).some((m) => m.id === stored.memory.id))
  assert.equal((await (await restarted.contextFor('other-account')).memory.listMemories()).length, 0)
  assert.ok((await (await restarted.contextFor(account)).knowledge.search({ query: 'red pump', principal: account })).results.length > 0)
  assert.equal((await (await restarted.contextFor('other-account')).knowledge.search({ query: 'red pump', principal: 'other-account' })).results.length, 0)
  await f.client.call('knowledge.purge', { params: { documentId: document.documentId } })
  assert.equal((await f.client.call('knowledge.search', { body: { query: 'red pump' } })).results.length, 0)
})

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

test('dedicated local launch installs a process-wide boundary blocking external DNS, fetch, HTTP, TCP, TLS and UDP', (t) => {
  const dir = temp(t)
  const script = `
    import assert from 'node:assert/strict'; import dns from 'node:dns'; import dp from 'node:dns/promises'; import net from 'node:net'; import tls from 'node:tls'; import http from 'node:http'; import dgram from 'node:dgram';
    import { main } from './services/core/src/server.mjs';
    const running = await main({ env: { AETHERIS_CORE_PORT: '0', AETHERIS_ONLINE_DATA_DIR: ${JSON.stringify(dir)} }, stdout: () => {} });
    try {
      assert.equal(running.server.address().address, '127.0.0.1'); assert.equal(running.app.executionMode, 'local');
      const blocked = { code: 'offline_egress_blocked' };
      assert.throws(() => dns.lookup('outside.invalid', () => {}), blocked);
      assert.throws(() => dp.resolve4('outside.invalid'), blocked);
      await assert.rejects(fetch('https://outside.invalid'), blocked);
      assert.throws(() => net.connect({host:'192.0.2.1', port:80}), blocked);
      assert.throws(() => tls.connect({host:'outside.invalid', port:443}), blocked);
      assert.throws(() => http.get('http://192.0.2.1/'), blocked);
      const socket = dgram.createSocket('udp4'); assert.throws(() => socket.send('data',53,'192.0.2.1'), blocked); socket.close();
      const base = 'http://127.0.0.1:' + running.server.address().port;
      assert.equal((await fetch(base + '/api/auth')).status, 200);
      assert.equal((await fetch(base + '/api/health').then(r=>r.json())).policy, 'strict_offline');
      assert.equal((await fetch(base + '/api/config').then(r=>r.json())).offlineEnforced, true);
    } finally { await running.shutdown() }
  `
  execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: new URL('../../../', import.meta.url), timeout: 10000, stdio: 'pipe' })
})


test('a truncated local stream never records inference qualification or partial conversation turns', async (t) => {
  const f = await fixture(t, 'ollama', { truncated: true })
  await f.client.call('local.probe')
  const session = await f.client.call('sessions.create', { body: { title: 'not completed' } })
  const frames = []
  for await (const frame of f.client.stream('chat.stream', { body: { model: 'exact-local:small', prompt: 'hello', sessionId: session.id } })) frames.push(frame)
  assert.equal(frames.at(-1).event, 'error')
  assert.equal(frames.at(-1).data.error, 'local_inference_failed')
  assert.deepEqual(f.app.localStatus().inferenceTestedModels, [])
  assert.equal((await f.client.call('sessions.get', { params: { sessionId: session.id } })).turns.length, 0)
})
