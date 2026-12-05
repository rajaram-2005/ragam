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
  description: options.description ?? '',
})

export const CAPABILITY_MANIFEST = Object.freeze([
  entry('status', 'GET', '/api/v1/status', null, 'platform', { versioned: true, compatibility: true, description: 'Service version and measured readiness capabilities.' }),
  entry('usage.summary', 'GET', '/api/v1/usage', 'usage.read', 'observability', { versioned: true, compatibility: true, description: 'Account-scoped usage summary.' }),
  entry('providers.list', 'GET', '/api/v1/providers', 'model.read', 'discovery', { versioned: true, compatibility: true, description: 'Provider catalogue, adapter state and qualification status.' }),
  entry('providers.detail', 'GET', '/api/v1/providers/{providerId}', 'model.read', 'discovery', { versioned: true, compatibility: true, description: 'One provider and its current adapter/readiness metadata.' }),
  entry('providers.wire', 'GET', '/api/v1/providers/{providerId}/wire', 'model.read', 'discovery', { versioned: true, compatibility: true, description: 'Implemented wire contract; pending wires return an explicit conflict.' }),
  entry('providers.connection.read', 'GET', '/api/providers/{providerId}/health', 'provider.read', 'administration', { auth: 'owner_session', description: 'Read details for a previously saved provider connection.' }),
  entry('providers.connection.configure', 'PUT', '/api/providers/{providerId}', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', availability: 'implemented_owner_only', description: 'Create or update a provider connection and credentials.' }),
  entry('providers.connection.remove', 'DELETE', '/api/providers/{providerId}', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', availability: 'implemented_owner_only', description: 'Remove a saved provider connection.' }),
  entry('models.list', 'GET', '/api/models', 'model.read', 'discovery', { description: 'Models returned by configured provider accounts; IDs are never invented.' }),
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
  entry('knowledge.routes', 'ANY', '/api/knowledge/{...}', 'knowledge.read|knowledge.write', 'knowledge', { description: 'Existing context routes; exact methods are validated by the route handler.' }),
  entry('memory.routes', 'ANY', '/api/memory/{...}', 'memory.read|memory.write', 'memory', { description: 'Existing account-scoped memory routes.' }),
  entry('files.routes', 'ANY', '/api/files/{...}', 'file.read|file.write', 'files', { description: 'Existing account-scoped file routes.' }),
  entry('plugins.routes', 'ANY', '/api/plugins/{...}', 'plugin.read', 'tools', { description: 'Existing plugin discovery/validation routes; execution is not implicit.' }),
  entry('mcp.routes', 'ANY', '/api/mcp/{...}', 'mcp.read|mcp.execute', 'tools', { description: 'Existing MCP routes; external actions remain policy- and approval-gated.' }),
  entry('tools.routes', 'ANY', '/api/tools/{...}', 'tool.discover|tool.execute', 'tools', { description: 'Existing tool routes; execution remains bounded and authorized.' }),
  entry('workflow.routes', 'ANY', '/api/orchestration/{...}', 'workflow.read|workflow.write', 'orchestration', { description: 'Existing orchestration and automation routes.' }),
  
  entry('provider.oauth', 'ANY', '/api/provider-auth/{...}', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', availability: 'implemented_owner_only', description: 'OAuth grants and provider credentials remain owner-session-only.' }),
  entry('api-keys.manage', 'ANY', '/api/api-keys{...}', null, 'administration', { ownerOnly: true, auth: 'interactive_owner', availability: 'implemented_owner_only', description: 'Issue/list/revoke API keys from an interactive owner session.' }),
])

const BY_ID = new Map(CAPABILITY_MANIFEST.map((item) => [item.id, item]))

export function getCapability(id) {
  return BY_ID.get(id) ?? null
}

export function listCapabilities({ modality, availability, includeOwnerOnly = true } = {}) {
  return CAPABILITY_MANIFEST.filter((item) =>
    (!modality || item.modality === modality)
    && (!availability || item.availability === availability)
    && (includeOwnerOnly || !item.ownerOnly))
}

export function capabilityReport() {
  const implemented = CAPABILITY_MANIFEST.filter((item) => item.availability.startsWith('implemented'))
  return Object.freeze({
    manifestVersion: CAPABILITY_MANIFEST_VERSION,
    count: CAPABILITY_MANIFEST.length,
    implemented: implemented.length,
    ownerOnly: CAPABILITY_MANIFEST.filter((item) => item.ownerOnly).length,
    streaming: CAPABILITY_MANIFEST.filter((item) => item.streaming).length,
    jobBased: CAPABILITY_MANIFEST.filter((item) => item.job).length,
    providerLiveVerification: 'reported_separately_per_provider',
  })
}
