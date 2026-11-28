import { wireFor } from './wires/index.mjs'
import { ENDPOINT_FOR_WIRE } from './endpoint-instructions.mjs'

// An extension of catalogue descriptors, never another provider list. Entries without a
// qualified browser contract remain key/structured-credential flows, not pretend OAuth.
export const AUTH_CLASSIFICATIONS = Object.freeze([
  'oauth_supported', 'cloud_identity_supported', 'client_credentials_supported',
  'api_key_required', 'service_account_required', 'local_endpoint',
  'manual_configuration', 'authentication_unknown', 'adapter_pending',
])
const LOCAL = new Set(['ollama', 'llamacpp', 'vllm', 'localai', 'comfyui', 'diffusers'])
const PORTALS = Object.freeze({
  openai: 'https://platform.openai.com/api-keys', 'openai-images': 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/', gemini: 'https://aistudio.google.com/apikey',
  'gemini-images': 'https://aistudio.google.com/apikey', veo: 'https://aistudio.google.com/apikey',
  openrouter: 'https://openrouter.ai/keys', firefly: 'https://developer.adobe.com/console/home',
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
  const wire = provider.wire ? wireFor(provider.wire) : null
  const local = LOCAL.has(provider.id)
  const pending = !wire || provider.status === 'pending'
  const classification = pending ? 'adapter_pending'
    : local ? 'local_endpoint'
      : provider.id === 'openrouter' ? 'oauth_supported'
        : provider.credential === 'client_credentials' ? 'client_credentials_supported'
          : provider.credential === 'service_account' ? 'service_account_required'
            : provider.credential === 'aws_credentials' ? 'manual_configuration'
              : provider.credential === 'api_key' ? 'api_key_required' : 'authentication_unknown'
  const endpoint = provider.id === 'ollama' ? { placeholder: 'http://<core-host>:11434/v1', hint: 'Ollama must be running and reachable from Core. Trust this exact origin explicitly.' } : provider.id === 'llamacpp' ? { placeholder: 'http://<core-host>:8080/v1', hint: 'Start llama-server separately and trust its exact origin. Optional key only if configured on that runtime.' } : ENDPOINT_FOR_WIRE[provider.wire] ?? ENDPOINT_FOR_WIRE[provider.wire === 'gemini_images' ? 'gemini_generate' : ''] ?? null
  const candidate = local ? null : wire?.defaultBaseUrl ?? endpoint?.placeholder
  const apiBaseUrl = candidate && !/[<>]/.test(candidate) && !candidate.includes('example.com') ? candidate : null
  const modelSource = pending ? 'unavailable' : Array.isArray(wire?.MODELS) ? 'adapter_catalogue' : 'provider_endpoint'
  const instructions = pending ? 'This catalogue entry has no supported HTTP adapter. It cannot be connected.'
    : local ? 'Start this runtime separately. Enter its Core-reachable URL. The operator must trust its exact origin; connecting does not install a runtime or model.'
      : provider.id === 'vertex' ? 'Use a least-privileged Google service account JSON key, or enable the separate Core-host Google ADC credential source for this Vertex AI connection. ADC uses the installed gcloud identity; it is not a browser OAuth grant.'
        : provider.id === 'azure-openai' ? 'Use the resource API key, or enable the separate Core-host Azure CLI credential chain for this Azure OpenAI connection. Set the actual resource endpoint and tenant ID. CLI credential acquisition and inference remain distinct from Microsoft Graph identity grants.'
        : provider.credential === 'aws_credentials' ? 'Use short-lived IAM credentials as a structured JSON document, or enable the separate Core-host AWS IAM Identity Center CLI profile for this Bedrock connection. The CLI profile must first be configured with aws configure sso and authenticated with aws sso login. The stock Core image does not include the AWS CLI.'
          : provider.credential === 'client_credentials' ? 'Create an Adobe Developer Console project with Firefly Services and OAuth Server-to-Server. Enter clientId and clientSecret JSON. Core exchanges and caches the access token; a consumer Adobe login is not an API credential.'
            : 'Open the official developer documentation, create an API credential with the required API permissions, then return here and paste it. Consumer subscriptions do not imply API access. Never enter your website password, browser cookies or session tokens.'
  return Object.freeze({
    providerId: provider.id, displayName: provider.label,
    category: local ? 'local' : wire?.modality ?? 'chat', modality: pending ? null : wire?.modality ?? 'chat',
    classification, credentialType: provider.credential, portalUrl: PORTALS[provider.id] ?? provider.docsUrl,
    portalKind: PORTALS[provider.id] ? 'developer_console' : 'developer_documentation',
    docsUrl: provider.docsUrl, apiBaseUrl, endpoint, instructions,
    configurationFields: provider.id === 'fireworks' ? ['accountId'] : [],
    cloudIdentityMode: provider.id === 'vertex' ? Object.freeze({ mode: 'google_adc', label: 'Google ADC / workload identity via Core host', operatorFlag: 'AETHERIS_GOOGLE_ADC_ENABLED', audience: 'Vertex AI' })
      : provider.id === 'azure-openai' ? Object.freeze({ mode: 'entra_azure_cli', label: 'Microsoft Entra Azure CLI credential chain', operatorFlag: 'AETHERIS_ENTRA_INFERENCE_ENABLED', audience: 'Azure Cognitive Services' })
        : provider.id === 'bedrock' ? Object.freeze({ mode: 'aws_iam_identity_center', label: 'AWS IAM Identity Center CLI profile', operatorFlag: 'AETHERIS_AWS_IAM_IDENTITY_CENTER_ENABLED', audience: 'Amazon Bedrock' }) : null,
    wire: provider.wire, integrationStatus: provider.status,
    liveVerification: provider.liveVerification ?? 'not_verified',
    modelSource, authenticationProbe: provider.id === 'openrouter' ? 'key_info' : provider.id === 'firefly' ? 'client_credentials_exchange' : 'not_separately_qualified',
    oauth: provider.id === 'openrouter' ? OPENROUTER_OAUTH : null,
    refreshSupported: false, revocationSupported: false,
    billingNotice: local ? 'No vendor price or hardware availability is inferred. Your runtime, licensing and operating costs apply.' : 'Vendor API charges and entitlements apply. No balance, quota or free tier is inferred. Tests never generate paid images or video.',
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
