// External Ragam MCP server tests (Directive §10, Phase 3).
//
// Exercises the standalone Ragam MCP server: the initialize handshake,
// tools/list, tools/call for the deterministic processor, the read-only
// profile/status tools, fail-closed behaviour, and a full STDIO round-trip
// through the JSON-RPC loop with injectable IO. No provider call, no
// credential, no model weights — the tools run the deterministic engine.

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

import { AuditLedger } from '../src/audit/ledger.mjs'
import {
  createRagamMcpServer,
  runStdioServer,
  serverDigest,
  RAGAM_MCP_PROTOCOL_VERSION,
} from '../src/mcp/ragam-server.mjs'
import { createStdioTransport } from '../src/mcp/stdio-transport.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SERVER_ENTRY = resolve(HERE, '..', '..', '..', 'scripts', 'ragam-mcp-server.mjs')

function makeServer(options = {}) {
  const ledger = options.ledger ?? new AuditLedger(':memory:')
  const server = createRagamMcpServer({ ledger, ...options })
  return { ledger, server }
}

test('initialize returns the server identity and protocol', async () => {
  const { server } = makeServer()
  const result = await server.handleCall({ method: 'initialize', id: 1 })
  assert.equal(result.protocolVersion, RAGAM_MCP_PROTOCOL_VERSION)
  assert.equal(result.serverInfo.name, 'ragam-core')
  assert.ok(result.capabilities.tools)
})

test('tools/list exposes the deterministic processor and read-only tools', async () => {
  const { server } = makeServer()
  const result = await server.handleCall({ method: 'tools/list', id: 2 })
  const names = result.tools.map((t) => t.name).sort()
  assert.deepEqual(names, ['klyvaron.process', 'klyvaron.profiles', 'ragam.status'])
  const processTool = result.tools.find((t) => t.name === 'klyvaron.process')
  assert.ok(processTool.inputSchema.required.includes('text'))
  assert.ok(processTool.inputSchema.required.includes('tasks'))
})

test('tools/call klyvaron.process runs the deterministic engine', async () => {
  const { server } = makeServer()
  const result = await server.handleCall({
    method: 'tools/call',
    id: 3,
    params: { name: 'klyvaron.process', arguments: { text: 'Ragam is a deterministic processor. It runs without a model.', tasks: ['summarize'] } },
  })
  assert.equal(result.isError, false)
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.schema, 'klyvaron.deterministic-processing.v1')
  assert.equal(payload.engine, 'klyvaron-deterministic-v1')
  assert.ok(payload.results?.length >= 1)
})

test('tools/call klyvaron.profiles and ragam.status are read-only', async () => {
  const { server } = makeServer()
  const profiles = JSON.parse((await server.handleCall({ method: 'tools/call', id: 4, params: { name: 'klyvaron.profiles', arguments: {} } })).content[0].text)
  assert.deepEqual(Object.keys(profiles.profiles).sort(), ['lite', 'max', 'pro'])
  assert.ok(profiles.tasks.includes('summarize'))

  const status = JSON.parse((await server.handleCall({ method: 'tools/call', id: 5, params: { name: 'ragam.status', arguments: {} } })).content[0].text)
  assert.equal(status.modelIndependent, true)
  assert.equal(status.server.name, 'ragam-core')
})

test('an unknown tool returns isError rather than throwing', async () => {
  const { server } = makeServer()
  const result = await server.handleCall({ method: 'tools/call', id: 6, params: { name: 'nope', arguments: {} } })
  assert.equal(result.isError, true)
  assert.match(result.content[0].text, /unknown tool/)
})

test('an invalid processing request returns isError (fail-closed)', async () => {
  const { server } = makeServer()
  const result = await server.handleCall({
    method: 'tools/call',
    id: 7,
    params: { name: 'klyvaron.process', arguments: { text: 'x', tasks: ['not-a-task'] } },
  })
  assert.equal(result.isError, true)
})

test('calls are recorded in the audit ledger', async () => {
  const { ledger, server } = makeServer()
  await server.handleCall({ method: 'tools/call', id: 8, params: { name: 'ragam.status', arguments: {} } })
  const events = ledger.query({ category: 'mcp' }).filter((e) => e.action === 'ragam_mcp_call')
  assert.equal(events.length, 1)
  assert.equal(events[0].outcome, 'success')
})

test('the STDIO loop round-trips JSON-RPC requests and responses', async () => {
  const { server } = makeServer()
  const written = []
  const fakeOut = new EventEmitter()
  fakeOut.write = (chunk) => { written.push(chunk.toString()) }
  const fakeIn = new EventEmitter()
  fakeIn.setEncoding = () => {}

  await runStdioServer(server, { read: fakeIn, write: fakeOut })

  const request = (message) => {
    fakeIn.emit('data', JSON.stringify(message) + '\n')
  }
  const waitFor = (count) => new Promise((resolve) => {
    const check = () => { if (written.length >= count) resolve() }
    fakeOut.on('data', check)
    fakeOut.on('write', check)
    // write() is called synchronously; poll once.
    setTimeout(check, 5)
  })

  request({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  await waitFor(1)
  assert.match(written[0], /"protocolVersion":"2024-11-05"/)

  request({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
  await waitFor(2)
  assert.match(written[1], /"tools":\[/)

  request({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ragam.status', arguments: {} } })
  await waitFor(3)
  assert.match(written[2], /"isError":false/)
})

test('the STDIO loop ignores malformed lines and notifications', async () => {
  const { server } = makeServer()
  const written = []
  const fakeOut = new EventEmitter()
  fakeOut.write = (chunk) => { written.push(chunk.toString()) }
  const fakeIn = new EventEmitter()
  fakeIn.setEncoding = () => {}
  await runStdioServer(server, { read: fakeIn, write: fakeOut })

  fakeIn.emit('data', 'not json\n')
  fakeIn.emit('data', JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(written.length, 0, 'malformed lines and notifications get no response')
})

test('serverDigest is a stable identity hash', () => {
  assert.match(serverDigest(), /^[0-9a-f]{16}$/)
  assert.equal(serverDigest(), serverDigest())
})

test('end-to-end: the STDIO client transport drives the external Ragam MCP server', async (t) => {
  // The Phase 1 client transport connects to the Phase 3 external server over
  // a real child process and stdin/stdout — the full MCP ecosystem round-trip.
  const { transport, ensureInitialized, close } = createStdioTransport({
    command: process.execPath,
    args: [SERVER_ENTRY],
    timeoutMs: 10_000,
  })
  t.after(() => close())

  const init = await ensureInitialized()
  assert.equal(init.serverInfo.name, 'ragam-core')

  const list = await transport({ method: 'tools/list', params: {} })
  const names = list.tools.map((tool) => tool.name).sort()
  assert.deepEqual(names, ['klyvaron.process', 'klyvaron.profiles', 'ragam.status'])

  const status = await transport({ method: 'tools/call', params: { name: 'ragam.status', arguments: {} } })
  assert.equal(status.isError, false)
  assert.equal(JSON.parse(status.content[0].text).modelIndependent, true)

  const processed = await transport({
    method: 'tools/call',
    params: { name: 'klyvaron.process', arguments: { text: 'Ragam runs a deterministic processor with no model weights.', tasks: ['summarize'] } },
  })
  assert.equal(processed.isError, false)
  const payload = JSON.parse(processed.content[0].text)
  assert.equal(payload.engine, 'klyvaron-deterministic-v1')
})
