#!/usr/bin/env node
// External Ragam MCP server — STDIO entry point (Directive §10, Phase 3).
//
// Runs the Ragam MCP server over stdio so any MCP client can connect to it:
//   echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node scripts/ragam-mcp-server.mjs
//
// It exposes Ragam's deterministic, model-independent text processor as MCP
// tools. There is no provider call, no credential and no arbitrary code
// execution. The server speaks JSON-RPC 2.0 over newline-delimited stdio.

import { createRagamMcpServer, runStdioServer } from '../services/core/src/mcp/ragam-server.mjs'

const server = createRagamMcpServer()
runStdioServer(server)
