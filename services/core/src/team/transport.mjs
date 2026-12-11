// Fixed, operator-selected endpoints only. No redirects, URL credentials or raw errors.
import http from 'node:http'
import https from 'node:https'
import { failure } from '../online/failure.mjs'

export function companyOrigin(value, allowHttp = false) {
  let url
  try { url = new URL(value) } catch { throw failure('invalid_team_endpoint', 'Enter an absolute company server origin.') }
  if (url.username || url.password || url.search || url.hash || !['', '/'].includes(url.pathname) || !['http:', 'https:'].includes(url.protocol) || url.protocol === 'http:' && !allowHttp) throw failure('invalid_team_endpoint', 'Use an HTTPS origin without a path, credentials, query or fragment. Plain HTTP requires separate explicit approval.')
  return url.origin
}
export function teamJson(origin, method, path, { token = null, body, signal = null, timeoutMs = 65000 } = {}) {
  const base = companyOrigin(origin, true)
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('#') || path.length > 1024) throw failure('invalid_team_path', 'Unsupported company API path.')
  const url = new URL(base + path), payload = body === undefined ? null : JSON.stringify(body)
  if (payload && Buffer.byteLength(payload) > 64 * 1024) throw failure('team_body_too_large', 'Company request exceeds 64 KiB.', 413)
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(failure('cancelled', 'Company request cancelled.', 499))
    let request, timer, response, finished = false
    const end = (error, result) => {
      if (finished) return; finished = true; clearTimeout(timer); signal?.removeEventListener('abort', abort)
      response?.destroy(); request?.destroy(); error ? reject(error) : resolve(result)
    }
    const abort = () => end(failure('cancelled', 'Company request cancelled.', 499))
    request = (url.protocol === 'https:' ? https : http).request(url, { method, headers: {
      accept: 'application/json', 'x-aetheris-request': '1', ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
    } }, res => {
      response = res; const chunks = []; let size = 0
      res.on('data', chunk => { size += chunk.length; if (size > 256 * 1024) return end(failure('team_response_too_large', 'Company response exceeds 256 KiB.', 502)); chunks.push(chunk) })
      res.on('error', () => end(failure('team_unreachable', 'Company connection was interrupted.', 502)))
      res.on('aborted', () => end(failure('team_unreachable', 'Company connection was interrupted.', 502)))
      res.on('end', () => {
        if (finished) return
        if (res.statusCode < 200 || res.statusCode >= 300) return end(failure('team_remote_rejected', `Company/gateway request refused (HTTP ${res.statusCode}). Check membership, permission, approval and provider configuration. No retry was attempted.`, res.statusCode >= 400 && res.statusCode <= 599 ? res.statusCode : 502))
        if (!String(res.headers['content-type']).startsWith('application/json')) return end(failure('team_invalid_response', 'Company server did not return JSON.', 502))
        let value
        try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return end(failure('team_invalid_response', 'Company server returned invalid JSON.', 502)) }
        if (!value || typeof value !== 'object' || Array.isArray(value)) return end(failure('team_invalid_response', 'Company response must be an object.', 502))
        end(null, value)
      })
    })
    request.on('error', () => end(failure('team_unreachable', 'Cannot reach the selected company server or AI gateway.', 502)))
    timer = setTimeout(() => end(failure('team_timeout', 'Company request deadline exceeded. Do not automatically retry a paid AI request.', 504)), timeoutMs)
    signal?.addEventListener('abort', abort, { once: true }); request.end(payload)
  })
}

export function companyCoreBridge({ origin, apiKey, maxTokens = 512 }) {
  origin = companyOrigin(origin, true)
  if (typeof apiKey !== 'string' || !/^ragam_[a-f0-9]{48}$/.test(apiKey)) throw failure('team_ai_config', 'Use a scoped Ragam API key for a separate company-owned Core.')
  maxTokens = Math.max(32, Math.min(2048, Number.isSafeInteger(maxTokens) ? maxTokens : 512))
  return {
    async state({ signal, model } = {}) {
      const data = await teamJson(origin, 'GET', '/api/providers', { token: apiKey, timeoutMs: 8000, signal })
      const provider = data.active, record = data.connections?.find(row => row.id === provider)
      if (!record?.configured || !record.selectedModel || !record.models?.includes(record.selectedModel) || !Number.isSafeInteger(data.revision)) throw failure('team_ai_config', 'Test and explicitly select a model on the company AI Core first.', 409)
      if (model !== undefined && (typeof model !== 'string' || !record.models.includes(model))) throw failure('team_ai_route_denied', 'The requested model is not listed on the active company provider.', 409)
      return { provider, model: model ?? record.selectedModel, revision: data.revision }
    },
    async chat({ prompt, route, signal }) {
      const result = await teamJson(origin, 'POST', '/api/v1/chat', { token: apiKey, signal, body: {
        prompt, model: route.model, localOnly: false, maxTokens,
        authorization: { confirmed: true, providerRevision: route.revision },
      } })
      if (typeof result.text !== 'string' || !result.text.trim() || result.text.length > 16000 || result.modelId !== route.model) throw failure('team_ai_invalid_response', 'Company AI gateway returned an invalid or mismatched response.', 502)
      return { text: result.text }
    },
  }
}
