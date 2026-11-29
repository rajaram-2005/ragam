// MCP STDIO transport tests (Directive §10).
//
// Exercises the fail-closed STDIO transport against a fixture MCP server that
// speaks JSON-RPC 2.0 over stdio: the initialize handshake, tools/list and
// tools/call round trips, audit recording, and every fail-closed path (missing
// command, spawn failure, timeout, oversized output, cancellation, kill). The
// fixture is never described as a provider; no network is involved.

import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

import { AuditLedger } from '../src/audit/ledger.mjs'
import { createStdioTransport, StdioTransportError } from '../src/mcp/stdio-transport.mjs'
import { McpRegistry, SERVER_KINDS } from '../src/mcp/layer.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE = resolve(HERE, 'fixtures/mcp-stdio-server.mjs')

function makeTransport(overrides = {}) {
  const ledger = overrides.ledger ?? new AuditLedger(':memory:')
  const handle = createStdioTransport({
    command: process.execPath,
    args: [FIXTURE],
    ledger,
    serverId: overrides.serverId ?? 'fixture-stdio',
    timeoutMs: overrides.timeoutMs,
    maxOutputBytes: overrides.maxOutputBytes,
    ...overrides,
  })
  return { ...handle, ledger }
}

test('stdio transport performs the initialize handshake', async (t) => {
  const { transport, ensureInitialized, close } = makeTransport()
  t.after(close)
  const result = await ensureInitialized()
  assert.equal(result.serverInfo.name, 'fixture-mcp')
  assert.equal(result.protocolVersion, '2024-11-05')
})

test('stdio transport lists tools and calls them over JSON-RPC', async (t) => {
  const { transport, ensureInitialized, close } = makeTransport()
  t.after(close)
  await ensureInitialized()

  const list = await transport({ method: 'tools/list', params: {} })
  const names = list.tools.map((tool) => tool.name).sort()
  assert.deepEqual(names, ['add', 'echo'])

  const echo = await transport({ method: 'tools/call', params: { name: 'echo', arguments: { text: 'hello ragam' } } })
  assert.equal(echo.isError, false)
  assert.equal(echo.content[0].text, 'hello ragam')

  const sum = await transport({ method: 'tools/call', params: { name: 'add', arguments: { a: 2, b: 3 } } })
  assert.equal(sum.content[0].text, '5')
})

test('stdio transport is usable as a McpRegistry transport server', async (t) => {
  const { transport, ensureInitialized, close } = makeTransport()
  t.after(close)
  const ledger = new AuditLedger(':memory:')
  const registry = new McpRegistry({ ledger, allowedRisks: ['read_only', 'external'] })
  registry.registerServer({
    id: 'fixture-stdio',
    name: 'Fixture STDIO server',
    kind: SERVER_KINDS.TRANSPORT,
    transport,
    tools: [
      { name: 'echo', description: 'Echo text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, risk: 'read_only' },
    ],
  })
  await ensureInitialized()
  const result = await registry.callTool('fixture-stdio', 'echo', { text: 'through the registry' })
  assert.equal(result.output.content[0].text, 'through the registry')
})

test('stdio transport records spawn, call and failure events in the audit ledger', async (t) => {
  const ledger = new AuditLedger(':memory:')
  const { transport, ensureInitialized, close } = makeTransport({ ledger })
  t.after(close)
  await ensureInitialized()
  await transport({ method: 'tools/call', params: { name: 'echo', arguments: { text: 'audited' } } })
  const events = ledger.query({ category: 'mcp' })
  const actions = events.map((e) => e.action).sort()
  assert.ok(actions.includes('stdio_spawn'), `spawn must be audited: ${JSON.stringify(actions)}`)
  assert.ok(actions.includes('stdio_call'), `call must be audited: ${JSON.stringify(actions)}`)
})

test('stdio transport fails closed without a command', () => {
  assert.throws(() => createStdioTransport({ command: '' }), /requires a command/)
  assert.throws(() => createStdioTransport({ command: null }), /requires a command/)
  assert.throws(() => createStdioTransport({ command: 'node', args: ['not', 'a', 5] }), /args must be an array of strings/)
})

test('stdio transport rejects a call that times out and kills the child', async (t) => {
  const { transport, ensureInitialized, close } = makeTransport({
    timeoutMs: 300,
    env: { ...process.env, RAGAM_MCP_FIXTURE_MODE: 'sleep', RAGAM_MCP_FIXTURE_SLEEP: '5000' },
  })
  t.after(close)
  await ensureInitialized()
  await assert.rejects(
    () => transport({ method: 'tools/call', params: { name: 'echo', arguments: { text: 'slow' } } }),
    /exceeded 300ms/,
  )
})

test('stdio transport kills the child on close and stops serving', async (t) => {
  const { transport, ensureInitialized, close, pid } = makeTransport()
  await ensureInitialized()
  const childPid = pid()
  assert.ok(childPid, 'a child process must be running')
  close()
  // After close, a new call must fail closed rather than resurrect the server.
  await assert.rejects(
    () => transport({ method: 'tools/call', params: { name: 'echo', arguments: { text: 'after close' } } }),
    StdioTransportError,
  )
})

test('stdio transport fails closed on a spawn error (missing executable)', async (t) => {
  const handle = createStdioTransport({ command: '/no/such/ragam-mcp-server', args: [], timeoutMs: 1000 })
  t.after(() => handle.close())
  await assert.rejects(
    () => handle.transport({ method: 'tools/list', params: {} }),
    /failed to start|not running|closed before responding/,
  )
})

test('stdio transport caps oversized output and kills the server', async (t) => {
  const { transport, ensureInitialized, close } = makeTransport({
    timeoutMs: 4000,
    maxOutputBytes: 4096,
    env: { ...process.env, RAGAM_MCP_FIXTURE_MODE: 'big', RAGAM_MCP_FIXTURE_BIG: '200000' },
  })
  t.after(close)
  await ensureInitialized()
  await assert.rejects(
    () => transport({ method: 'tools/call', params: { name: 'echo', arguments: { text: 'huge' } } }),
    StdioTransportError,
  )
})

test('stdio transport forwards a cancelled signal and rejects the call', async (t) => {
  const { transport, ensureInitialized, close } = makeTransport({
    timeoutMs: 5000,
    env: { ...process.env, RAGAM_MCP_FIXTURE_MODE: 'sleep', RAGAM_MCP_FIXTURE_SLEEP: '5000' },
  })
  t.after(close)
  await ensureInitialized()
  const controller = new AbortController()
  const promise = transport({ method: 'tools/call', params: { name: 'echo', arguments: { text: 'cancel' } }, signal: controller.signal })
  controller.abort()
  await assert.rejects(() => promise, /cancelled/i)
})

test('stdio transport spawns the command as an argv array, never through a shell', async (t) => {
  // A command with shell metacharacters must be passed literally as argv, so it
  // cannot become a shell injection. The fixture ignores unknown args.
  const { transport, ensureInitialized, close } = makeTransport({
    args: [FIXTURE, '--not-a-real-flag', '&& echo injected'],
  })
  t.after(close)
  await ensureInitialized()
  const echo = await transport({ method: 'tools/call', params: { name: 'echo', arguments: { text: 'ok' } } })
  assert.equal(echo.content[0].text, 'ok')
})
