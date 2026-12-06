// API client for the core service.
//
// Every request goes to a RELATIVE /api path. The dev server proxies those to the
// backend, which matters because the browser is not the sandbox: an absolute
// http://127.0.0.1:8790 in frontend code would point at the user's own machine and
// silently fail behind a preview proxy.
//
// Errors are normalised into ApiError with { status, code, message, detail } so the
// UI can distinguish "no model installed" from "the backend is down" instead of
// showing both as a generic failure. The backend already returns a machine-readable
// code and, for media, an explicit limitation; both are surfaced rather than
// swallowed.

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'network_error', detail = null, limitation = null, route = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.detail = detail
    this.limitation = limitation
    this.route = route
  }

  /** True when the failure is "this capability is not available here". */
  get unavailable() {
    return ['no_model_available', 'capability_unavailable', 'offline_capability_unavailable', 'needs_hardware', 'not_implemented'].includes(this.code)
  }
}

async function request(method, path, body, { signal } = {}) {
  let response
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json', 'x-aetheris-request': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (error?.name === 'AbortError') throw error
    throw new ApiError(`cannot reach the core service at ${path}: ${error?.message ?? error}`, {
      code: 'network_error',
    })
  }

  const text = await response.text()
  let payload = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
  }

  if (!response.ok) {
    throw new ApiError(payload?.message ?? `request failed with HTTP ${response.status}`, {
      status: response.status,
      code: payload?.error ?? 'http_error',
      detail: payload?.details ?? null,
      limitation: payload?.limitation ?? null,
      route: payload?.route ?? null,
    })
  }
  return payload
}

export const api = {
  teamDirect: (memberId) => request('POST', '/api/team/direct', { memberId }),
  teamSearch: (body, options) => request('POST', '/api/team/search', body, options),
  teamHistory: (id, body, options) => request('POST', `/api/team/channels/${encodeURIComponent(id)}/history`, body, options),
  teamPolicy: () => request('GET', '/api/team/admin/policy'),
  teamSavePolicy: (body) => request('PUT', '/api/team/admin/policy', body),
  teamAudit: (body = {}) => request('POST', '/api/team/admin/audit', body),
  teamRetentionPreview: (days) => request('POST', '/api/team/admin/retention/preview', { days }),
  teamRetentionExecute: (body) => request('POST', '/api/team/admin/retention/execute', body),
  teamConnection: () => request('GET', '/api/team/connection'),
  teamConnect: (body) => request('POST', '/api/team/connection', body),
  teamDisconnect: () => request('DELETE', '/api/team/connection', {}),
  teamWorkspace: (options) => request('GET', '/api/team/workspace', undefined, options),
  teamSync: (cursor, options) => request('POST', '/api/team/sync', { cursor }, options),
  teamChannelAccess: (id, options) => request('GET', `/api/team/channels/${encodeURIComponent(id)}/members`, undefined, options),
  teamChannelMembers: (id, body) => request('PATCH', `/api/team/channels/${encodeURIComponent(id)}/members`, body),
  teamMessages: (id, options) => request('GET', `/api/team/channels/${encodeURIComponent(id)}/messages`, undefined, options),
  teamPost: (id, text, options = {}) => request('POST', `/api/team/channels/${encodeURIComponent(id)}/messages`, { text, ...options }),
  teamInvite: (body) => request('POST', '/api/team/invitations', body),
  teamMember: (id, body) => request('PATCH', `/api/team/members/${encodeURIComponent(id)}`, body),
  teamChannel: (body) => request('POST', '/api/team/channels', body),
  teamReview: (id, body) => request('POST', `/api/team/channels/${encodeURIComponent(id)}/ai/review`, body),
  teamExecute: (id, body) => request('POST', `/api/team/channels/${encodeURIComponent(id)}/ai/execute`, body),
  paymentContact: () => request('GET', '/api/billing/contact'),
  savePaymentContact: (body) => request('PUT', '/api/billing/contact', body),
  billingConfig: () => request('GET', '/api/billing/config'),
  saveBillingConfig: (body) => request('PUT', '/api/billing/config', body),
  billingStatement: (period, before) => request('GET', `/api/billing/statement?${new URLSearchParams({ period, ...(before ? { before: String(before) } : {}) })}`),
  billingProviderCosts: (period) => request('GET', `/api/billing/provider-costs?${new URLSearchParams({ period })}`),
  readWorkspace: (path) => request('GET', `/api/workspace/read?${new URLSearchParams({ path })}`),
  previewWorkspace: (body) => request('POST', '/api/workspace/preview', body),
  applyWorkspace: (id, body) => request('POST', `/api/workspace/${encodeURIComponent(id)}/apply`, body),
  rollbackWorkspace: (id, body) => request('POST', `/api/workspace/${encodeURIComponent(id)}/rollback`, body),
  // Read the identity of this private workspace. There is no account-login API.
  auth: () => request('GET', '/api/auth'),
  provider: () => request('GET', '/api/providers'),
  // The capability catalogue is metadata about providers in general, not about this connection.
  catalog: () => request('GET', '/api/providers/catalog'),
  // One route per connection id. The id is validated again on the server against the catalogue,
  // so a name this client invents is refused there rather than trusted here.
  saveProvider: (kind, body) => request('PUT', `/api/providers/${encodeURIComponent(kind)}`, body),
  testProvider: (kind) => request('POST', `/api/providers/${encodeURIComponent(kind)}/test`, {}),
  startProviderAuthorization: () => request('POST', '/api/provider-auth/openrouter/start', {}),
  providerAccounts: (kind) => request('GET', `/api/providers/${encodeURIComponent(kind)}/accounts`),
  createProviderAccount: (kind, body) => request('POST', `/api/providers/${encodeURIComponent(kind)}/accounts`, body),
  providerAuthCatalog: () => request('GET', '/api/provider-auth/catalog'),
  startProviderOAuth: (providerId) => request('POST', `/api/provider-auth/${encodeURIComponent(providerId)}/start`, {}),
  providerOAuthAccounts: (providerId) => request('GET', `/api/provider-auth/${encodeURIComponent(providerId)}/accounts`),
  probeProviderOAuth: (providerId, grantId) => request('POST', `/api/provider-auth/${encodeURIComponent(providerId)}/accounts/${encodeURIComponent(grantId)}/probe`, {}),
  refreshProviderOAuth: (providerId, grantId) => request('POST', `/api/provider-auth/${encodeURIComponent(providerId)}/accounts/${encodeURIComponent(grantId)}/refresh`, {}),
  revokeProviderOAuth: (providerId, grantId) => request('DELETE', `/api/provider-auth/${encodeURIComponent(providerId)}/accounts/${encodeURIComponent(grantId)}`, {}),
  revokeEntraSessions: (grantId) => request('POST', `/api/provider-auth/microsoft-entra/accounts/${encodeURIComponent(grantId)}/revoke-all-sessions`, { confirmAllSessions: true }),
  googleAdcProbe: () => request('POST', '/api/provider-auth/google/adc', {}),
  entraAzureCliProbe: () => request('POST', '/api/provider-auth/microsoft-entra/azure-cli', {}),
  githubAppStatus: () => request('GET', '/api/provider-auth/github-app/status'),
  githubAppProbe: (installationId) => request('POST', `/api/provider-auth/github-app/installations/${encodeURIComponent(installationId)}/probe`, {}),
  githubAppRevokeTokens: (installationId) => request('POST', `/api/provider-auth/github-app/installations/${encodeURIComponent(installationId)}/revoke-tokens`, { confirmInstallationTokenRevocation: true }),
  verifyProviderInference: (kind, body) => request('POST', `/api/providers/${encodeURIComponent(kind)}/verify-inference`, body),
  providerHardware: (kind) => request('GET', `/api/providers/${encodeURIComponent(kind)}/hardware`),
  removeProvider: (kind) => request('DELETE', `/api/providers/${encodeURIComponent(kind)}`, {}),
  activateProvider: (id, modality) => request('PUT', '/api/providers/active', { id, ...(modality ? { modality } : {}) }),
  // Chat uses the selected Chat connection. Image and Video default to native HSG and support an explicitly selected, separately configured modality adapter.
  klyvaron: () => request('GET', '/api/klyvaron'),
  klyvaronProcessor: () => request('GET', '/api/klyvaron/processor'),
  processKlyvaron: (body, options) => request('POST', '/api/klyvaron/process', body, options),
  selectModel: (model, guard = {}) => request('PUT', '/api/models/selection', { model, ...(guard.providerId !== undefined ? { providerId: guard.providerId } : {}), ...(guard.providerRevision !== undefined ? { providerRevision: guard.providerRevision } : {}) }),
  modelCatalog: (q = '') => request('GET', `/api/models/catalog?q=${encodeURIComponent(q)}`),
  refreshCatalog: (sourceId, authorizeNetwork = false) => request('POST', '/api/models/catalog/refresh', { sourceId, authorizeNetwork }),
  get: (path, options) => request('GET', path, undefined, options),
  post: (path, body, options) => request('POST', path, body ?? {}, options),
  patch: (path, body, options) => request('PATCH', path, body ?? {}, options),
  del: (path, body, options) => request('DELETE', path, body ?? {}, options),

  // --- system -------------------------------------------------------------
  health: () => request('GET', '/api/health'),
  ready: () => request('GET', '/api/ready'),
  config: () => request('GET', '/api/config'),
  hardware: () => request('GET', '/api/hardware'),
  models: (readyOnly = false) => request('GET', `/api/models${readyOnly ? '?ready=true' : ''}`),
  probeModels: () => request('POST', '/api/models/probe', {}),
  events: () => request('GET', '/api/events'),
  audit: (limit = 50) => request('GET', `/api/audit?limit=${limit}`),

  // --- usage and API keys (developer platform, Phase 9) -------------------\n  // The usage dashboard reads the bounded, audited usage ledger. API keys
  // authenticate programmatic access; the secret is shown once at issue time.
  usage: () => request('GET', '/api/usage'),
  usageEvents: () => request('GET', '/api/usage/events'),
  apiKeys: () => request('GET', '/api/api-keys'),
  createApiKey: (body) => request('POST', '/api/api-keys', body),
  revokeApiKey: (id) => request('DELETE', `/api/api-keys/${encodeURIComponent(id)}`, {}),
  renderStoryboard: (body) => request('POST', '/api/video/storyboard', body),

  // --- automation studio (Phase 8) -----------------------------------------
  automation: () => request('GET', '/api/automation'),
  createAutomation: (body) => request('POST', '/api/automation', body),
  automationWorkflow: (id) => request('GET', `/api/automation/${encodeURIComponent(id)}`),
  planAutomation: (id) => request('POST', `/api/automation/${encodeURIComponent(id)}/plan`, {}),
  runAutomation: (id, context) => request('POST', `/api/automation/${encodeURIComponent(id)}/run`, { context: context ?? {} }),
  deleteAutomation: (id) => request('DELETE', `/api/automation/${encodeURIComponent(id)}`, {}),

  // --- local orchestration (Phase 3–9) ------------------------------------
  orchestrationPlan: (body, options) => request('POST', '/api/orchestration/plan', body, options),
  orchestrationExecute: (body, options) => request('POST', '/api/orchestration/execute', body, options),

  // --- chat ---------------------------------------------------------------
  chat: (body, options) => request('POST', '/api/chat', body, options),
  knowledgeSearch: (body) => request('POST', '/api/knowledge/search', body),
  knowledgeIngest: (body) => request('POST', '/api/knowledge/ingest', body),
  knowledgeStats: () => request('GET', '/api/knowledge/stats'),
  knowledgeDocuments: () => request('GET', '/api/knowledge/documents'),
  knowledgeReindex: () => request('POST', '/api/knowledge/reindex', {}),

  // --- memory and history -------------------------------------------------
  // Memory is the user's own data, so every one of these is a user action: listing what
  // is held, adding to it, editing it, and deleting it. A candidate proposed by the agent
  // appears in `candidates` and is not a memory until `decideCandidate` approves it.
  memory: () => request('GET', '/api/memory'),
  remember: (body) => request('POST', '/api/memory', body),
  updateMemory: (id, body) => request('PATCH', `/api/memory/${encodeURIComponent(id)}`, body),
  forgetMemory: (id, reason) => request('DELETE', `/api/memory/${encodeURIComponent(id)}`, { reason: reason ?? null }),
  forgetAllMemory: () => request('DELETE', '/api/memory/forget-all', {}),
  searchMemory: (query) => request('GET', `/api/memory/search?q=${encodeURIComponent(query)}`),
  exportMemory: () => request('GET', '/api/memory/export'),
  proposeMemory: (body) => request('POST', '/api/memory/candidates', body),
  decideMemory: (id, approve) => request('POST', `/api/memory/candidates/${encodeURIComponent(id)}/decide`, { approve }),

  // History is a separate mechanism from memory: it searches the user's own past turns
  // on request and returns where each hit came from.
  sessions: () => request('GET', '/api/sessions'),
  startSession: (title, options) => request('POST', '/api/sessions', { title: title ?? null }, options),
  session: (id) => request('GET', `/api/sessions/${encodeURIComponent(id)}`),
  deleteSession: (id) => request('DELETE', `/api/sessions/${encodeURIComponent(id)}`, {}),
  recall: (query) => request('GET', `/api/sessions/recall?q=${encodeURIComponent(query)}`),

  // --- tasks (God Core) ---------------------------------------------------
  tasks: (limit = 25) => request('GET', `/api/tasks?limit=${limit}`),
  task: (id) => request('GET', `/api/tasks/${encodeURIComponent(id)}`),
  createTask: (body) => request('POST', '/api/tasks', body),
  pauseTask: (id, reason) => request('POST', `/api/tasks/${encodeURIComponent(id)}/pause`, { reason }),
  resumeTask: (id) => request('POST', `/api/tasks/${encodeURIComponent(id)}/resume`, {}),
  cancelTask: (id, reason) => request('POST', `/api/tasks/${encodeURIComponent(id)}/cancel`, { reason }),
  approveTask: (id, body) => request('POST', `/api/tasks/${encodeURIComponent(id)}/approve`, body),

  // --- image / video ------------------------------------------------------
  // Generation is a job: the POST returns a record (202) and the area polls it. The bytes are
  // fetched from the job the Core validated, never from a provider-supplied URL.
  generateImage: (body) => request('POST', '/api/image/generate', body),
  imageJobs: () => request('GET', '/api/image/jobs'),
  imageJob: (id) => request('GET', `/api/image/jobs/${encodeURIComponent(id)}`),
  deleteImageJob: (id) => request('DELETE', `/api/image/jobs/${encodeURIComponent(id)}`, {}),
  generateVideo: (body) => request('POST', '/api/video/generate', body),
  videoJobs: () => request('GET', '/api/video/jobs'),
  videoJob: (id) => request('GET', `/api/video/jobs/${encodeURIComponent(id)}`),
  deleteVideoJob: (id) => request('DELETE', `/api/video/jobs/${encodeURIComponent(id)}`, {}),
  cancelMediaJob: (jobId) => request('POST', `/api/media/jobs/${encodeURIComponent(jobId)}/cancel`, {}),
  cancelVideoJob: (jobId) => request('POST', `/api/video/jobs/${encodeURIComponent(jobId)}/cancel`, {}),
  // Direct URLs for an <img>/<video>/<audio> tag. Only valid for a succeeded job. Each is a literal
  // route so the client-path check can see the endpoint it names.
  artifactUrl: (jobId) => `/api/image/jobs/${encodeURIComponent(jobId)}/content`,
  imageArtifactUrl: (jobId) => `/api/image/jobs/${encodeURIComponent(jobId)}/content`,
  videoArtifactUrl: (jobId) => `/api/video/jobs/${encodeURIComponent(jobId)}/content`,
  mediaArtifactUrl: (jobId) => `/api/media/jobs/${encodeURIComponent(jobId)}/content`,
  // Unfiltered job list. /api/media/jobs does not filter by kind server-side; use
  // imageJobs/videoJobs for a filtered view.
  mediaJobs: (limit = 25) => request('GET', `/api/media/jobs?limit=${limit}`),

  // --- response styles -----------------------------------------------------
  styles: () => request('GET', '/api/styles'),
  setStyle: (style) => request('PUT', '/api/styles', { style }),

  // --- skills -------------------------------------------------------------
  skills: () => request('GET', '/api/skills'),
  skill: (name) => request('GET', `/api/skills/${encodeURIComponent(name)}`),
  installSkill: (body) => request('POST', '/api/skills', body),
  validateSkill: (name) => request('POST', `/api/skills/${encodeURIComponent(name)}/validate`, {}),
  setSkill: (name, body) => request('PATCH', `/api/skills/${encodeURIComponent(name)}`, body),
  rollbackSkill: (name, version) => request('POST', `/api/skills/${encodeURIComponent(name)}/rollback`, { version }),
  deleteSkill: (name) => request('DELETE', `/api/skills/${encodeURIComponent(name)}`, {}),
  measureSkill: (name, body) => request('POST', `/api/skills/${encodeURIComponent(name)}/measure`, body),

  // --- plugins ------------------------------------------------------------
  plugins: (state) => request('GET', `/api/plugins${state ? `?state=${encodeURIComponent(state)}` : ''}`),
  pluginCapabilities: () => request('GET', '/api/plugins/capabilities'),
  pluginMarketplace: (query = '', protocol = '') =>
    request('GET', `/api/plugins/marketplace?${new URLSearchParams({ query, protocol }.filter(([, v]) => v))}`),
  pluginMarketplaceOffer: (id) => request('GET', `/api/plugins/marketplace/${encodeURIComponent(id)}`),
  installMarketplacePlugin: (id) => request('POST', `/api/plugins/marketplace/${encodeURIComponent(id)}/install`, {}),
  // The trust store: which publisher keys this host has decided to trust. The route returns
  // key ids and labels, never key material.
  trustedKeys: () => request('GET', '/api/plugins/trust'),
  trustKey: (body) => request('POST', '/api/plugins/trust', body),
  untrustKey: (keyId) => request('DELETE', `/api/plugins/trust/${encodeURIComponent(keyId)}`, {}),
  validateManifest: (manifest) => request('POST', '/api/plugins/validate', manifest),
  connectPluginServer: (body) => request('POST', '/api/plugins/connect', body),
  installPlugin: (manifest) => request('POST', '/api/plugins/install', manifest),
  pluginPreflight: (id, capability, body = {}) =>
    request('POST', `/api/plugins/${encodeURIComponent(id)}/preflight`, { capability, ...body }),
  pluginInvoke: (id, capability, input = {}, body = {}) =>
    request('POST', `/api/plugins/${encodeURIComponent(id)}/invoke`, { capability, input, ...body }),
  setPluginState: (id, action) => request('POST', `/api/plugins/${encodeURIComponent(id)}/${action}`, {}),

  // --- MCP ----------------------------------------------------------------
  mcpServers: () => request('GET', '/api/mcp/servers'),
  connectMcpServer: (body) => request('POST', '/api/mcp/servers/connect', body),
  disconnectMcpServer: (server) => request('DELETE', `/api/mcp/servers/${encodeURIComponent(server)}`, {}),
  mcpTools: (params = {}) => {
    const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value))
    return request('GET', `/api/mcp/tools${query.toString() ? `?${query}` : ''}`)
  },
  mcpResources: () => request('GET', '/api/mcp/resources'),
  mcpPrompts: () => request('GET', '/api/mcp/prompts'),
  mcpPreflight: (server, tool, body = {}) => request('POST', '/api/mcp/preflight', { server, tool, ...body }),
  mcpCall: (server, tool, args = {}, body = {}) => request('POST', '/api/mcp/call', { server, tool, arguments: args, ...body }),
  mcpToggle: (server, enabled) => request('POST', `/api/mcp/servers/${encodeURIComponent(server)}/toggle`, { enabled }),
}

/**
 * Stream a chat completion as server-sent events.
 *
 * Calls `onEvent({ name, data })` for each frame. The backend emits `delta`,
 * `done`, `error` and `redaction`; a redaction frame means something that looked
 * like a credential was removed before the request left the machine, and the UI
 * shows that rather than hiding it.
 */
export async function streamChat(body, { onEvent, signal } = {}) {
  const response = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-aetheris-request': '1' },
    body: JSON.stringify(body),
    signal,
  })

  if (!response.ok || !response.body) {
    const text = await response.text().catch(() => '')
    let payload = null
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
    throw new ApiError(payload?.message ?? `stream failed with HTTP ${response.status}`, {
      status: response.status,
      code: payload?.error ?? 'stream_failed',
      limitation: payload?.limitation ?? null,
      route: payload?.route ?? null,
    })
  }

  const contentType = response.headers?.get('content-type')
  if (contentType && !/^text\/event-stream(?:;|$)/i.test(contentType)) {
    await response.body.cancel().catch(() => {})
    throw new ApiError('Core returned an unexpected stream format.', { code: 'stream_invalid' })
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const limit = 4 * 1024 * 1024 // bounded incomplete event, including multiline data
  let buffer = '', eventName = '', dataLines = [], frameSize = 0
  const invalid = () => new ApiError('Core returned an unreadable Chat event. Keep the draft and review before resending.', { code: 'stream_invalid' })
  const dispatch = () => {
    if (!dataLines.length) { eventName = ''; frameSize = 0; return false }
    const name = eventName || 'message'
    const raw = dataLines.join('\n')
    eventName = ''; dataLines = []; frameSize = 0
    // SSE allows extensions; only the documented Chat events affect the transcript.
    if (!['delta', 'done', 'error', 'redaction'].includes(name)) return false
    let data
    try { data = JSON.parse(raw) } catch { throw invalid() }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid()
    if (['delta', 'done'].includes(name) && typeof data.text !== 'string') throw invalid()
    if (name === 'redaction' && !Array.isArray(data.findings)) throw invalid()
    signal?.throwIfAborted()
    onEvent?.({ name, data })
    if (name === 'error') throw new ApiError('The Chat provider request failed.', { code: typeof data.error === 'string' ? data.error : 'request_failed', status: Number.isInteger(data.status) ? data.status : 0 })
    return name === 'done'
  }
  // An explicit listener also stops a pending read if a fetch implementation does
  // not propagate AbortSignal into the response body.
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    for (;;) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      signal?.throwIfAborted()
      if (done) {
        try { buffer += decoder.decode() } catch { throw invalid() }
        if (buffer === '\r' && dispatch()) return
        throw new ApiError('stream ended before a completion or error; keep the draft and retry', { code: 'stream_interrupted' })
      }
      try { buffer += decoder.decode(value, { stream: true }) } catch { throw invalid() }
      for (;;) {
        const boundary = buffer.search(/[\r\n]/)
        if (boundary === -1) break
        // A trailing CR may be the first half of CRLF across network chunks.
        if (buffer[boundary] === '\r' && boundary === buffer.length - 1) break
        const line = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + (buffer.slice(boundary, boundary + 2) === '\r\n' ? 2 : 1))
        frameSize += line.length
        if (frameSize > limit) throw invalid()
        if (!line) { if (dispatch()) return; continue }
        if (line.startsWith(':')) continue
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        const raw = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')
        if (field === 'event') eventName = raw
        if (field === 'data') dataLines.push(raw)
      }
      if (buffer.length + frameSize > limit) throw invalid()
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
