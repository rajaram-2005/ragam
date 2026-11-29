// Declared plugin marketplace catalog (Directive §11, Phase 2).
//
// A small, committed catalog of plugin offerings the product ships with. Each
// offer is a validated manifest plus a source. These are *declared* plugins:
//   • hosted offers are installed by registering their manifest; the host binds
//     any local_tool implementation in code (the same way the built-ins are),
//   • remote offers are connected through the reviewed ragam-plugin/1 protocol
//     and are never executed inside Core.
//
// No executable code lives here, and nothing here is downloaded at runtime. The
// catalog is the marketplace's source of truth for what is available.

import { PROTOCOLS, SCOPES } from './manifest.mjs'

/** A hosted, read-only repository inspector (manifest only; host binds the handler). */
const repositoryInspector = {
  manifest: {
    id: 'ragam.repository-inspector',
    name: 'Repository Inspector',
    version: '1.0.0',
    protocol: PROTOCOLS.LOCAL_TOOL,
    description: 'Read-only repository metadata: file counts, language mix and a short summary.',
    author: 'Ragam',
    license: 'MIT',
    scopes: [SCOPES.FS_READ],
    capabilities: [
      {
        name: 'summarize',
        description: 'Summarise a repository path.',
        inputSchema: { type: 'object', properties: { path: { type: 'string', minLength: 1 } }, required: ['path'], additionalProperties: false },
        outputSchema: { type: 'object', properties: { files: { type: 'integer' }, summary: { type: 'string' } }, required: ['files', 'summary'] },
        requiredScopes: [SCOPES.FS_READ],
        readOnly: true,
      },
    ],
  },
  source: { kind: 'declared', package: 'ragam/repository-inspector' },
  hosted: true,
}

/** A hosted, read-only knowledge reader (manifest only). */
const knowledgeReader = {
  manifest: {
    id: 'ragam.knowledge-reader',
    name: 'Knowledge Reader',
    version: '1.1.0',
    protocol: PROTOCOLS.LOCAL_TOOL,
    description: 'Read-only retrieval from the local knowledge base.',
    author: 'Ragam',
    license: 'MIT',
    scopes: [SCOPES.KNOWLEDGE_READ],
    capabilities: [
      {
        name: 'search',
        description: 'Search the local knowledge base.',
        inputSchema: { type: 'object', properties: { query: { type: 'string', minLength: 1 } }, required: ['query'], additionalProperties: false },
        outputSchema: { type: 'object', properties: { results: { type: 'array' } }, required: ['results'] },
        requiredScopes: [SCOPES.KNOWLEDGE_READ],
        readOnly: true,
      },
    ],
  },
  source: { kind: 'declared', package: 'ragam/knowledge-reader' },
  hosted: true,
}

/** A hosted, read-only text tool with no elevated scopes (installs on any host). */
const textTools = {
  manifest: {
    id: 'ragam.text-tools',
    name: 'Text Tools',
    version: '1.0.0',
    protocol: PROTOCOLS.LOCAL_TOOL,
    description: 'Read-only local text utilities: word and character counts.',
    author: 'Ragam',
    license: 'MIT',
    scopes: [],
    capabilities: [
      {
        name: 'count',
        description: 'Count words and characters in supplied text.',
        inputSchema: { type: 'object', properties: { text: { type: 'string', minLength: 1 } }, required: ['text'], additionalProperties: false },
        outputSchema: { type: 'object', properties: { words: { type: 'integer' }, characters: { type: 'integer' } }, required: ['words', 'characters'] },
        readOnly: true,
      },
    ],
  },
  source: { kind: 'declared', package: 'ragam/text-tools' },
  hosted: true,
}

/** A remote (connectable) HTTP plugin server — never executed in Core. */
const remoteOps = {
  manifest: {
    id: 'partner.ops-console',
    name: 'Partner Ops Console',
    version: '2.0.0',
    protocol: PROTOCOLS.HTTP_API,
    endpoint: 'https://example.invalid/ops',
    description: 'A remote operations console. Connect it through the reviewed ragam-plugin/1 protocol.',
    scopes: [SCOPES.EXTERNAL_SERVICE],
    capabilities: [
      {
        name: 'status',
        description: 'Read the remote console status.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        requiredScopes: [SCOPES.EXTERNAL_SERVICE],
        readOnly: true,
      },
    ],
  },
  source: { kind: 'remote', endpoint: 'https://example.invalid/ops' },
  hosted: false,
}

/** The committed marketplace catalog. */
export const DEFAULT_MARKETPLACE_OFFERS = Object.freeze([
  repositoryInspector,
  knowledgeReader,
  textTools,
  remoteOps,
])
