// MCP STDIO transport (Directive §10, MCP protocol).
//
// The MCP layer already accepts a generic `transport({method, params, ...})`
// function for `transport`-kind servers. This module supplies the concrete
// STDIO transport the product previously lacked: it spawns an operator-
// configured MCP server process and speaks JSON-RPC 2.0 over its
// newline-delimited stdin/stdout -- the standard MCP STDIO convention.
//
// Safety boundaries (Directive constraints):
//   • No shell. The command and args are spawned as an argv array, so a
//     configured value cannot become a shell injection.
//   • Isolated runtime. The server runs as a separate child process; its
//     code never executes inside Core, and Core never executes arbitrary
//     third-party code directly.
//   • Fail-closed. An empty/missing command, a spawn error, an oversized
//     response, a timeout or a cancelled signal all fail and the child is
//     killed rather than leaving a half-open pipe.
//   • Bounded. Response size and request timeout are hard caps; the child is
//     killed on close/error/timeout.
//   • Audited. Spawn, call and failure events are recorded in the shared
//     audit ledger.
//
// This is a client of an external, declared server. It is not a provider
// call and never carries a credential value.

import { spawn as nodeSpawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'

const DEFAULT_MAX_OUTPUT_BYTES = 256 * 1024
const DEFAULT_TIMEOUT_MS = 30_000
const MAX_LINE_BYTES = DEFAULT_MAX_OUTPUT_BYTES

export class StdioTransportError extends Error {
  constructor(message, { code = 'stdio_transport_error', serverId = null, method = null } = {}) {
    super(message)
    this.name = 'StdioTransportError'
    this.code = code
    this.serverId = serverId
    this.method = method
  }
}

/**
 * Create a STDIO transport bound to a child MCP server.
 *
 * @param {object} options
 * @param {string} options.command  executable to spawn (operator-configured)
 * @param {string[]} [options.args] argv after the command
 * @param {object} [options.env]    environment for the child (default: process.env)
 * @param {string} [options.cwd]    child working directory
 * @param {number} [options.timeoutMs] per-request timeout (default 30000)
 * @param {number} [options.maxOutputBytes] hard cap on a single response
 * @param {object} [options.ledger] audit ledger (record(category, action, ...))
 * @param {string} [options.serverId] server id used in audit events
 * @param {function} [options.spawn] injectable spawn (tests); defaults to node:spawn
 * @returns {{ transport: Function, start: Function, close: Function, pid: Function }}
 */
export function createStdioTransport({
  command,
  args = [],
  env = null,
  cwd = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  ledger = null,
  serverId = null,
  spawn = null,
} = {}) {
  const spawnFn = spawn ?? nodeSpawn
  if (!command || typeof command !== 'string') {
    throw new StdioTransportError('stdio transport requires a command string', { code: 'missing_command', serverId })
  }
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
    throw new StdioTransportError('stdio transport args must be an array of strings', { code: 'invalid_args', serverId })
  }
  const cap = Math.max(1, Math.min(10 * 1024 * 1024, Number(maxOutputBytes) || DEFAULT_MAX_OUTPUT_BYTES))
  const timeout = Math.max(1, Number(timeoutMs) || DEFAULT_TIMEOUT_MS)

  let child = null
  let started = false
  let closed = false
  let nextId = 1
  /** @type {Map<number, {resolve: Function, reject: Function, timer: Function, method: string}>} */
  const pending = new Map()
  let stdoutBuffer = ''
  let stderrTail = ''

  const audit = (action, outcome, detail) => {
    if (ledger && typeof ledger.record === 'function') {
      ledger.record({ category: 'mcp', action, outcome, subject: serverId, detail })
    }
  }

  function fail(message, code, method = null) {
    throw new StdioTransportError(message, { code, serverId, method })
  }

  function start() {
    if (closed) fail('stdio transport is closed', 'closed')
    if (started) return child
    started = true
    child = spawnFn(command, args, {
      cwd: cwd ?? undefined,
      env: env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    audit('stdio_spawn', 'success', { command, args: args.length })

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => onStdout(chunk))

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk).slice(-4000)
    })

    child.on('error', (error) => {
      const message = `stdio server '${command}' failed to start: ${error.message}`
      for (const [id, entry] of pending) {
        clearTimeout(entry.timer)
        entry.reject(new StdioTransportError(message, { code: 'spawn_error', serverId, method: entry.method }))
        pending.delete(id)
      }
      audit('stdio_spawn', 'failure', { command, error: error.message })
    })

    child.on('close', (code, signal) => {
      for (const [id, entry] of pending) {
        clearTimeout(entry.timer)
        entry.reject(new StdioTransportError(`stdio server '${command}' closed before responding (code=${code}, signal=${signal})`, {
          code: 'server_closed', serverId, method: entry.method,
        }))
        pending.delete(id)
      }
      if (started) {
        audit('stdio_close', code === 0 ? 'success' : 'failure', { command, code, signal })
        started = false
      }
    })
    return child
  }

  function onStdout(chunk) {
    stdoutBuffer += chunk
    // A single MCP message must fit the cap; a runaway server is killed, not
    // allowed to grow the buffer forever.
    if (stdoutBuffer.length > cap * 2) {
      kill('oversized_output')
      return
    }
    let newline
    while ((newline = stdoutBuffer.indexOf('\n')) !== -1) {
      const line = stdoutBuffer.slice(0, newline)
      stdoutBuffer = stdoutBuffer.slice(newline + 1)
      const trimmed = line.trim()
      if (!trimmed) continue
      if (trimmed.length > MAX_LINE_BYTES) {
        kill('oversized_line')
        return
      }
      let message
      try {
        message = JSON.parse(trimmed)
      } catch {
        // Ignore non-JSON noise on stdout; the MCP server protocol is JSON-RPC.
        continue
      }
      handleMessage(message)
    }
  }

  function handleMessage(message) {
    if (!message || typeof message !== 'object') return
    if (message.id == null || typeof message.id !== 'number') return // notifications have no id
    const entry = pending.get(message.id)
    if (!entry) return
    clearTimeout(entry.timer)
    pending.delete(message.id)
    if (message.error) {
      entry.reject(new StdioTransportError(`stdio server error: ${message.error.message ?? 'unknown'}`, {
        code: message.error.code ?? 'remote_error', serverId, method: entry.method,
      }))
      return
    }
    entry.resolve(message.result)
  }

  function send(method, params, { expectReply = true } = {}) {
    if (closed) fail('stdio transport is closed', 'closed', method)
    if (!started || !child || child.exitCode != null) start()
    if (!child || child.exitCode != null) fail('stdio server is not running', 'not_running', method)
    const id = expectReply ? nextId++ : null
    const payload = { jsonrpc: '2.0', method, ...(params ? { params } : {}) }
    if (id != null) payload.id = id
    const text = JSON.stringify(payload) + '\n'
    try {
      child.stdin.write(text)
    } catch (error) {
      fail(`stdio server '${command}' refused input: ${error.message}`, 'write_error', method)
    }
    if (!expectReply) return Promise.resolve(null)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        kill('timeout')
        reject(new StdioTransportError(`stdio call '${method}' exceeded ${timeout}ms`, { code: 'timeout', serverId, method }))
      }, timeout)
      pending.set(id, { resolve, reject, timer, method })
    })
  }

  function kill(reason) {
    if (child && child.exitCode == null && child.signalCode == null) {
      try {
        child.kill('SIGKILL')
      } catch {
        /* already gone */
      }
      audit('stdio_kill', 'failure', { command, reason })
    }
  }

  /** The transport contract consumed by McpRegistry.callTool. */
  async function transport({ method, params, callId = null, signal = null } = {}) {
    if (signal && signal.aborted) fail('stdio call was cancelled before it started', 'cancelled', method)
    if (signal) {
      const onAbort = () => {
        const entry = [...pending.values()].find((e) => e.method === method)
        if (entry) {
          clearTimeout(entry.timer)
          kill('cancelled')
          entry.reject(new StdioTransportError(`stdio call '${method}' was cancelled`, { code: 'cancelled', serverId, method }))
        }
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    try {
      const result = await send(method, params)
      audit('stdio_call', 'success', { method, callId })
      return result
    } catch (error) {
      audit('stdio_call', 'failure', { method, callId, code: error?.code, error: String(error?.message ?? error) })
      throw error
    }
  }

  async function ensureInitialized() {
    if (!started) start()
    // The MCP handshake: initialize, then the initialized notification. A server
    // that cannot complete it is not a usable MCP server and fails closed.
    const result = await send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'ragam-core', version: '0.2.0' },
    })
    if (!result || typeof result !== 'object') fail('stdio server returned an invalid initialize result', 'bad_initialize')
    await send('notifications/initialized', null, { expectReply: false })
    return result
  }

  async function close() {
    closed = true
    started = false
    if (!child) return
    const target = child
    // Destroy the parent's pipe handles so the event loop can drain even if the
    // child is mid-write, then make sure the process is gone.
    for (const stream of [target.stdin, target.stdout, target.stderr]) {
      try { stream?.destroy() } catch { /* already gone */ }
    }
    if (target.exitCode == null && target.signalCode == null) {
      try { target.kill('SIGKILL') } catch { /* already gone */ }
    }
    // Wait for reaping so no handle keeps the runner alive; bounded so a
    // stuck child cannot hang the process forever.
    await new Promise((resolve) => {
      if (target.exitCode != null || target.signalCode != null) return resolve()
      const timer = setTimeout(resolve, 1000)
      target.once('close', () => { clearTimeout(timer); resolve() })
    })
  }

  function pid() {
    return child?.pid ?? null
  }

  return { transport, start, ensureInitialized, close, pid }
}
