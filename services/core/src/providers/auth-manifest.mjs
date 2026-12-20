import { wireFor } from './wires/index.mjs'
import { ENDPOINT_FOR_WIRE } from './endpoint-instructions.mjs'

// An extension of catalogue descriptors, never another provider list. Entries without a
// qualified browser contract remain key/structured-credential flows, not pretend OAuth.
export const AUTH_CLASSIFICATIONS = Object.freeze([
  'oauth_supported', 'cloud_identity_supported',
  'api_key_required', 'service_account_required', 'local_endpoint',
  'manual_configuration', 'authentication_unknown', 'adapter_pending',
])
const LOCAL = new Set(['ollama', 'llamacpp', 'vllm', 'localai'])
const PORTALS = Object.freeze({
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/', gemini: 'https://aistudio.google.com/apikey',
  openrouter: 'https://openrouter.ai/keys',
  huggingface: 'https://huggingface.co/settings/tokens',
})
export const OPENROUTER_OAUTH = Object.freeze({
  protocol: 'openrouter_pkce_key',
  authorizationEndpoint: 'https://openrouter.ai/auth',
  tokenEndpoint: 'https://openrouter.ai/api/v1/auth/keys',
  scopes: [], pkce: 'S256', refreshSupported: false, revocationSupported: false,
  redirectPath: '/api/provider-auth/openrouter/callback',
  docsUrl: 'https://openrouter.ai/docs/guides/overview/auth/oauth',
  documentationReviewedAt: '2026-11-28',
  result: 'api_key',
})

export function authenticationManifest(provider) {
  const pending = !provider.wire || provider.status === 'pending'
  // A pending catalogue record has no adapter contract. Keep it visible but do not ask
  // wireFor() to resolve it and do not manufacture API-key instructions or endpoint hints.
  if (pending) return Object.freeze({
    providerId: provider.id, displayName: provider.label,
    category: provider.category, modality: null,
    classification: 'adapter_pending', credentialType: provider.credential,
    portalUrl: provider.docsUrl, portalKind: 'developer_documentation',
    docsUrl: provider.docsUrl, apiBaseUrl: null, endpoint: null,
    instructions: 'This catalogue entry has no supported HTTP adapter. It cannot be connected.',
    configurationFields: [], wire: null, integrationStatus: 'pending',
    liveVerification: 'not_verified', modelSource: 'unavailable',
    authenticationProbe: 'not_available', oauth: null,
    refreshSupported: false, revocationSupported: false,
    billingNotice: 'No request can be sent because no adapter is implemented.',
    credentialReuse: 'explicit_separate_credentials',
    documentationEvidence: { source: 'existing_adapter_references', url: provider.docsUrl, linksLiveChecked: false },
  })
  const wire = wireFor(provider.wire)
  const local = LOCAL.has(provider.id)
  const classification = pending ? 'adapter_pending'
    : local ? 'local_endpoint'
      : provider.id === 'openrouter' ? 'oauth_supported'
        : provider.credential === 'service_account' ? 'service_account_required'
            : provider.credential === 'aws_credentials' ? 'manual_configuration'
              : provider.credential === 'api_key' ? 'api_key_required' : 'authentication_unknown'
  const endpoint = provider.id === 'ollama' ? { placeholder: 'http://<core-host>:11434/v1', hint: 'Ollama must be running and reachable from Core. Trust this exact origin explicitly.' } : provider.id === 'llamacpp' ? { placeholder: 'http://<core-host>:8080/v1', hint: 'Start llama-server separately and trust its exact origin. Optional key only if configured on that runtime.' } : ENDPOINT_FOR_WIRE[provider.wire] ?? null
  const candidate = local ? null : wire?.defaultBaseUrl ?? endpoint?.placeholder
  const apiBaseUrl = candidate && !/[<>]/.test(candidate) && !candidate.includes('example.com') ? candidate : null
  const modelSource = pending ? 'unavailable' : Array.isArray(wire?.MODELS) ? 'adapter_catalogue' : 'provider_endpoint'
  const instructions = pending ? 'This catalogue entry has no supported HTTP adapter. It cannot be connected.'
    : local ? 'Start this runtime separately. Enter its Core-reachable URL. The operator must trust its exact origin; connecting does not install a runtime or model.'
      : provider.credential === 'service_account' ? 'Use a least-privileged Google service account authorized for Vertex AI. Paste its validated JSON key. Application Default Credentials and browser login are not implemented by this wire.'
        : provider.credential === 'aws_credentials' ? 'Use short-lived credentials from an IAM role or IAM Identity Center (never root keys). Enter accessKeyId, secretAccessKey, sessionToken and region as JSON. Renew temporary credentials before expiry. Browser/SSO completion is not implemented.'
          : 'Open the official developer documentation, create an API credential with the required API permissions, then return here and paste it. Consumer subscriptions do not imply API access. Never enter your website password, browser cookies or session tokens.'
  return Object.freeze({
    providerId: provider.id, displayName: provider.label,
    category: local ? 'local' : wire?.modality ?? 'chat', modality: pending ? null : wire?.modality ?? 'chat',
    classification, credentialType: provider.credential, portalUrl: PORTALS[provider.id] ?? provider.docsUrl,
    portalKind: PORTALS[provider.id] ? 'developer_console' : 'developer_documentation',
    docsUrl: provider.docsUrl, apiBaseUrl, endpoint, instructions,
    configurationFields: provider.id === 'fireworks' ? ['accountId'] : [],
    wire: provider.wire, integrationStatus: provider.status,
    liveVerification: provider.liveVerification ?? 'not_verified',
    modelSource, authenticationProbe: provider.id === 'openrouter' ? 'key_info' : 'not_separately_qualified',
    oauth: provider.id === 'openrouter' ? OPENROUTER_OAUTH : null,
    refreshSupported: false, revocationSupported: false,
    billingNotice: local ? 'No vendor price or hardware availability is inferred. Your runtime, licensing and operating costs apply.' : 'Vendor API charges and entitlements apply. No balance, quota or free tier is inferred. Native HSG image/video generation is a first-party engine served directly by Core (registered as a first-party ready provider), not a vendor connection, and carries no vendor billing.',
    // Deliberately no implicit shared credential groups: scope/account compatibility
    // has not been established by this installation.
    credentialReuse: 'explicit_separate_credentials',
    documentationEvidence: { source: 'existing_adapter_references', url: provider.docsUrl, linksLiveChecked: false },
  })
}

export function validateAuthenticationManifests(providers) {
  const problems = []
  const ids = new Set()
  for (const provider of providers) {
    const entry = authenticationManifest(provider)
    if (ids.has(entry.providerId)) problems.push(`${entry.providerId}: duplicate`)
    ids.add(entry.providerId)
    if (!AUTH_CLASSIFICATIONS.includes(entry.classification)) problems.push(`${entry.providerId}: invalid classification`)
    for (const field of ['portalUrl', 'docsUrl']) {
      try {
        const url = new URL(entry[field])
        if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw Error()
      } catch { problems.push(`${entry.providerId}: invalid ${field}`) }
    }
    if (provider.status === 'pending' && entry.classification !== 'adapter_pending') problems.push(`${entry.providerId}: pending adapter promoted`)
  }
  return { valid: problems.length === 0, problems }
}
