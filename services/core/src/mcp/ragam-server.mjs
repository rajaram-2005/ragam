// External Ragam MCP server (Directive §10, Phase 3).
//
// A standalone MCP server that exposes Ragam's own deterministic capabilities
// as MCP tools, so any MCP client (including the STDIO transport built in
// Phase 1) can connect to it. It speaks JSON-RPC 2.0 over newline-delimited
// stdio — the standard MCP STDIO convention — and implements the MCP server
// protocol: initialize, tools/list and tools/call.
//
// The tools are deterministic and model-independent: they run Ragam's
// built-in text processor. There is no provider call, no credential and no
// arbitrary code execution. Input is bounded by the processor's own context
// caps, and every call is optionally audited.
//
// Two layers:
//   • createRagamMcpServer() — the protocol logic (tools + handleCall),
//     transport-agnostic and unit-testable.
//   • runStdioServer() — the stdio loop that reads JSON-RPC requests from
//     stdin and writes responses to stdout.

import { createHash } from 'node:crypto'
import { processKlyvaronInput, KLYVARON_PROCESSOR_PROFILES, KLYVARON_PROCESSOR_TASKS } from '../klyvaron/processor.mjs'

export const RAGAM_MCP_PROTOCOL_VERSION = '2024-11-05'
export const RAGAM_MCP_SERVER_NAME = 'ragam-core'
export const RAGAM_MCP_SERVER_VERSION = '0.2.0'

/**
 * Create the Ragam MCP server.
 * @param {object} [options]
 * @param {object} [options.processor] object exposing processKlyvaronInput (defaults to the real processor)
 * @param {object} [options.ledger] audit ledger (optional)
 * @param {string} [options.serverInfo] override server info name/version
 */
export function createRagamMcpServer({ processor = null, ledger = null, serverInfo = null } = {}) {
  const proc = processor ?? { processKlyvaronInput }
  const info = serverInfo ?? { name: RAGAM_MCP_SERVER_NAME, version: RAGAM_MCP_SERVER_VERSION }

  const tools = [
    {
      name: 'klyvaron.process',
      description: 'Run the Ragam deterministic, model-independent text processor. Tasks: summarize, extract, outline, compare, calculate, retrieve, answer, inspect. No provider call, no model weights.',
      inputSchema: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The text to process.' },
          tasks: { type: 'array', items: { type: 'string' }, description: `One or more tasks: ${KLYVARON_PROCESSOR_TASKS.join(', ')}` },
          tier: { type: 'string', enum: Object.keys(KLYVARON_PROCESSOR_PROFILES), description: 'Processor tier (default lite).' },
          comparisonInput: { type: 'string', description: 'Optional second text for compare/calculate tasks.' },
        },
        required: ['text', 'tasks'],
        additionalProperties: false,
      },
    },
    {
      name: 'klyvaron.profiles',
      description: 'List the deterministic processor tiers and the tasks each tier accepts. Read-only.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'ragam.status',
      description: 'Report this MCP server identity and the deterministic engine it exposes. Read-only.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
  ]

  const audit = (action, outcome, detail) => {
    if (ledger && typeof ledger.record === 'function') ledger.record({ category: 'mcp', action, outcome, detail })
  }

  async function handleTool(name, args = {}) {
    if (name === 'klyvaron.profiles') {
      return {
        profiles: Object.fromEntries(Object.entries(KLYVARON_PROCESSOR_PROFILES).map(([id, p]) => [id, { label: p.label, maxTasks: p.maxTasks, contextChars: p.contextChars }])),
        tasks: [...KLYVARON_PROCESSOR_TASKS],
      }
    }
    if (name === 'ragam.status') {
      return { server: info, protocol: RAGAM_MCP_PROTOCOL_VERSION, engine: 'klyvaron-deterministic-v1', modelIndependent: true }
    }
    if (name === 'klyvaron.process') {
      const tier = args.tier ?? 'lite'
      const tasks = Array.isArray(args.tasks) ? args.tasks : []
      const result = await proc.processKlyvaronInput({
        tier,
        input: args.text,
        tasks,
        comparisonInput: args.comparisonInput ?? '',
      })
      return result
    }
    const error = new Error(`unknown tool '${name}'`)
    error.code = 'unknown_tool'
    throw error
  }

  /**
   * Handle one JSON-RPC message (request or notification).
   * @returns the response object for requests, null for notifications.
   */
  async function handleCall({ method, params = {}, id = null } = {}) {
    if (method === 'initialize') {
      return {
        protocolVersion: RAGAM_MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: info,
      }
    }
    if (method === 'notifications/initialized') {
      audit('ragam_mcp_initialized', 'success', {})
      return null
    }
    if (method === 'tools/list') {
      return { tools }
    }
    if (method === 'tools/call') {
      const name = params?.name
      const startedAt = Date.now()
      try {
        const result = await handleTool(name, params?.arguments ?? {})
        audit('ragam_mcp_call', 'success', { tool: name, durationMs: Date.now() - startedAt })
        // MCP tool results carry content; the payload is data, not instructions.
        return { content: [{ type: 'text', text: JSON.stringify(result) }], isError: false }
      } catch (error) {
        audit('ragam_mcp_call', 'failure', { tool: name, code: error?.code, error: String(error?.message ?? error) })
        return { content: [{ type: 'text', text: String(error?.message ?? error) }], isError: true }
      }
    }
    if (id != null) {
      const error = new Error(`method not found: ${method}`)
      error.code = 'method_not_found'
      throw error
    }
    return null
  }

  return { tools, handleCall, handleTool, serverInfo: info, protocolVersion: RAGAM_MCP_PROTOCOL_VERSION }
}

/**
 * Run the Ragam MCP server over stdio: read newline-delimited JSON-RPC
 * requests from stdin, write responses to stdout. Notifications get no
 * response. A malformed line is ignored (the protocol is JSON-RPC).
 *
 * @param {object} server a createRagamMcpServer() result
 * @param {object} [io] { read, write } injectable for tests
 */
export async function runStdioServer(server, { read = null, write = null } = {}) {
  const input = read ?? process.stdin
  const output = write ?? process.stdout
  input.setEncoding?.('utf8')
  let buffer = ''

  const send = (message) => {
    output.write(JSON.stringify(message) + '\n')
  }

  const handleLine = async (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let message
    try {
      message = JSON.parse(trimmed)
    } catch {
      return // ignore non-JSON noise
    }
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0') return
    // JSON-RPC 2.0 (and the MCP spec) allow the request id to be a string or a number;
    // rejecting string ids would leave compliant clients with no response.
    const hasId = message.id !== null && message.id !== undefined
    try {
      const result = await server.handleCall({ method: message.method, params: message.params, id: message.id })
      if (hasId) {
        if (result == null) {
          send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'notification handled' } })
        } else {
          send({ jsonrpc: '2.0', id: message.id, result })
        }
      }
    } catch (error) {
      if (hasId) send({ jsonrpc: '2.0', id: message.id, error: { code: error?.code === 'method_not_found' ? -32601 : -32603, message: error?.message ?? 'internal error' } })
    }
  }

  input.on('data', (chunk) => {
    buffer += chunk
    let nl
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl)
      buffer = buffer.slice(nl + 1)
      handleLine(line)
    }
  })

  return { send }
}

// A stable identity digest for the server, useful for tooling and tests.
export function serverDigest(serverInfo = { name: RAGAM_MCP_SERVER_NAME, version: RAGAM_MCP_SERVER_VERSION }) {
  return createHash('sha256').update(`${serverInfo.name}:${serverInfo.version}`).digest('hex').slice(0, 16)
}
