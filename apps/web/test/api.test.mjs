// API client tests.
//
// Two things are worth testing here, and neither is obvious from reading the code:
//
//   1. Every request goes to a RELATIVE path. The browser is not the sandbox, so an
//      absolute http://127.0.0.1:8790 would resolve against the user's own machine
//      and fail behind a preview proxy. The fake fetch records the exact URL string
//      handed to it and the tests assert it never contains a host.
//   2. The paths the client produces still exist on the server. A renamed route
//      fails silently in a UI (everything becomes a red "request failed" box), so
//      the route table is pinned against the real router source in
//      services/core/src/app.mjs. If the server drops or renames a route, this file
//      fails — which is the point.
//
// Error normalisation matters too: the UI distinguishes "no model installed" from
// "backend unreachable" only because ApiError carries the server's own code.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { api, ApiError, streamChat } from '../src/api.js'

const here = dirname(fileURLToPath(import.meta.url))
const APP_MJS = join(here, '..', '..', '..', 'services', 'core', 'src', 'app.mjs')
// The ACTIVE product. `npm run core` boots online/app.mjs, not the legacy app.mjs above,
// so a client path can be pinned to a router that is no longer the one being served --
// which is a green test and a red UI. Both are checked: the legacy table for the routes
// the retained components use, and the online table for every route this product serves.
const ONLINE_APP_MJS = join(here, '..', '..', '..', 'services', 'core', 'src', 'online', 'app.mjs')
const ONLINE_CONTEXT_MJS = join(here, '..', '..', '..', 'services', 'core', 'src', 'online', 'context-routes.mjs')
const WEB_SRC = join(here, '..', 'src')

/** A minimal Response stand-in: the client only uses ok/status/text/body. */
function fakeResponse({ ok = true, status = 200, body = {}, raw = null } = {}) {
  const text = raw ?? JSON.stringify(body)
  return { ok, status, text: async () => text }
}

/** A fake SSE stream, chunked so frame-splitting across reads is exercised. */
function fakeStream(frames, { chunkEvery = 1 } = {}) {
  const encoded = frames.map((frame) => new TextEncoder().encode(frame))
  // Re-slice into chunks that deliberately split frames mid-way.
  const joined = frames.join('')
  const bytes = new TextEncoder().encode(joined)
  const size = Math.max(1, Math.ceil(bytes.length / Math.max(1, chunkEvery)))
  const chunks = []
  for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.subarray(i, i + size))
  let index = 0
  return {
    ok: true,
    status: 200,
    body: new ReadableStream({
      pull(controller) {
        if (index >= chunks.length) controller.close()
        else controller.enqueue(chunks[index++])
      },
    }),
    text: async () => '',
    _encoded: encoded,
  }
}

/** Install a recording fetch and return the log plus a restore function. */
function installFetch(responder) {
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ?? null, headers: init?.headers ?? {}, signal: init?.signal })
    return responder(calls[calls.length - 1])
  }
  return { calls, restore: () => { globalThis.fetch = original } }
}

// ---------------------------------------------------------------------------
// Relative paths only
// ---------------------------------------------------------------------------

test('every API call uses a relative path, never an absolute host', async () => {
  const { calls, restore } = installFetch(() => fakeResponse({ body: { ok: true, models: [], plugins: [], servers: [], tools: [], resources: [], prompts: [], jobs: [], tasks: [], documents: [], events: [] } }))
  try {
    const samples = [
      () => api.health(), () => api.ready(), () => api.config(), () => api.hardware(),
      () => api.orchestrationPlan({}), () => api.orchestrationExecute({}),
      () => api.models(), () => api.models(true), () => api.probeModels(), () => api.events(), () => api.audit(10),
      () => api.chat({ prompt: 'hi' }), () => api.knowledgeSearch({ query: 'q' }),
      () => api.knowledgeIngest({ title: 't', text: 'x' }), () => api.knowledgeStats(),
      () => api.knowledgeDocuments(), () => api.knowledgeReindex(),
      () => api.tasks(5), () => api.task('abc'), () => api.createTask({ prompt: 'p' }),
      () => api.pauseTask('abc', 'r'), () => api.resumeTask('abc'), () => api.cancelTask('abc', 'r'),
      () => api.approveTask('abc', { approvals: [] }),
      () => api.generateImage({ prompt: 'p' }), () => api.imageJobs(5),
      () => api.generateVideo({ prompt: 'p' }), () => api.videoJobs(5),
      () => api.mediaJobs(5), () => api.cancelMediaJob('job-1'),
      () => api.plugins(), () => api.plugins('enabled'), () => api.pluginCapabilities(),
      () => api.validateManifest({ manifest: {} }), () => api.installPlugin({ manifest: {} }),
      () => api.pluginPreflight('p', 'c'), () => api.pluginInvoke('p', 'c', { a: 1 }),
      () => api.setPluginState('p', 'enable'),
      () => api.mcpServers(), () => api.mcpTools({ server: 's' }), () => api.mcpResources(),
      () => api.mcpPrompts(), () => api.mcpPreflight('s', 't'), () => api.mcpCall('s', 't', { a: 1 }),
      () => api.mcpToggle('s', true),
    ]
    for (const call of samples) await call()

    assert.ok(calls.length >= samples.length, `expected at least ${samples.length} calls, recorded ${calls.length}`)
    for (const call of calls) {
      assert.ok(call.url.startsWith('/api/'), `request went to a non-relative URL: ${call.url}`)
      assert.ok(!/^https?:\/\//.test(call.url), `request contained an absolute host: ${call.url}`)
      assert.ok(!call.url.includes('localhost') && !call.url.includes('127.0.0.1'), `request leaked a loopback host: ${call.url}`)
    }
  } finally {
    restore()
  }
})

test('the artifact URL is relative so an <img>/<video> tag resolves through the proxy', () => {
  const url = api.artifactUrl('job-123')
  assert.equal(url, '/api/image/jobs/job-123/content')
  assert.ok(!url.includes('localhost'))
})

test('path parameters are percent-encoded', async () => {
  const { calls, restore } = installFetch(() => fakeResponse({ body: {} }))
  try {
    await api.task('a b/c?d')
    await api.session('saved/a b?c')
    assert.ok(calls[0].url.includes('a%20b'), `expected an encoded space, got ${calls[0].url}`)
    assert.ok(!calls[0].url.includes('?d'), 'a query string in an id must not become a real query string')
    assert.equal(calls[1].url, '/api/sessions/saved%2Fa%20b%3Fc', 'saved session IDs stay within one relative route segment')
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// Error normalisation
// ---------------------------------------------------------------------------

test('a server error envelope becomes an ApiError carrying code, limitation and route', async () => {
  const { restore } = installFetch(() =>
    fakeResponse({
      ok: false,
      status: 503,
      body: {
        error: 'no_model_available',
        message: 'no model can satisfy this request',
        limitation: 'no local chat model is installed',
        route: { explanation: 'all candidates rejected', rejected: [{ id: 'ollama:x', reason: 'not installed' }] },
      },
    }),
  )
  try {
    await assert.rejects(api.chat({ prompt: 'hi' }), (error) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.status, 503)
      assert.equal(error.code, 'no_model_available')
      assert.equal(error.message, 'no model can satisfy this request')
      assert.equal(error.limitation, 'no local chat model is installed')
      assert.equal(error.route.explanation, 'all candidates rejected')
      assert.equal(error.unavailable, true, 'the UI renders this as a capability gap, not a crash')
      return true
    })
  } finally {
    restore()
  }
})

test('a non-JSON error body still produces a usable ApiError', async () => {
  // A 500 with an HTML body is a real server fault: keep the status in the message.
  const { restore } = installFetch(() => fakeResponse({ ok: false, status: 500, raw: '<html>server error</html>' }))
  try {
    await assert.rejects(api.health(), (error) => {
      assert.equal(error.status, 500)
      assert.equal(error.code, 'http_error')
      assert.match(error.message, /HTTP 500/)
      return true
    })
  } finally {
    restore()
  }
})

test('a gateway error from a stopped core service says so, instead of showing the status code', async () => {
  // This is what a dev server or reverse proxy returns when the process behind
  // it is not listening. The user used to be shown "request failed with HTTP 502".
  for (const status of [502, 503, 504]) {
    const { restore } = installFetch(() => fakeResponse({ ok: false, status, raw: '<html>bad gateway</html>' }))
    try {
      await assert.rejects(api.auth(), (error) => {
        assert.equal(error.status, status)
        assert.equal(error.code, 'core_unreachable')
        assert.equal(error.unreachable, true)
        assert.equal(error.unavailable, false, 'a stopped service is not a missing capability')
        assert.match(error.message, /Ragam Core is not running/)
        assert.doesNotMatch(error.message, /HTTP \d/, 'the status code is not the useful fact here')
        return true
      })
    } finally {
      restore()
    }
  }
})

test('an unreachable backend is reported as network_error, not as a server fault', async () => {
  const { restore } = installFetch(() => {
    throw new TypeError('fetch failed')
  })
  try {
    await assert.rejects(api.ready(), (error) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.code, 'network_error')
      assert.equal(error.status, 0)
      assert.equal(error.unreachable, true)
      assert.match(error.message, /Ragam Core is not running/)
      assert.match(error.detail, /cannot reach the core service/, 'the technical cause is kept, just not shown first')
      assert.equal(error.unavailable, false, 'unreachable is not the same as unavailable')
      return true
    })
  } finally {
    restore()
  }
})

test('an aborted request propagates the AbortError unchanged', async () => {
  const { restore } = installFetch(() => {
    const error = new Error('aborted')
    error.name = 'AbortError'
    throw error
  })
  try {
    await assert.rejects(api.chat({ prompt: 'hi' }), (error) => {
      assert.equal(error.name, 'AbortError')
      assert.ok(!(error instanceof ApiError), 'a user cancellation must not be dressed up as an API failure')
      return true
    })
  } finally {
    restore()
  }
})

test('unavailable codes are exactly the ones the UI treats as capability gaps', () => {
  const unavailable = ['no_model_available', 'capability_unavailable', 'offline_capability_unavailable', 'needs_hardware', 'not_implemented']
  for (const code of unavailable) {
    assert.equal(new ApiError('x', { code }).unavailable, true, `${code} should read as a capability gap`)
  }
  for (const code of ['network_error', 'http_error', 'invalid_request', 'approval_required', 'plugin_permission_denied', 'unknown_task']) {
    assert.equal(new ApiError('x', { code }).unavailable, false, `${code} is a failure, not a missing capability`)
  }
})

test('POST bodies are JSON-serialised and GET requests send no body', async () => {
  const { calls, restore } = installFetch(() => fakeResponse({ body: {} }))
  try {
    await api.chat({ prompt: 'hi', temperature: 0.5 })
    await api.hardware()
    assert.equal(calls[0].method, 'POST')
    assert.deepEqual(JSON.parse(calls[0].body), { prompt: 'hi', temperature: 0.5 })
    assert.equal(calls[0].headers['content-type'], 'application/json')
    assert.equal(calls[1].method, 'GET')
    assert.equal(calls[1].body, null, 'a GET must not carry a body')
    assert.deepEqual(calls[1].headers, {})
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// SSE streaming
// ---------------------------------------------------------------------------

test('streamChat parses frames split across network chunks', async () => {
  const frames = [
    'event: delta\ndata: {"text":"The "}\n\n',
    'event: delta\ndata: {"text":"coolant "}\n\n',
    'event: redaction\ndata: {"findings":[{"kind":"api_key"}]}\n\n',
    'event: done\ndata: {"text":"The coolant loop is nominal.","modelId":"ollama:tiny:latest","sentExternally":false,"classification":"internal","durationMs":12,"grounding":{"method":"bm25","hasEvidence":false,"evidenceCount":0,"citations":[]}}\n\n',
  ]
  const { restore } = installFetch(() => fakeStream(frames, { chunkEvery: 12 }))
  const seen = []
  try {
    await streamChat({ prompt: 'hi', stream: true }, { onEvent: (event) => seen.push(event) })
    assert.deepEqual(seen.map((event) => event.name), ['delta', 'delta', 'redaction', 'done'])
    assert.equal(seen[0].data.text, 'The ')
    assert.equal(seen[1].data.text, 'coolant ')
    assert.equal(seen[2].data.findings.length, 1, 'a redaction frame is surfaced, not swallowed')
    assert.equal(seen[3].data.modelId, 'ollama:tiny:latest')
    assert.equal(seen[3].data.sentExternally, false)
    assert.equal(seen[3].data.grounding.hasEvidence, false)
  } finally {
    restore()
  }
})

test('streamChat surfaces an in-stream error frame', async () => {
  const frames = [
    'event: delta\ndata: {"text":"partial "}\n\n',
    'event: error\ndata: {"message":"the provider stopped mid-stream","error":"provider_error","status":502}\n\n',
  ]
  const { restore } = installFetch(() => fakeStream(frames, { chunkEvery: 3 }))
  const seen = []
  try {
    await assert.rejects(streamChat({ prompt: 'hi' }, { onEvent: (event) => seen.push(event) }), { code: 'provider_error' })
    assert.equal(seen.at(-1).name, 'error')
    assert.equal(seen.at(-1).data.error, 'provider_error')
    assert.equal(seen.at(-1).data.status, 502)
  } finally {
    restore()
  }
})

test('a stream that fails before it starts becomes an ApiError with the server code', async () => {
  const { restore } = installFetch(() =>
    fakeResponse({
      ok: false,
      status: 503,
      body: { error: 'no_model_available', message: 'no model can satisfy this request', limitation: 'nothing installed' },
    }),
  )
  try {
    await assert.rejects(streamChat({ prompt: 'hi' }, { onEvent: () => {} }), (error) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.code, 'no_model_available')
      assert.equal(error.limitation, 'nothing installed')
      assert.equal(error.unavailable, true)
      return true
    })
  } finally {
    restore()
  }
})

test('a malformed Chat event fails closed instead of becoming assistant text', async () => {
  const frames = ['event: delta\ndata: {not json}\n\n', 'event: done\ndata: {}\n\n']
  const { restore } = installFetch(() => fakeStream(frames, { chunkEvery: 2 }))
  const seen = []
  try {
    await assert.rejects(streamChat({ prompt: 'hi' }, { onEvent: (event) => seen.push(event) }), { code: 'stream_invalid' })
    assert.equal(seen.length, 0)
  } finally {
    restore()
  }
})

// ---------------------------------------------------------------------------
// The route contract, pinned against the real server source
// ---------------------------------------------------------------------------

/**
 * Literal routes the client depends on. Each must appear verbatim in the core
 * router; each must also be reachable from services/core's public HTTP surface.
 */
const REQUIRED_ROUTES = [
  '/api/health', '/api/ready', '/api/config', '/api/hardware', '/api/events', '/api/audit',
  '/api/models', '/api/models/probe',
  '/api/chat', '/api/chat/stream', '/api/tasks',
  '/api/image/generate', '/api/image/jobs', '/api/video/generate', '/api/video/jobs',
  '/api/knowledge/ingest', '/api/knowledge/search', '/api/knowledge/reindex', '/api/knowledge/stats', '/api/knowledge/documents',
  '/api/plugins', '/api/plugins/capabilities', '/api/plugins/install', '/api/plugins/validate',
  '/api/mcp/servers', '/api/mcp/tools', '/api/mcp/resources', '/api/mcp/prompts', '/api/mcp/preflight', '/api/mcp/call',
]

test('every route the client calls still exists in the core router', () => {
  const source = readFileSync(APP_MJS, 'utf8')
  const missing = REQUIRED_ROUTES.filter((route) => !source.includes(`'${route}'`))
  assert.deepEqual(missing, [], `the core router no longer mentions: ${missing.join(', ')}`)
})

test('parameterised routes are handled by the core router', () => {
  const source = readFileSync(APP_MJS, 'utf8')
  // These are matched on path segments rather than literals, so assert the segment
  // logic is present instead of a literal string.
  for (const fragment of [
    "segments[1] === 'tasks'",
    "segments[1] === 'plugins'",
    "segments[1] === 'mcp'",
    "segments[1] === 'media' && segments[2] === 'artifact'",
    "segments[4] === 'cancel'",
  ]) {
    assert.ok(source.includes(fragment), `the core router no longer handles ${fragment}`)
  }
})

test('no client path escapes the documented route table', async () => {
  const { calls, restore } = installFetch(() => fakeResponse({ body: { models: [], plugins: [], servers: [], tools: [], resources: [], prompts: [], jobs: [], tasks: [], documents: [], events: [] } }))
  try {
    await Promise.allSettled([
      api.health(), api.ready(), api.config(), api.hardware(), api.events(), api.audit(5),
      api.models(), api.probeModels(), api.chat({ prompt: 'x' }),
      api.tasks(3), api.task('id-1'), api.createTask({ prompt: 'x' }),
      api.pauseTask('id-1'), api.resumeTask('id-1'), api.cancelTask('id-1'), api.approveTask('id-1', {}),
      api.generateImage({ prompt: 'x' }), api.imageJobs(3), api.generateVideo({ prompt: 'x' }), api.videoJobs(3),
      api.mediaJobs(3), api.cancelMediaJob('job-1'),
      api.knowledgeIngest({ title: 't', text: 'x' }), api.knowledgeSearch({ query: 'q' }),
      api.knowledgeReindex(), api.knowledgeStats(), api.knowledgeDocuments(),
      api.plugins(), api.pluginCapabilities(), api.validateManifest({}), api.installPlugin({}),
      api.pluginPreflight('p', 'c'), api.pluginInvoke('p', 'c', {}), api.setPluginState('p', 'disable'),
      api.mcpServers(), api.mcpTools(), api.mcpResources(), api.mcpPrompts(),
      api.mcpPreflight('s', 't'), api.mcpCall('s', 't', {}), api.mcpToggle('s', false),
    ])

    // Normalise: drop query strings, collapse ids to :id. The action-bearing rules
    // run first and name their actions explicitly, so fixed sub-paths such as
    // /api/plugins/capabilities are never mistaken for /api/plugins/:id.
    const RULES = [
      [/^\/api\/tasks\/[^/]+\/(pause|resume|cancel|approve)$/, '/api/tasks/:id/:action'],
      [/^\/api\/tasks\/[^/]+$/, '/api/tasks/:id'],
      [/^\/api\/plugins\/[^/]+\/(enable|disable|uninstall|preflight|invoke)$/, '/api/plugins/:id/:action'],
      [/^\/api\/media\/jobs\/[^/]+\/cancel$/, '/api/media/jobs/:id/cancel'],
      [/^\/api\/mcp\/servers\/[^/]+\/toggle$/, '/api/mcp/servers/:id/toggle'],
    ]
    const normalise = (url) => {
      const path = url.split('?')[0]
      for (const [pattern, replacement] of RULES) if (pattern.test(path)) return replacement
      return path
    }
    const seen = new Set(calls.map((call) => normalise(call.url)))

    const allowed = new Set([
      ...REQUIRED_ROUTES,
      '/api/tasks/:id', '/api/tasks/:id/:action',
      '/api/plugins/:id/:action',
      '/api/media/jobs', '/api/media/jobs/:id/cancel', '/api/media/artifact/:id',
      '/api/mcp/servers/:id/toggle',
    ])
    const unknown = [...seen].filter((path) => !allowed.has(path))
    assert.deepEqual(unknown, [], `the client called routes the server does not document: ${unknown.join(', ')}`)
  } finally {
    restore()
  }
})

test('a truncated SSE body is not success and releases its reader', async () => {
  const response = fakeStream(['event: delta\ndata: {"text":"partial"}\n\n'])
  const { restore } = installFetch(() => response)
  const seen = []
  try {
    await assert.rejects(streamChat({ prompt: 'keep this draft' }, { onEvent: (event) => seen.push(event) }), { code: 'stream_interrupted' })
    assert.equal(seen[0].data.text, 'partial')
    assert.equal(response.body.locked, false)
  } finally { restore() }
})

test('an abandoned SSE consumer cancels the body and releases its reader', async () => {
  let cancelled = 0
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"partial"}\n\n')) },
    cancel() { cancelled += 1 },
  })
  const { restore } = installFetch(() => ({ ok: true, body }))
  try {
    await assert.rejects(streamChat({ prompt: 'hi' }, { onEvent() { throw new Error('view unmounted') } }), /view unmounted/)
    assert.equal(cancelled, 1)
    assert.equal(body.locked, false)
  } finally { restore() }
})

test('AbortSignal reaches streaming reads; cancellation releases the reader without a done event', async () => {
  const controller = new AbortController()
  let responseBody
  const { calls, restore } = installFetch(({ signal }) => {
    responseBody = new ReadableStream({
      start(stream) {
        signal.addEventListener('abort', () => stream.error(new DOMException('stopped', 'AbortError')), { once: true })
        stream.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"partial"}\n\n'))
      },
    })
    return { ok: true, body: responseBody }
  })
  const seen = []
  try {
    await assert.rejects(streamChat({ prompt: 'hi' }, { signal: controller.signal, onEvent: (event) => { seen.push(event.name); controller.abort() } }), { name: 'AbortError' })
    assert.equal(calls[0].signal, controller.signal)
    assert.deepEqual(seen, ['delta'])
    assert.equal(responseBody.locked, false)
  } finally { restore() }
})

test('ordinary chat and lazy session creation accept the same cancellation signal', async () => {
  const controller = new AbortController()
  const { calls, restore } = installFetch(() => fakeResponse({ body: {} }))
  try {
    await api.startSession(null, { signal: controller.signal })
    await api.chat({ prompt: 'hi' }, { signal: controller.signal })
    assert.ok(calls.every((call) => call.signal === controller.signal))
  } finally { restore() }
})

test('catalog search stays on Core and metadata refresh consent is explicit', async () => {
  const { calls, restore } = installFetch(() => fakeResponse({ body: {} }))
  try {
    await api.modelCatalog('private search & model')
    await api.refreshCatalog('gateway')
    await api.refreshCatalog('gateway', true)
    assert.equal(calls[0].url, '/api/models/catalog?q=private%20search%20%26%20model')
    assert.deepEqual(JSON.parse(calls[1].body), { sourceId: 'gateway', authorizeNetwork: false })
    assert.deepEqual(JSON.parse(calls[2].body), { sourceId: 'gateway', authorizeNetwork: true })
    assert.ok(calls.every((call) => call.url.startsWith('/api/models/catalog')))
  } finally { restore() }
})

// ---------------------------------------------------------------------------
// The active online router serves what the UI calls
// ---------------------------------------------------------------------------

/** Every `.js`/`.jsx` file under src/, so "what the UI calls" is read, not remembered. */
function walkSource(dir = WEB_SRC) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkSource(full))
    else if (/\.(jsx?)$/.test(entry.name)) out.push(full)
  }
  return out
}

/**
 * The static pathname a client definition requests.
 *
 * The definitions are template literals, so this is not a substring: `${id}` becomes a
 * path separator (keeping the static segments on both sides of it), an interpolation that
 * the capture cut short is dropped, the query string goes, and doubled separators
 * collapse. `/api/memory/candidates/${id}/decide` therefore checks the `decide` rule
 * rather than degenerating into `/api/memory`.
 */
function staticPath(raw) {
  return raw
    .replace(/\$\{[^{}]*\}/g, '/')
    .replace(/\$\{[^}]*$/, '')
    .split('?')[0]
    .replace(/\/+/g, '/')
    .replace(/\/$/, '')
}

/** method name -> the /api path it requests, read out of the client's own definitions. */
function clientPaths() {
  const lines = readFileSync(join(WEB_SRC, 'api.js'), 'utf8').split('\n')
  const starts = []
  lines.forEach((line, index) => {
    const match = /^  ([A-Za-z][\w]*):/.exec(line)
    if (match) starts.push({ name: match[1], index })
  })
  const paths = new Map()
  starts.forEach((start, position) => {
    const end = position + 1 < starts.length ? starts[position + 1].index : lines.length
    const block = lines.slice(start.index, end).join('\n')
    // Up to the next quote or backtick: a nested template inside `${}` ends the capture
    // early, which `staticPath` handles rather than the regex trying to parse JavaScript.
    const match = /(['`])(\/api\/[^'`]*)/.exec(block)
    if (match) paths.set(start.name, staticPath(match[2]))
  })
  return paths
}

/**
 * Is this path served by the online router?
 *
 * Literally, or by the segment rules the router actually uses: `/api/memory/search` is
 * not a string anywhere in the router, it is `segments[1] === 'memory'` plus
 * `segments[2] === 'search'`. Asserting only literals reported those as missing, which
 * is a claim about the mechanism rather than about the surface.
 */
function servedByOnlineRouter(path, router) {
  const parts = staticPath(path).split('/').filter(Boolean)
  if (parts[0] !== 'api' || parts.length < 2) return false
  const literal = `/${parts.join('/')}`
  if (!literal.includes('${') && router.includes(`'${literal}'`)) return true
  // The provider connection family is matched by one pattern rather than by literals, because the
  // ids are the catalogue plus named custom endpoints. The router declares the prefix it serves,
  // and the id shape is asserted by the core's own tests.
  if (parts[1] === 'providers' && router.includes("'/api/providers/'")) return true
  // OAuth, Entra SSO and GitHub App identities are owner-bound route families whose
  // provider/grant IDs are captured by regular expressions rather than literal paths.
  if (parts[1] === 'provider-auth' && (router.includes('const oauthStart =') || router.includes('const githubAppProbe ='))) return true
  // Media jobs are one route family with a UUID in the path, matched by a regular expression
  // rather than a literal. The router declares the family; the id and `/content` shape are
  // exercised by services/core/test/online-image.test.mjs.
  if (['image', 'video', 'media'].includes(parts[1]) && parts[2] === 'jobs' && router.includes('mediaJob =')) return true
  if (parts[1] === 'workspace' && router.includes('const transition =') && ['apply', 'rollback'].includes(parts[2])) return true
  if (!router.includes(`segments[1] === '${parts[1]}'`)) return false
  return parts.slice(2).filter((part) => part && !part.includes('${'))
    .every((part) => router.includes(`'${part}'`))
}

test('every endpoint the online UI calls is served by the active online router', () => {
  const router = `${readFileSync(ONLINE_APP_MJS, 'utf8')}\n${readFileSync(ONLINE_CONTEXT_MJS, 'utf8')}`
  const paths = clientPaths()

  // Which methods the UI calls is read from the UI. A hand-written list drifts the moment
  // a component starts calling something new, which is exactly when the check matters.
  const used = new Map()
  for (const file of walkSource()) {
    if (file.endsWith('api.js')) continue
    for (const match of readFileSync(file, 'utf8').matchAll(/\bapi\.([A-Za-z][\w]*)\s*\(/g)) {
      if (!used.has(match[1])) used.set(match[1], file.replace(WEB_SRC, 'src'))
    }
  }
  assert.ok(used.size >= 30, `expected the UI to call the client, found ${used.size} methods`)

  const EXCEPTIONS = new Map([['klyvaron', '/api/klyvaron']])

  const missing = []
  for (const [method, file] of used) {
    if (EXCEPTIONS.has(method)) continue
    const path = paths.get(method)
    if (!path) { missing.push(`${method} (${file}: no /api path could be read from the client)`); continue }
    if (!servedByOnlineRouter(path, router)) missing.push(`${method} -> ${path} (${file})`)
  }
  assert.deepEqual(missing, [], `the online router does not serve: ${missing.join(', ')}`)

  // Image jobs are now real, so the artifact URL has a route behind it. Assert the mechanism
  // rather than an empty list, which was the old reason no artifact could be rendered.
  assert.match(router, /const mediaJob = \//, 'the media job route family must be declared')
  assert.ok(router.includes('/content'), 'the artifact content route must be served')
  assert.ok(!router.includes("'/api/media/artifact'"), 'the old, never-served artifact path must not return')

  // streamChat calls fetch directly rather than going through the client, so it is not in
  // the map above and is pinned on its own.
  assert.match(readFileSync(join(WEB_SRC, 'api.js'), 'utf8'), /fetch\('\/api\/chat\/stream'/)
  assert.ok(router.includes("'/api/chat/stream'"), 'the online router must serve the streaming chat route')
})

test('workspace clients stay same-origin and carry explicit approval/digest payloads', async () => {
  const { calls, restore } = installFetch(() => fakeResponse({ body: { ok: true } }))
  try {
    await api.readWorkspace('src/file with spaces.js')
    await api.previewWorkspace({ path: 'src/app.js', content: 'replacement' })
    await api.applyWorkspace('approval-id', { approved: true, expectedDigest: 'reviewed-digest' })
    await api.rollbackWorkspace('approval-id', { approved: true, expectedDigest: 'current-digest' })
    assert.ok(calls.every((call) => call.url.startsWith('/api/')))
    assert.equal(calls[0].method, 'GET')
    assert.equal(new URL(calls[0].url, 'http://local').searchParams.get('path'), 'src/file with spaces.js')
    for (const call of calls.filter((call) => call.method === 'POST')) assert.equal(call.headers['x-aetheris-request'], '1')
    assert.deepEqual(JSON.parse(calls[2].body), { approved: true, expectedDigest: 'reviewed-digest' })
    assert.deepEqual(JSON.parse(calls[3].body), { approved: true, expectedDigest: 'current-digest' })
  } finally { restore() }
})

test('exact model selection can bind the reviewed provider and revision without contacting inference', async () => {
  const { calls, restore } = installFetch(() => fakeResponse({ body: { selectedModel: 'exact-id' } }))
  try {
    await api.selectModel('exact-id', { providerId: 'openai', providerRevision: 12 })
    await api.selectModel('legacy-exact-id')
    assert.equal(calls.length, 2)
    assert.ok(calls.every(call => call.url === '/api/models/selection' && call.method === 'PUT'))
    assert.deepEqual(JSON.parse(calls[0].body), { model: 'exact-id', providerId: 'openai', providerRevision: 12 })
    assert.deepEqual(JSON.parse(calls[1].body), { model: 'legacy-exact-id' })
  } finally { restore() }
})


test('Chat SSE handles CRLF, multiline JSON, comments and split Unicode without retries', async () => {
  const frames = [': keepalive\r\n\r\n', 'event: extension\r\ndata: ignored\r\n\r\n', 'event: delta\r\ndata: {"text":\r\ndata: "தமிழ் 🌱"}\r\n\r\n', 'event: done\r\ndata: {"text":"தமிழ் 🌱"}\r\n\r\n']
  const { calls, restore } = installFetch(() => fakeStream(frames, { chunkEvery: 1000 }))
  const seen = []
  try {
    await streamChat({}, { onEvent: event => seen.push(event) })
    assert.deepEqual(seen.map(event => event.name), ['delta', 'done'])
    assert.equal(seen[0].data.text, 'தமிழ் 🌱')
    assert.equal(calls.length, 1)
  } finally { restore() }
  const cr = installFetch(() => fakeStream(['event: done\rdata: {"text":"CR-only"}\r\r'], { chunkEvery: 100 }))
  const crSeen = []
  try {
    await streamChat({}, { onEvent: event => crSeen.push(event) })
    assert.equal(crSeen.at(-1).data.text, 'CR-only')
  } finally { cr.restore() }
})

test('invalid terminal Chat events never report successful completion', async () => {
  for (const payload of ['null', '[]', '{}', '{"text":42}', '{"text":null}']) {
    const { calls, restore } = installFetch(() => fakeStream([`event: done\ndata: ${payload}\n\n`]))
    try {
      await assert.rejects(streamChat({}, { onEvent() { assert.fail('invalid done must not reach the transcript') } }), { code: 'stream_invalid' })
      assert.equal(calls.length, 1)
    } finally { restore() }
  }
})

test('oversized unfinished Chat events are bounded and release the body', async () => {
  const { calls, restore } = installFetch(() => fakeStream(['data: ' + 'x'.repeat(4 * 1024 * 1024 + 1)]))
  try {
    await assert.rejects(streamChat({}), { code: 'stream_invalid' })
    assert.equal(calls.length, 1)
  } finally { restore() }
})

test('stopping during a chunk prevents a later done in the same chunk', async () => {
  const controller = new AbortController(), seen = []
  const { calls, restore } = installFetch(() => fakeStream(['event: delta\ndata: {"text":"partial"}\n\nevent: done\ndata: {"text":"finished"}\n\n']))
  try {
    await assert.rejects(streamChat({}, { signal: controller.signal, onEvent(event) { seen.push(event.name); controller.abort() } }), { name: 'AbortError' })
    assert.deepEqual(seen, ['delta'])
    assert.equal(calls.length, 1)
  } finally { restore() }
})

test('stopping cancels a pending body read even if fetch does not wire its signal', async () => {
  let cancelled = 0
  const body = new ReadableStream({ cancel() { cancelled++ } })
  const controller = new AbortController()
  const { restore } = installFetch(() => ({ ok: true, body }))
  try {
    const pending = streamChat({}, { signal: controller.signal })
    setImmediate(() => controller.abort())
    await assert.rejects(pending, { name: 'AbortError' })
    assert.equal(cancelled, 1)
    assert.equal(body.locked, false)
  } finally { restore() }
})

test('HTML responses and invalid UTF-8 cannot become completed Chat replies', async () => {
  let cancelled = 0
  const { restore } = installFetch(() => ({ ok: true, headers: new Headers({ 'content-type': 'text/html' }), body: new ReadableStream({ cancel() { cancelled++ } }) }))
  try {
    await assert.rejects(streamChat({}), { code: 'stream_invalid' })
    assert.equal(cancelled, 1)
  } finally { restore() }
  const next = installFetch(() => ({ ok: true, body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([0xff])); c.close() } }) }))
  try { await assert.rejects(streamChat({}), { code: 'stream_invalid' }) } finally { next.restore() }
})
