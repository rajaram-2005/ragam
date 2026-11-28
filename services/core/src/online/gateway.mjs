// Online gateway transport. No redirect, retry or alternate-model fallback.
//
// The transport owns the properties every provider must have: the deadline, size bounds, DNS and
// private-address filtering, redirect refusal, cancellation, and one request per call. The *shape*
// of a request belongs to a wire adapter (`providers/wires/*.mjs`): OpenAI-compatible
// `/chat/completions`, Anthropic `/messages`, Gemini `:generateContent`. Adding a wire must not add
// a second network path with weaker guarantees, so all three go through `request()` below.
import http from 'node:http'
import https from 'node:https'
import { lookup } from 'node:dns'
import { isIP, BlockList } from 'node:net'
import { IMPLEMENTED_WIRES, PROVIDER_STATUS, providerById } from '../providers/catalog.mjs'
import { wireFor } from '../providers/wires/index.mjs'
import { retryAfterMs } from '../providers/errors.mjs'
import { failure } from './failure.mjs'

// Re-exported because every existing caller imports it from here; the definition moved so the wire
// adapters can throw a coded failure without importing this module (and this module imports them).
export { failure }

/**
 * The runtimes Provider Settings can point at.
 *
 * A local Ollama or llama.cpp server usually needs no key, and a key is sent only if one is
 * stored (`llama-server --api-key` is the case that needs one). Local runtimes are still ONLINE
 * inference: the request leaves this process for the configured endpoint, and the UI and ledger say so.
 */
export const RUNTIMES = Object.freeze({
  ollama: Object.freeze({ id: 'ollama', label: 'Ollama', keyRequired: false, credential: 'api_key' }),
  llamacpp: Object.freeze({ id: 'llamacpp', label: 'llama.cpp server', keyRequired: false, credential: 'api_key' }),
})

/**
 * The runtime record for a connection id.
 *
 * Three sources, in order: the two built-in local runtimes, the catalogue (a
 * vendor whose wire format this transport speaks), and a named custom endpoint. Everything else is
 * refused — and a catalogue entry that is `pending`, or whose wire this transport cannot speak, is
 * refused with the code that says why rather than being treated as unknown.
 *
 * `keyRequired` is the only behavioural difference. Cloud vendors need a key; local servers
 * usually do not, and a key is sent only if one was stored.
 */
const KEYLESS = Object.freeze(new Set(['ollama', 'llamacpp', 'vllm', 'localai', 'comfyui', 'custom']))
export function runtimeFor(kind) {
  if (typeof kind !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(kind)) {
    throw failure('invalid_runtime', 'Connection ids are lower-case words separated by single hyphens.', 400)
  }
  if (Object.hasOwn(RUNTIMES, kind)) {
    const runtime = RUNTIMES[kind]
    return { ...runtime, wire: 'openai_chat' }
  }
  if (keylessCustom(kind)) {
    return { id: kind, label: 'Custom OpenAI-compatible endpoint', keyRequired: false, wire: 'openai_chat', credential: 'api_key' }
  }
  let provider
  try {
    provider = providerById(kind)
  } catch {
    throw failure('invalid_runtime', 'Choose a provider from the catalogue or a custom endpoint.', 400)
  }
  if (provider.status === PROVIDER_STATUS.PENDING) {
    throw failure('adapter_pending', `${provider.label} has no adapter in this build.`, 400)
  }
  if (!IMPLEMENTED_WIRES.includes(provider.wire)) {
    throw failure('wire_not_implemented', `${provider.label} needs a wire format this build does not implement.`, 400)
  }
  return { id: provider.id, label: provider.label, keyRequired: !KEYLESS.has(kind), wire: provider.wire, credential: provider.credential }
}
/** `custom` or `custom-<name>`: a user-named OpenAI-compatible endpoint. */
function keylessCustom(kind) {
  return kind === 'custom' || /^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(kind)
}
const blocked = new BlockList(), blocked6 = new BlockList()
for (const [address, prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.168.0.0',16],['198.18.0.0',15],['224.0.0.0',4],['240.0.0.0',4]]) blocked.addSubnet(address, prefix, 'ipv4')
for (const [address, prefix] of [['::',96],['::ffff:0:0',96],['fc00::',7],['fe80::',10],['ff00::',8],['2001:db8::',32],['2002::',16]]) blocked6.addSubnet(address, prefix, 'ipv6')
export function privateAddress(address) {
  const ip = address.replace(/^\[|\]$/g, '')
  return !isIP(ip) || (isIP(ip) === 6 ? blocked6 : blocked).check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
}
export function gatewayUrl(value, trustedOrigins = []) {
  if (typeof value !== 'string' || value.length > 2048) throw failure('invalid_endpoint', 'Gateway URL is too long or invalid.')
  let url
  try { url = new URL(value) } catch { throw failure('invalid_endpoint', 'Enter a valid API base URL.') }
  if (url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)) throw failure('invalid_endpoint', 'Use an HTTP(S) base URL without credentials, query or fragment.')
  const trusted = trustedOrigins.includes(url.origin)
  if ((!trusted && url.protocol !== 'https:') || (!trusted && isIP(url.hostname.replace(/^\[|\]$/g, '')) && privateAddress(url.hostname))) throw failure('endpoint_blocked', 'Use public HTTPS. A private gateway requires an operator-configured trusted origin.')
  return url.href.replace(/\/+$/, '')
}

export class OnlineGateway {
  constructor({ trustedOrigins = [], timeoutMs = 120_000, maxBytes = 2 * 1024 * 1024 } = {}) { Object.assign(this, { trustedOrigins, timeoutMs, maxBytes }) }
  async request(config, path, { body, signal, onFrame, headers, contentType, doneOnEnd = false, maxResponseBytes, maxRequestBytes, binary = false, method: requestedMethod = null, trustEndpoint = false, includeHeaders = false, allowEmpty = false, localOnly = false } = {}) {
    const runtime = runtimeFor(config.kind ?? config.id), label = config.label ?? runtime.label
    const endpointOrigin = (() => { try { return new URL(config.baseUrl).origin } catch { return null } })()
    const requestTrustedOrigins = trustEndpoint && endpointOrigin
      ? [...new Set([...this.trustedOrigins, endpointOrigin])]
      : this.trustedOrigins
    const base = gatewayUrl(config.baseUrl, requestTrustedOrigins)
    const url = new URL(`${base}${path}`)
    const trusted = requestTrustedOrigins.includes(url.origin)
    // A wire that signs its request must sign the exact bytes that are sent, so a body may be
    // supplied already serialised. The default stays JSON, and `contentType` exists because a
    // token exchange is form-encoded; neither changes what existing callers send.
    const payload = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body)
    // A text completion and a generated image do not have the same sensible ceiling. The default
    // stays for chat; a media wire may raise it for one call, and the media decoder bounds again.
    const responseLimit = Math.max(this.maxBytes, Number(maxResponseBytes) || 0)
    const requestLimit = Number.isSafeInteger(maxRequestBytes) ? Math.max(this.maxBytes, Math.min(maxRequestBytes, 8 * 1024 * 1024)) : this.maxBytes
    if (payload && Buffer.byteLength(payload) > requestLimit) throw failure('payload_too_large', `Assembled request exceeds ${Math.round(requestLimit / (1024 * 1024))} MiB.`, 413)
    const identitySource = typeof config.getAccessToken === 'function' && (runtime.id === 'vertex' && config.authMode === 'google_adc' || runtime.id === 'azure-openai' && config.authMode === 'entra_azure_cli')
    if (identitySource) wireFor(runtime.wire).validateConfig(config)
    if (runtime.keyRequired && !config.apiKey && !identitySource) throw failure('provider_not_configured', `Configure a ${label} key in Provider Settings.`, 503)
    if (signal?.aborted) throw failure('cancelled', 'Request cancelled.', 499)
    return await new Promise((resolve, reject) => {
      let req, timer, response, finished = false
      const done = (error, value) => {
        if (finished) return
        finished = true; clearTimeout(timer); signal?.removeEventListener('abort', abort)
        if (error) { response?.destroy(); req?.destroy(); reject(error) } else resolve(value)
      }
      const abort = () => done(failure('cancelled', 'Request cancelled.', 499))
      const safeLookup = (hostname, options, callback) => lookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error) return callback(error)
        const allowed = addresses.filter((entry) => localOnly ? privateAddress(entry.address) : trusted || !privateAddress(entry.address))
        if (!allowed.length) return callback(failure('endpoint_blocked', 'Gateway DNS resolves only to blocked addresses.', 403))
        if (options.all) callback(null, allowed)
        else callback(null, allowed[0].address, allowed[0].family)
      })
      const method = requestedMethod ?? (payload ? 'POST' : 'GET')
      if (!['GET', 'POST', 'DELETE', 'PUT', 'PATCH'].includes(method)) return done(failure('invalid_method', 'Unsupported request method.', 400))
      req = (url.protocol === 'https:' ? https : http).request(url, {
        method, lookup: safeLookup,
        headers: {
          // A wire adapter supplies its own credential header. The default is the OpenAI shape,
          // kept for callers that predate the adapters; an adapter never mixes the two.
          ...(headers ?? (config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {})),
          // A wire that negotiates a representation (Stability's `Accept: image/*`) must keep
          // its header. The default only fills in when the adapter did not choose one.
          accept: headers?.accept ?? (binary ? '*/*' : onFrame ? 'text/event-stream' : 'application/json'),
          ...(payload ? { 'content-type': contentType ?? 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
        },
      }, (res) => {
        response = res
        if (res.statusCode < 200 || res.statusCode >= 300) {
          // Provider error bodies are bounded and normalized by the selected adapter. Never return
          // raw vendor bodies to the browser: they may contain request fragments or sensitive IDs.
          const chunks = []; let size = 0
          res.on('data', (chunk) => {
            size += chunk.length
            if (size > 32 * 1024) { done(failure('provider_error_body_too_large', `${label} returned an oversized error response.`, 502)); return }
            chunks.push(chunk)
          })
          res.on('end', () => {
            let payload = null
            try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { /* safe generic mapping below */ }
            let normalized
            try { normalized = wireFor(runtime.wire).normalizeError?.(res.statusCode, payload, res.headers) } catch { normalized = null }
            normalized ??= { code: res.statusCode === 401 || res.statusCode === 403 ? 'provider_auth_failed' : res.statusCode === 429 ? 'provider_rate_limited' : 'provider_error', message: `${label} returned HTTP ${res.statusCode}. Check access, model permissions and quota.` }
            const error = failure(normalized.code, normalized.message, 502)
            const retryDelay = retryAfterMs(res.headers)
            if (retryDelay !== null) error.retryAfterMs = retryDelay
            done(error)
          })
          return
        }
        if (onFrame && !String(res.headers['content-type']).includes('text/event-stream')) return done(failure('invalid_stream', 'Gateway did not return a streaming response.', 502))
        let text = '', size = 0, streamDone = false
        // A generated video is bytes, not a JSON document. Decoding it as UTF-8 and parsing it
        // would corrupt the artifact, so binary responses are accumulated as Buffers and the
        // caller validates the container itself.
        const chunks = []
        if (!binary) res.setEncoding('utf8')
        res.on('data', (chunk) => {
          if (finished) return
          size += binary ? chunk.length : Buffer.byteLength(chunk)
          if (size > responseLimit) return done(failure('provider_response_too_large', 'Gateway response exceeds the configured limit.', 502))
          if (binary) { chunks.push(chunk); return }
          text += chunk
          if (!onFrame) return
          // Handle CRLF even when a CR and LF arrive in separate chunks.
          text = text.replace(/\r\n/g, '\n')
          let boundary
          while ((boundary = text.indexOf('\n\n')) !== -1) {
            const frame = text.slice(0, boundary); text = text.slice(boundary + 2)
            const data = frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')
            if (!data) continue
            if (data === '[DONE]') { streamDone = true; continue }
            if (streamDone) return done(failure('invalid_stream', 'Unexpected content after stream completion.', 502))
            try {
              const parsed = JSON.parse(data)
              // Anthropic reports a mid-stream failure as an `error` event with a type field;
              // OpenAI reports `{ error }`. Either is a failed stream, never a short answer.
              if (parsed.error || parsed.type === 'error') throw Error('upstream error')
              onFrame(parsed)
            } catch { return done(failure('invalid_stream', 'Gateway returned an invalid or failed stream.', 502)) }
          }
        })
        res.on('aborted', () => done(failure('provider_interrupted', 'Gateway response was interrupted.', 502)))
        res.on('error', () => done(failure('provider_interrupted', 'Gateway response failed.', 502)))
        res.on('end', () => {
          // Only the OpenAI wire has a `[DONE]` sentinel. A wire without one ends when the body
          // ends, and its adapter is responsible for asserting that the protocol's own completion
          // event arrived (Anthropic's `message_stop`, Gemini's final candidate).
          if (onFrame) return streamDone || doneOnEnd ? done(null, null) : done(failure('provider_interrupted', 'Gateway stream ended without completion.', 502))
          if (binary) {
            const value = { bytes: Buffer.concat(chunks), contentType: String(res.headers['content-type'] ?? '') }
            return done(null, includeHeaders ? { body: value, headers: res.headers, statusCode: res.statusCode } : value)
          }
          const responseType = String(res.headers['content-type'] ?? '').toLowerCase()
          let value
          if (!text.trim() && allowEmpty) value = null
          else if (responseType.includes('text/event-stream')) {
            // Streamable HTTP MCP servers may return a single JSON-RPC response as SSE.
            // Only JSON data frames are accepted; comments and event names carry no authority.
            const frames = text.replace(/\r\n/g, '\n').split(/\n\n+/).map((frame) => frame.split('\n')
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trim())
              .join('\n')).filter(Boolean)
            try { value = frames.map((frame) => JSON.parse(frame)).findLast((frame) => frame && typeof frame === 'object') }
            catch { return done(failure('invalid_response', 'Remote server returned an invalid event stream.', 502)) }
            if (!value) return done(failure('invalid_response', 'Remote server event stream contained no JSON response.', 502))
          } else {
            try { value = JSON.parse(text) } catch { return done(failure('invalid_response', 'Remote server returned invalid JSON.', 502)) }
          }
          done(null, includeHeaders ? { body: value, headers: res.headers, statusCode: res.statusCode } : value)
        })
      })
      req.on('error', (error) => done(error.code === 'endpoint_blocked' ? error : failure('provider_unreachable', `Cannot reach ${label}. Check the endpoint, TLS, DNS and server network access.`, 502)))
      // This timer remains active through DNS, headers AND the entire body/stream.
      timer = setTimeout(() => done(failure('provider_timeout', `${label} request exceeded its total deadline.`, 504)), Math.min(this.timeoutMs, Number.isSafeInteger(config.timeoutMs) && config.timeoutMs >= 1000 ? config.timeoutMs : this.timeoutMs))
      signal?.addEventListener('abort', abort, { once: true })
      req.end(payload)
    })
  }
  /**
   * A constrained raw JSON request for an owner-configured MCP/plugin endpoint. It deliberately
   * reuses this transport's URL checks, DNS private-address filtering, redirect refusal, byte
   * bounds, cancellation and total deadline; custom server clients do not get a second, weaker
   * network path.
   */
  async requestRemote(endpoint, options = {}) {
    return this.request({ id: 'ollama', label: 'Connected server', baseUrl: endpoint, apiKey: null }, '', options)
  }

  /** Model listing is a property of the wire, not of the transport: each adapter parses its own. */
  async modelCatalogue(config) {
    const wireId = config.wire ?? runtimeFor(config.kind ?? config.id).wire
    const wire = wireFor(wireId)
    if (typeof wire.modelCatalogue === 'function') return wire.modelCatalogue(this.request.bind(this), config)
    const ids = await wire.models(this.request.bind(this), config)
    return ids.map((id) => ({ id, name: id, capabilities: { input: ['unknown'], output: ['unknown'], contextTokens: null, maxOutputTokens: null, streaming: 'unknown', tools: 'not_exposed_by_ragam', structuredOutput: 'not_exposed_by_ragam', imageInput: 'unknown', provenance: { source: 'unavailable', provider: config.id } } }))
  }
  async models(config) { return (await this.modelCatalogue(config)).map((record) => record.id) }
  async systemInfo(config) {
    const wireId = config.wire ?? runtimeFor(config.kind ?? config.id).wire
    const wire = wireFor(wireId)
    if (typeof wire.systemInfo !== 'function') throw failure('capability_unavailable', 'This provider does not report local hardware through its API.', 409)
    return wire.systemInfo(this.request.bind(this), config)
  }
}
