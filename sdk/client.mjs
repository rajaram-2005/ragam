import operations from './operations.json' with { type: 'json' }
export class RagamApiError extends Error {
  constructor(status, payload, requestId) {
    super(payload?.message ?? `Ragam request failed (${status}).`)
    this.name = 'RagamApiError'; this.status = status; this.code = payload?.error ?? 'request_failed'; this.requestId = requestId
  }
}
/** Portable fetch client. Owner-only methods require cookies, never a bearer key. */
export class RagamClient {
  constructor({ baseUrl, apiKey, fetch: transport = globalThis.fetch, timeoutMs = 120000 } = {}) {
    this.baseUrl = String(baseUrl ?? '/api/v1').replace(/\/$/, '')
    this.apiKey = apiKey; this.fetch = transport; this.timeoutMs = timeoutMs
  }
  async response(operationId, { params = {}, query = {}, body, signal } = {}) {
    const op = operations.find((item) => item.id === operationId)
    if (!op) throw new TypeError(`Unknown operation '${operationId}'.`)
    if (op.ownerOnly && this.apiKey) throw new TypeError('This operation requires an interactive owner session, not a developer key.')
    const suffix = op.versionedPath.slice('/api/v1'.length).replace(/\{([^}]+)\}/g, (_, key) => {
      const value = params[key]
      if (typeof value !== 'string' || !value || value.length > 256 || /[/%?#\\\x00-\x1f]/.test(value) || value === '.' || value === '..') throw new TypeError(`Invalid or missing path parameter '${key}'.`)
      return encodeURIComponent(value)
    })
    const qs = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined))
    const response = await this.fetch(this.baseUrl + suffix + (qs.size ? `?${qs}` : ''), {
      method: op.method, signal: AbortSignal.any([AbortSignal.timeout(this.timeoutMs), ...[signal].filter(Boolean)]),
      credentials: 'same-origin', redirect: 'error',
      headers: { ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}), ...(!['GET', 'HEAD'].includes(op.method) ? { 'x-aetheris-request': '1', 'content-type': 'application/json' } : {}) },
      ...(!['GET', 'HEAD'].includes(op.method) ? { body: JSON.stringify(body ?? {}) } : {}),
    })
    if (!response.ok) { let payload; try { payload = await response.json() } catch {} throw new RagamApiError(response.status, payload, response.headers.get('x-request-id')) }
    return { response, operation: op }
  }
  async call(operationId, options) {
    const op = operations.find((item) => item.id === operationId)
    if (op?.streaming) throw new TypeError('Use stream() for streaming operations.')
    const { response, operation } = await this.response(operationId, options)
    if (operation.streaming) throw new TypeError('Use stream() for streaming operations.')
    if (operation.binary) return new Uint8Array(await response.arrayBuffer())
    return response.json()
  }
  async *stream(operationId, options) {
    const op = operations.find((item) => item.id === operationId)
    if (!op?.streaming) throw new TypeError('This operation does not stream.')
    const { response } = await this.response(operationId, options)
    const reader = response.body.getReader(), decoder = new TextDecoder()
    let buffer = '', total = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > 2 * 1024 * 1024) throw new Error('Stream exceeds the client response limit.')
        buffer += decoder.decode(value, { stream: true })
        buffer = buffer.replace(/\r\n/g, '\n')
        let index
        while ((index = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, index); buffer = buffer.slice(index + 2)
          const event = /^event: ?(.+)$/m.exec(frame)?.[1] ?? 'message'
          const data = frame.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
          if (data) yield { event, data: JSON.parse(data) }
        }
      }
      if (buffer.trim()) throw new Error('Truncated event stream.')
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
  }
}
export { operations }
