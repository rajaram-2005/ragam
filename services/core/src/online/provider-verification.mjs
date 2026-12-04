// Persist only this finite schema. Never spread provider errors, tokens or arbitrary
// response objects into the public verification report.
export const CONNECTION_STATES = Object.freeze(['not_configured', 'authorization_pending', 'credential_saved', 'connection_testing', 'authenticated', 'models_discovered', 'inference_verified', 'expired', 'revocation_pending', 'disconnected', 'connection_failed', 'adapter_pending'])
const timestamp = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null
const field = (value, choices, fallback) => choices.includes(value) ? value : fallback
export function normaliseConnectionCheck(value = {}) {
  value ??= {}
  return {
    state: field(value.state, CONNECTION_STATES, 'credential_saved'),
    authentication: field(value.authentication, ['not_checked', 'not_separately_verified', 'accepted', 'rejected', 'not_required', 'expired'], 'not_checked'),
    endpoint: field(value.endpoint, ['not_checked', 'reachable', 'failed'], 'not_checked'),
    discovery: field(value.discovery, ['not_checked', 'provider_endpoint', 'adapter_catalogue', 'failed'], 'not_checked'),
    inference: field(value.inference, ['not_checked', 'verified', 'failed'], 'not_checked'),
    tokenExpiresAt: timestamp(value.tokenExpiresAt),
    lastAttemptAt: timestamp(value.lastAttemptAt), lastSuccessAt: timestamp(value.lastSuccessAt),
    lastFailureAt: timestamp(value.lastFailureAt), errorCategory: field(value.errorCategory, ERROR_CATEGORIES, null),
  }
}
export const ERROR_CATEGORIES = Object.freeze(['authentication', 'quota', 'rate_limit', 'endpoint', 'timeout', 'invalid_response', 'configuration', 'cancelled', 'provider'])
export function errorCategory(error) {
  const code = String(error?.code ?? '')
  if (/auth|credential|expired/.test(code)) return 'authentication'
  if (/quota|billing/.test(code)) return 'quota'
  if (/rate_limit/.test(code)) return 'rate_limit'
  if (/timeout/.test(code)) return 'timeout'
  if (/endpoint|network|ECONN|ENOTFOUND/.test(code)) return 'endpoint'
  if (/invalid_model|invalid_completion|response|model_list|no_models_available/.test(code)) return 'invalid_response'
  if (/cancel/.test(code)) return 'cancelled'
  if (/config|provider_changed/.test(code)) return 'configuration'
  return 'provider'
}
export function connectionHealth(provider, record, { testing = false, authorizationPending = false } = {}) {
  if (provider.status === 'pending') return { ...normaliseConnectionCheck(), state: 'adapter_pending' }
  if (!record) return { ...normaliseConnectionCheck(), state: authorizationPending ? 'authorization_pending' : 'not_configured' }
  const check = normaliseConnectionCheck(record.connectionCheck)
  if (record.credentialExpiresAt && Date.parse(record.credentialExpiresAt) <= Date.now()) return { ...check, state: 'expired', authentication: 'expired' }
  if (testing) return { ...check, state: 'connection_testing' }
  // Successful normal inference is independently recorded by the existing Chat path.
  if (Object.keys(record.verified ?? {}).length && !['connection_failed', 'expired'].includes(check.state)) return { ...check, state: 'inference_verified', inference: 'verified' }
  return check
}

export function normaliseProviderUsage(value) {
  if (!value || typeof value !== 'object') return null
  const amount = (number) => typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : null
  return { usageUsd: amount(value.usageUsd), limitUsd: amount(value.limitUsd), remainingUsd: amount(value.remainingUsd), observedAt: timestamp(value.observedAt) }
}
