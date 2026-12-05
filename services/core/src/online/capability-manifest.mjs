// Machine-readable inventory for the supported Ragam/Aetheris API surface.
// This describes real handlers only. It is not a promise that a provider is
// live-qualified or that every provider supports every modality.
export const CAPABILITY_MANIFEST_VERSION = '1.0.0'

const entry = (id, method, path, scope, modality, options = {}) => Object.freeze({
  id,
  method,
  path,
  scope,
  modality,
  versioned: options.versioned ?? false,
  compatibility: options.compatibility ?? false,
  evidence: options.evidence ?? 'route_contract',
  availability: options.availability ?? 'implemented',
  auth: options.auth ?? 'bearer_or_session',
  ownerOnly: options.ownerOnly ?? false,
  streaming: options.streaming ?? false,
  job: options.job ?? false,
  description: options.description ?? id,
  binary: options.binary ?? false,
  deployment: options.deployment ?? 'all',
})

const operations = [
  entry('status', 'GET', '/api/v1/status', null, 'platform', { versioned: true, compatibility: true, description: 'Service version and measured readiness capabilities.' }),
  entry('usage.summary', 'GET', '/api/usage', 'usage.read', 'observability', { versioned: true, compatibility: true, description: 'Account-scoped usage summary.' }),
  entry('providers.list', 'GET', '/api/v1/providers', 'model.read', 'discovery', { versioned: true, compatibility: true, description: 'Provider catalogue, adapter state and qualification status.' }),
  entry('providers.detail', 'GET', '/api/v1/providers/{providerId}', 'model.read', 'discovery', { versioned: true, compatibility: true, description: 'One provider and its current adapter/readiness metadata.' }),
  entry('providers.wire', 'GET', '/api/v1/providers/{providerId}/wire', 'model.read', 'discovery', { versioned: true, compatibility: true, description: 'Implemented wire contract; pending wires return an explicit conflict.' }),
  entry('providers.connection.read', 'GET', '/api/providers/{providerId}/health', 'provider.read', 'administration', { description: 'Read details for a previously saved provider connection.' }),
  entry('providers.connection.configure', 'PUT', '/api/providers/{providerId}', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', availability: 'implemented_owner_only', description: 'Create or update a provider connection and credentials.' }),
  entry('providers.connection.remove', 'DELETE', '/api/providers/{providerId}', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', availability: 'implemented_owner_only', description: 'Remove a saved provider connection.' }),
  entry('models.list', 'GET', '/api/models', 'model.read', 'discovery', { description: 'Models returned by configured provider accounts; IDs are never invented.' }),
  entry('billing.statement', 'GET', '/api/billing/statement', 'usage.read', 'observability', { description: 'Account-private INR postpaid non-payable draft, with unrated usage and pagination.' }),
  entry('billing.config.read', 'GET', '/api/billing/config', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', description: 'INR model rates and customer credit policies; setup only, no processor or collection.' }),
  entry('billing.config.save', 'PUT', '/api/billing/config', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', description: 'Replace draft model pricing and customer policies using expectedRevision.' }),
  entry('billing.providerCosts', 'GET', '/api/billing/provider-costs', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', description: 'Observed provider-reported text cost estimates, separate from INR customer drafts.' }),
  entry('billing.manual.instructions', 'GET', '/api/billing/manual-upi', 'usage.read', 'observability', { description: 'Authenticated manual UPI instructions; no automatic confirmation.' }),
  entry('billing.manual.configure', 'PUT', '/api/billing/manual-upi', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', description: 'Privately configure manual UPI recipient and bounded PNG QR image using expectedRevision.' }),
  entry('billing.manual.qr', 'GET', '/api/billing/manual-upi/qr', 'usage.read', 'observability', { binary: true, description: 'Private no-store PNG, only when manual UPI is enabled.' }),
  entry('billing.manual.claims', 'GET', '/api/billing/manual-upi/claims', 'usage.read', 'observability', { description: 'Account-private payment claims; interactive owner sees review queue. Paginated by before.' }),
  entry('billing.manual.claim', 'POST', '/api/billing/manual-upi/claims', 'billing.claim', 'observability', { description: 'Submit own unverified payment reference and amount; never settles an invoice or credits a balance.' }),
  entry('billing.manual.review', 'POST', '/api/billing/manual-upi/claims/{claimId}/review', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', description: 'Owner bank-receipt attestation or rejection with revision protection; not gateway verification.' }),
  entry('chat.complete', 'POST', '/api/chat', 'chat.write', 'text', { description: 'Account-scoped Chat completion.' }),
  entry('chat.stream', 'POST', '/api/chat/stream', 'chat.write', 'text', { streaming: true, description: 'Streaming Chat completion with cancellation and bounded buffering.' }),
  entry('image.generate', 'POST', '/api/image/generate', 'image.write', 'image', { job: true, description: 'Native HSG by default or explicitly selected external adapter when policy allows.' }),
  entry('image.edit', 'POST', '/api/image/edit', 'image.write', 'image', { job: true, description: 'Image edit operation; implementation may refuse unsupported edit forms.' }),
  entry('image.understand', 'POST', '/api/image/understand', 'image.write', 'image', { description: 'Image understanding only when selected provider supports it.' }),
  entry('image.jobs', 'GET', '/api/image/jobs', 'image.write', 'image', { job: true, description: 'Account-scoped image jobs.' }),
  entry('video.generate', 'POST', '/api/video/generate', 'video.write', 'video', { job: true, description: 'Native HSG by default or explicitly selected external adapter when policy allows.' }),
  entry('video.storyboard', 'POST', '/api/video/storyboard', 'video.write', 'video', { job: true, description: 'Storyboard and video planning.' }),
  entry('video.understand', 'POST', '/api/video/understand', 'video.write', 'video', { description: 'Video understanding only when selected provider supports it.' }),
  entry('video.jobs', 'GET', '/api/video/jobs', 'video.write', 'video', { job: true, description: 'Account-scoped video jobs.' }),
  entry('voice.synthesize', 'POST', '/api/voice/synthesize', 'audio.write', 'audio', { job: true, description: 'Voice synthesis when a configured provider exposes the capability.' }),
  entry('voice.transcribe', 'POST', '/api/voice/transcribe', 'audio.write', 'audio', { description: 'Voice transcription when a configured provider exposes the capability.' }),
  entry('media.jobs', 'GET', '/api/media/jobs', 'media.read', 'media', { job: true, description: 'Account-scoped media job listing.' }),

  entry("capabilities", "GET", "/api/v1/capabilities", null, "discovery", {"ownerOnly": false}),
  entry("openapi", "GET", "/api/v1/openapi.json", null, "discovery", {"ownerOnly": false}),
  entry("qualification", "GET", "/api/v1/providers-qualification", null, "discovery", {"ownerOnly": false}),
  entry("config", "GET", "/api/config", null, "platform", {"ownerOnly": false}),
  entry("readiness", "GET", "/api/ready", null, "platform", {"ownerOnly": false}),
  entry("usage.events", "GET", "/api/usage/events", "usage.read", "platform", {"ownerOnly": false}),
  entry("connections.list", "GET", "/api/providers", "model.read", "platform", {"ownerOnly": false}),
  entry("connections.catalog", "GET", "/api/providers/catalog", "model.read", "platform", {"ownerOnly": false}),
  entry("klyvaron.status", "GET", "/api/klyvaron", "model.read", "platform", {"ownerOnly": false}),
  entry("klyvaron.processor", "GET", "/api/klyvaron/processor", "model.read", "platform", {"ownerOnly": false}),
  entry("klyvaron.process", "POST", "/api/klyvaron/process", "chat.write", "text", {"ownerOnly": false}),
  entry("memory.list", "GET", "/api/memory", "memory.read", "memory", {"ownerOnly": false}),
  entry("memory.remember", "POST", "/api/memory", "memory.write", "memory", {"ownerOnly": false}),
  entry("memory.export", "GET", "/api/memory/export", "memory.read", "memory", {"ownerOnly": false}),
  entry("memory.search", "GET", "/api/memory/search", "memory.read", "memory", {"ownerOnly": false}),
  entry("memory.propose", "POST", "/api/memory/candidates", "memory.write", "memory", {"ownerOnly": false}),
  entry("memory.decide", "POST", "/api/memory/candidates/{candidateId}/decide", "memory.write", "memory", {"ownerOnly": false}),
  entry("memory.forgetAll", "DELETE", "/api/memory/forget-all", "memory.write", "memory", {"ownerOnly": false}),
  entry("memory.update", "PATCH", "/api/memory/{memoryId}", "memory.write", "memory", {"ownerOnly": false}),
  entry("memory.forget", "DELETE", "/api/memory/{memoryId}", "memory.write", "memory", {"ownerOnly": false}),
  entry("knowledge.ingest", "POST", "/api/knowledge/ingest", "knowledge.write", "knowledge", {"ownerOnly": false}),
  entry("knowledge.search", "POST", "/api/knowledge/search", "knowledge.read", "knowledge", {"ownerOnly": false}),
  entry("knowledge.reindex", "POST", "/api/knowledge/reindex", "knowledge.write", "knowledge", {"ownerOnly": false}),
  entry("knowledge.stats", "GET", "/api/knowledge/stats", "knowledge.read", "knowledge", {"ownerOnly": false}),
  entry("knowledge.documents", "GET", "/api/knowledge/documents", "knowledge.read", "knowledge", {"ownerOnly": false}),
  entry("knowledge.purge", "DELETE", "/api/knowledge/documents/{documentId}", "knowledge.write", "knowledge", {"ownerOnly": false}),
  entry("sessions.create", "POST", "/api/sessions", "chat.write", "sessions", {"ownerOnly": false}),
  entry("sessions.list", "GET", "/api/sessions", "chat.write", "sessions", {"ownerOnly": false}),
  entry("sessions.recall", "GET", "/api/sessions/recall", "chat.write", "sessions", {"ownerOnly": false}),
  entry("sessions.get", "GET", "/api/sessions/{sessionId}", "chat.write", "sessions", {"ownerOnly": false}),
  entry("sessions.delete", "DELETE", "/api/sessions/{sessionId}", "chat.write", "sessions", {"ownerOnly": false}),
  entry("styles.list", "GET", "/api/styles", "chat.write", "styles", {"ownerOnly": false}),
  entry("styles.set", "PUT", "/api/styles", "chat.write", "styles", {"ownerOnly": false}),
  entry("plugins.list", "GET", "/api/plugins", "plugin.read", "tools", {"ownerOnly": false}),
  entry("plugins.capabilities", "GET", "/api/plugins/capabilities", "plugin.read", "tools", {"ownerOnly": false}),
  entry("plugins.marketplace", "GET", "/api/plugins/marketplace", "plugin.read", "tools", {"ownerOnly": false}),
  entry("plugins.offer", "GET", "/api/plugins/marketplace/{offerId}", "plugin.read", "tools", {"ownerOnly": false}),
  entry("plugins.validate", "POST", "/api/plugins/validate", "plugin.read", "tools", {"ownerOnly": false}),
  entry("plugins.discover", "POST", "/api/plugins/discover", "plugin.read", "tools", {"ownerOnly": false}),
  entry("plugins.preflight", "POST", "/api/plugins/{pluginId}/preflight", "tool.execute", "tools", {"ownerOnly": false}),
  entry("plugins.invoke", "POST", "/api/plugins/{pluginId}/invoke", "tool.execute", "tools", {"ownerOnly": false}),
  entry("mcp.servers", "GET", "/api/mcp/servers", "mcp.read", "tools", {"ownerOnly": false}),
  entry("mcp.tools", "GET", "/api/mcp/tools", "mcp.read", "tools", {"ownerOnly": false}),
  entry("mcp.resources", "GET", "/api/mcp/resources", "mcp.read", "tools", {"ownerOnly": false}),
  entry("mcp.prompts", "GET", "/api/mcp/prompts", "mcp.read", "tools", {"ownerOnly": false}),
  entry("mcp.preflight", "POST", "/api/mcp/preflight", "mcp.execute", "tools", {}),
  entry("mcp.call", "POST", "/api/mcp/call", "mcp.execute", "tools", {}),
  entry("workflow.plan", "POST", "/api/orchestration/plan", "workflow.read", "platform", {"ownerOnly": false}),
  entry("workflow.execute", "POST", "/api/orchestration/execute", "workflow.write", "platform", {"ownerOnly": false}),
  entry("keys.list", "GET", "/api/api-keys", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("api-keys.manage", "POST", "/api/api-keys", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("keys.revoke", "DELETE", "/api/api-keys/{keyId}", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("connections.active", "PUT", "/api/providers/active", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("models.select", "PUT", "/api/models/selection", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("models.probe", "POST", "/api/models/probe", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("connections.test", "POST", "/api/providers/{providerId}/test", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("connections.hardware", "GET", "/api/providers/{providerId}/hardware", "model.read", "platform", {"ownerOnly": false}),
  entry("connections.verify", "POST", "/api/providers/{providerId}/verify-inference", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("connections.accounts", "GET", "/api/providers/{providerId}/accounts", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("connections.addAccount", "POST", "/api/providers/{providerId}/accounts", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("image.job.get", "GET", "/api/image/jobs/{jobId}", "image.write", "image", {"ownerOnly": false, "job": true, "binary": false}),
  entry("image.job.content", "GET", "/api/image/jobs/{jobId}/content", "image.write", "image", {"ownerOnly": false, "job": true, "binary": true}),
  entry("image.job.delete", "DELETE", "/api/image/jobs/{jobId}", "image.write", "image", {"ownerOnly": false, "job": true, "binary": false}),
  entry("image.job.cancel", "POST", "/api/image/jobs/{jobId}/cancel", "image.write", "image", {"ownerOnly": false, "job": true, "binary": false}),
  entry("video.job.get", "GET", "/api/video/jobs/{jobId}", "video.write", "video", {"ownerOnly": false, "job": true, "binary": false}),
  entry("video.job.content", "GET", "/api/video/jobs/{jobId}/content", "video.write", "video", {"ownerOnly": false, "job": true, "binary": true}),
  entry("video.job.delete", "DELETE", "/api/video/jobs/{jobId}", "video.write", "video", {"ownerOnly": false, "job": true, "binary": false}),
  entry("video.job.cancel", "POST", "/api/video/jobs/{jobId}/cancel", "video.write", "video", {"ownerOnly": false, "job": true, "binary": false}),
  entry("voice.job.get", "GET", "/api/voice/jobs/{jobId}", "audio.write", "voice", {"ownerOnly": false, "job": true, "binary": false}),
  entry("voice.job.content", "GET", "/api/voice/jobs/{jobId}/content", "audio.write", "voice", {"ownerOnly": false, "job": true, "binary": true}),
  entry("voice.job.delete", "DELETE", "/api/voice/jobs/{jobId}", "audio.write", "voice", {"ownerOnly": false, "job": true, "binary": false}),
  entry("voice.job.cancel", "POST", "/api/voice/jobs/{jobId}/cancel", "audio.write", "voice", {"ownerOnly": false, "job": true, "binary": false}),
  entry("audio.job.get", "GET", "/api/audio/jobs/{jobId}", "audio.write", "audio", {"ownerOnly": false, "job": true, "binary": false}),
  entry("audio.job.content", "GET", "/api/audio/jobs/{jobId}/content", "audio.write", "audio", {"ownerOnly": false, "job": true, "binary": true}),
  entry("audio.job.delete", "DELETE", "/api/audio/jobs/{jobId}", "audio.write", "audio", {"ownerOnly": false, "job": true, "binary": false}),
  entry("audio.job.cancel", "POST", "/api/audio/jobs/{jobId}/cancel", "audio.write", "audio", {"ownerOnly": false, "job": true, "binary": false}),
  entry("media.job.get", "GET", "/api/media/jobs/{jobId}", "media.read", "media", {"ownerOnly": false, "job": true, "binary": false}),
  entry("media.job.content", "GET", "/api/media/jobs/{jobId}/content", "media.read", "media", {"ownerOnly": false, "job": true, "binary": true}),
  entry("media.job.delete", "DELETE", "/api/media/jobs/{jobId}", "media.write", "media", {"ownerOnly": false, "job": true, "binary": false}),
  entry("media.job.cancel", "POST", "/api/media/jobs/{jobId}/cancel", "media.write", "media", {"ownerOnly": false, "job": true, "binary": false}),
  entry("automation.list", "GET", "/api/automation", null, "orchestration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("automation.create", "POST", "/api/automation", null, "orchestration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("automation.get", "GET", "/api/automation/{workflowId}", null, "orchestration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("automation.plan", "POST", "/api/automation/{workflowId}/plan", null, "orchestration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("automation.run", "POST", "/api/automation/{workflowId}/run", null, "orchestration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("automation.delete", "DELETE", "/api/automation/{workflowId}", null, "orchestration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("plugins.admin.connect", "POST", "/api/plugins/connect", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("plugins.admin.marketplace.offerId.install", "POST", "/api/plugins/marketplace/{offerId}/install", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("plugins.admin.pluginId.enable", "POST", "/api/plugins/{pluginId}/enable", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("plugins.admin.pluginId.disable", "POST", "/api/plugins/{pluginId}/disable", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("plugins.admin.pluginId.uninstall", "POST", "/api/plugins/{pluginId}/uninstall", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("mcp.admin.servers.connect", "POST", "/api/mcp/servers/connect", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("mcp.admin.servers.serverId.toggle", "POST", "/api/mcp/servers/{serverId}/toggle", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.catalog", "GET", "/api/provider-auth/catalog", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.openrouter.start", "POST", "/api/provider-auth/openrouter/start", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.google.adc", "POST", "/api/provider-auth/google/adc", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.entra.cli", "POST", "/api/provider-auth/microsoft-entra/azure-cli", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.github.status", "GET", "/api/provider-auth/github-app/status", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.github.probe", "POST", "/api/provider-auth/github-app/installations/{installationId}/probe", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.github.revoke", "POST", "/api/provider-auth/github-app/installations/{installationId}/revoke-tokens", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.cloudflare.revoke", "POST", "/api/provider-auth/cloudflare-access/revoke-user", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("provider.oauth", "POST", "/api/provider-auth/{providerId}/start", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.oauth.accounts", "GET", "/api/provider-auth/{providerId}/accounts", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.oauth.probe", "POST", "/api/provider-auth/{providerId}/accounts/{accountId}/probe", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.oauth.refresh", "POST", "/api/provider-auth/{providerId}/accounts/{accountId}/refresh", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.oauth.revoke", "DELETE", "/api/provider-auth/{providerId}/accounts/{accountId}", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("auth.entra.revoke", "POST", "/api/provider-auth/microsoft-entra/accounts/{accountId}/revoke-all-sessions", null, "administration", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("skills.list", "GET", "/api/skills", "chat.write", "text", {"ownerOnly": false}),
  entry("skills.install", "POST", "/api/skills", null, "text", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("skills.get", "GET", "/api/skills/{skillId}", "chat.write", "text", {"ownerOnly": false}),
  entry("skills.validate", "POST", "/api/skills/{skillId}/validate", null, "text", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),

  entry("local.status", "GET", "/api/runtime", "model.read", "platform", {"ownerOnly": false, "deployment": "local"}),
  entry("local.probe", "POST", "/api/runtime/probe", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only", "deployment": "local"}),
  entry("local.workspace.read", "GET", "/api/workspace/read", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only", "deployment": "local"}),
  entry("local.workspace.preview", "POST", "/api/workspace/preview", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only", "deployment": "local"}),
  entry("local.workspace.apply", "POST", "/api/workspace/{approvalId}/apply", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only", "deployment": "local"}),
  entry("local.workspace.rollback", "POST", "/api/workspace/{approvalId}/rollback", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only", "deployment": "local"}),
  entry("owner.mcp.remove", "DELETE", "/api/mcp/servers/{serverId}", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("owner.skills.measure", "POST", "/api/skills/{skillId}/measure", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("owner.skills.rollback", "POST", "/api/skills/{skillId}/rollback", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("owner.skills.update", "PATCH", "/api/skills/{skillId}", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
  entry("owner.skills.remove", "DELETE", "/api/skills/{skillId}", null, "platform", {"ownerOnly": true, "auth": "interactive_owner", "availability": "implemented_owner_only"}),
]

const object = { type: 'object', additionalProperties: true }
const promptSchema = { ...object, properties: { prompt: { type: 'string', maxLength: 4000 }, model: { type: 'string', minLength: 1, maxLength: 256 }, localOnly: { type: 'boolean' }, messages: { type: 'array', maxItems: 200, items: object } } }
const billingRateSchema = { type: 'object', additionalProperties: false, required: ['provider', 'model', 'inputPaisePerMillion', 'outputPaisePerMillion'], properties: {
  provider: { type: 'string', minLength: 1, maxLength: 240 }, model: { type: 'string', minLength: 1, maxLength: 240 },
  inputPaisePerMillion: { type: 'integer', minimum: 0, maximum: 100000000 }, outputPaisePerMillion: { type: 'integer', minimum: 0, maximum: 100000000 },
} }
const billingConfigSchema = { type: 'object', required: ['expectedRevision', 'rates', 'customers'], additionalProperties: false, properties: {
  expectedRevision: { type: 'integer', minimum: 0 }, rates: { type: 'array', maxItems: 200, items: billingRateSchema },
  customers: { type: 'array', maxItems: 1000, items: { type: 'object', additionalProperties: false, required: ['accountId', 'creditLimitPaise'], properties: { accountId: { type: 'string', minLength: 1, maxLength: 240 }, creditLimitPaise: { type: 'integer', minimum: 0, maximum: 100000000 } } } },
} }
const manualUpiSchemas = {
  'billing.manual.configure': { type: 'object', additionalProperties: false, required: ['expectedRevision', 'enabled', 'recipientName'], properties: {
    expectedRevision: { type: 'integer', minimum: 0 }, enabled: { type: 'boolean' }, recipientName: { type: 'string', minLength: 1, maxLength: 120 }, qrBase64: { type: 'string', maxLength: 700000, contentEncoding: 'base64', description: 'PNG only, decoded maximum 512 KiB. Omit to retain existing QR.' },
  } },
  'billing.manual.claim': { type: 'object', additionalProperties: false, required: ['expectedRevision', 'amountPaise', 'reference'], properties: {
    expectedRevision: { type: 'integer', minimum: 0 }, amountPaise: { type: 'integer', minimum: 1, maximum: 100000000 }, reference: { type: 'string', pattern: '^[A-Za-z0-9]{8,40}$' },
  } },
  'billing.manual.review': { type: 'object', additionalProperties: false, required: ['expectedRevision', 'decision'], properties: {
    expectedRevision: { type: 'integer', minimum: 0 }, decision: { enum: ['confirm', 'reject'] }, bankReceiptChecked: { type: 'boolean' }, verifiedAmountPaise: { type: 'integer', minimum: 1, maximum: 100000000 }, verifiedReference: { type: 'string', pattern: '^[A-Za-z0-9]{8,40}$' },
  }, allOf: [{ if: { properties: { decision: { const: 'confirm' } } }, then: { required: ['bankReceiptChecked', 'verifiedAmountPaise', 'verifiedReference'], properties: { bankReceiptChecked: { const: true } } } }] },
}
const billingResponseSchema = { type: 'object', required: ['status', 'currency', 'mode', 'processor', 'paymentsEnabled', 'collectionsEnabled', 'creditLimitsEnforced'], properties: {
  status: { const: 'setup_only' }, currency: { const: 'INR' }, mode: { const: 'postpaid' }, processor: { type: 'null' },
  paymentsEnabled: { const: false }, collectionsEnabled: { const: false }, creditLimitsEnforced: { const: false },
}, additionalProperties: true }
const billingPeriodParameter = { name: 'period', in: 'query', required: false, schema: { type: 'string', pattern: '^20[0-9]{2}-(0[1-9]|1[0-2])$' }, description: 'UTC month; defaults to the current month.' }
const freeze = (value) => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value) } return value }
export const CAPABILITY_MANIFEST = freeze(operations.map((operation) => ({
  ...operation,
  versioned: true, compatibility: true,
  nativePath: operation.path.startsWith('/api/v1/') ? null : operation.path,
  versionedPath: operation.path.startsWith('/api/v1/') ? operation.path : operation.path.replace(/^\/api\/providers(?=\/|$)/, '/api/connections').replace('/api/', '/api/v1/'),
  requestSchema: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(operation.method)
    ? (manualUpiSchemas[operation.id] ?? (operation.id === 'billing.config.save' ? billingConfigSchema : /^(chat|image|video)\./.test(operation.id) && !operation.id.includes('.job.') ? promptSchema : object)) : null,
  responseSchema: operation.binary ? { type: 'string', format: 'binary' } : operation.id.startsWith('billing.manual.') ? object : operation.id.startsWith('billing.') ? billingResponseSchema : operation.id === 'qualification' ? { type: 'array', items: object } : object,
  ...(operation.id === 'billing.statement' ? { queryParameters: [billingPeriodParameter, { name: 'before', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }] } : operation.id === 'billing.providerCosts' ? { queryParameters: [billingPeriodParameter] } : {}),
  ...(operation.id === 'billing.manual.claims' ? { queryParameters: [{ name: 'before', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }] } : {}),
  supportedVersions: ['v1'],
  deprecated: false,
})))
const compile = (template) => new RegExp('^' + template.split('/').map((part) => part.startsWith('{') ? '([^/]+)' : part.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('/') + '$')
const routes = CAPABILITY_MANIFEST.flatMap((operation) => [...new Set([operation.path, operation.versionedPath])].map((template) => ({ operation, pattern: compile(template) })))
// Static routes precede parameterized routes, so /memory/export is never a memoryId.
routes.sort((a, b) => (a.pattern.source.match(/\(\[/g)?.length ?? 0) - (b.pattern.source.match(/\(\[/g)?.length ?? 0))
export function normalizeApiPath(path) { return path.replace(/^\/api\/(?:aetheris\/)?v1(?=\/|$)/, '/api/v1') }
export function resolveCapability(method, path) {
  const normalized = normalizeApiPath(path)
  return routes.find(({ operation, pattern }) => operation.method === method && pattern.test(normalized))?.operation ?? null
}
export function nativeOperationPath(method, path) {
  const normalized = normalizeApiPath(path)
  const operation = resolveCapability(method, normalized)
  if (!operation?.nativePath || !normalized.startsWith('/api/v1/')) return normalized
  const values = compile(operation.versionedPath).exec(normalized)?.slice(1) ?? []
  return operation.nativePath.replace(/\{[^}]+\}/g, () => values.shift())
}
export function getCapability(id) { return CAPABILITY_MANIFEST.find((item) => item.id === id) ?? null }
export function listCapabilities({ modality, availability, includeOwnerOnly = true } = {}) {
  return CAPABILITY_MANIFEST.filter((item) => (!modality || item.modality === modality) && (!availability || item.availability === availability) && (includeOwnerOnly || !item.ownerOnly))
}
export function capabilityReport() {
  return { manifestVersion: CAPABILITY_MANIFEST_VERSION, count: CAPABILITY_MANIFEST.length, implemented: CAPABILITY_MANIFEST.length, ownerOnly: CAPABILITY_MANIFEST.filter((x) => x.ownerOnly).length, streaming: CAPABILITY_MANIFEST.filter((x) => x.streaming).length, jobBased: CAPABILITY_MANIFEST.filter((x) => x.job).length, providerLiveVerification: 'reported_separately_per_provider' }
}
