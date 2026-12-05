// Pure view logic. Provider identities, classifications, endpoints and capabilities
// always come from Core's catalogue, never a second frontend provider list.
export const readableState = (value) => String(value ?? 'not_checked').replaceAll('_', ' ')
export function filterConnections(providers, { search = '', category = '', authentication = '', status = '' } = {}) {
  const query = search.trim().toLocaleLowerCase()
  return providers.filter((provider) => {
    const auth = provider.authentication ?? {}
    return (!query || `${provider.label} ${provider.id}`.toLocaleLowerCase().includes(query))
      && (!category || auth.category === category || auth.modality === category)
      && (!authentication || auth.classification === authentication)
      && (!status || provider.health?.state === status)
  })
}
export function officialLink(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null } catch { return null }
}

const RECOVERY = Object.freeze({
  authentication: 'Review or replace the credential in this provider’s official portal, then test again.',
  quota: 'Check this provider account’s billing and quota. Ragam will not buy credits or switch providers.',
  rate_limit: 'Wait for the provider rate limit to recover, then retry explicitly.',
  endpoint: 'Check the API base URL, runtime availability and exact trusted origin on Core.',
  timeout: 'Check the endpoint and runtime load. Retry explicitly or adjust the bounded timeout.',
  invalid_response: 'Check the API base and adapter compatibility. No replacement model was selected.',
  configuration: 'Refresh these settings and review the current connection before retrying.',
  cancelled: 'The check was cancelled. Retry only when you choose.',
  provider: 'The provider check failed. Review its official status and your connection settings.',
})

/** Derive setup from observed metadata only; never probe, select, download or infer readiness. */
export function chatConnectionSetup(provider, saved = {}) {
  const connection = provider?.connection
  const health = provider?.health ?? {}
  const models = Array.isArray(connection?.models) ? connection.models.filter(id => typeof id === 'string' && id.length) : []
  const configured = connection?.configured === true
  const active = configured && saved?.active === provider?.id
  const selectedModel = active && models.includes(saved?.selectedModel) ? saved.selectedModel : ''
  const blocked = ['expired', 'connection_failed', 'disconnected'].includes(health.state)
  const verified = Boolean(selectedModel && connection?.verified?.[selectedModel]) && !blocked
  const recovery = health.state === 'expired' ? RECOVERY.authentication
    : health.state === 'connection_failed' ? (Object.hasOwn(RECOVERY, health.errorCategory) ? RECOVERY[health.errorCategory] : RECOVERY.provider) : null
  return {
    configured, active, models, selectedModel, verified, recovery,
    readyForApproval: Boolean(selectedModel) && !blocked,
    nextStep: !configured ? 'save' : !models.length ? 'test' : !active ? 'activate' : !selectedModel ? 'select' : blocked ? 'recover' : 'review',
    discoveryNote: health.discovery === 'provider_endpoint' ? 'Model IDs observed at the provider endpoint; listing is not inference verification.'
      : health.discovery === 'adapter_catalogue' ? 'Curated adapter model IDs; account access and inference are not established.'
        : 'No current model-discovery evidence. Test explicitly; saving alone does not contact the provider.',
  }
}
