// Fixture MCP STDIO server for the STDIO transport tests.
//
// Speaks JSON-RPC 2.0 over newline-delimited stdin/stdout: handles initialize,
// tools/list and tools/call. Behaviour is switched with RAGAM_MCP_FIXTURE_*
// environment variables so the fail-closed paths (timeout, oversized output)
// can be exercised without a real server. This is a test fixture, never a
// provider and never described as one.

import { setTimeout as delay } from 'node:timers/promises'

const MODE = process.env.RAGAM_MCP_FIXTURE_MODE ?? 'ok'
const SLEEP_MS = Number(process.env.RAGAM_MCP_FIXTURE_SLEEP ?? 0)
const BIG = process.env.RAGAM_MCP_FIXTURE_BIG ?? '0'

const TOOLS = [
  { name: 'echo', description: 'Return the echoed arguments.', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
  { name: 'add', description: 'Add two numbers.', inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] } },
]

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n')
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let nl
  while ((nl = buffer.indexOf('\n')) !== -1) {
    const line = buffer.slice(0, nl)
    buffer = buffer.slice(nl + 1)
    const trimmed = line.trim()
    if (!trimmed) continue
    let message
    try { message = JSON.parse(trimmed) } catch { continue }
    handle(message)
  }
})

async function handle(message) {
  if (message.method === 'initialize') {
    send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fixture-mcp', version: '0.0.0' } } })
    return
  }
  if (message.method === 'notifications/initialized') return
  if (message.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: message.id, result: { tools: TOOLS } })
    return
  }
  if (message.method === 'tools/call') {
    if (MODE === 'sleep') { await delay(SLEEP_MS || 5000); }
    const name = message.params?.name
    const args = message.params?.arguments ?? {}
    if (MODE === 'big') {
      const huge = 'x'.repeat(Number(BIG) || 1_000_000)
      send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: huge }], isError: false } })
      return
    }
    if (name === 'echo') {
      send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: String(args.text ?? '') }], isError: false } })
      return
    }
    if (name === 'add') {
      const sum = Number(args.a) + Number(args.b)
      send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: String(sum) }], isError: false } })
      return
    }
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'unknown tool' } })
    return
  }
  if (message.id != null) send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'method not found' } })
}
