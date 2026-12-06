// Aetheris Universal API — one stable, versioned facade over the existing provider system.
import { PROVIDERS, catalogueReport, describeProvider, providerById } from '../providers/catalog.mjs'
import { IMPLEMENTED, wireFor, wireCapabilities } from '../providers/wires/index.mjs'
import { connectionHealth } from './provider-verification.mjs'

export const AETHERIS_API_VERSION = 'v1'

export class AetherisApiError extends Error {
  constructor(message, { code = 'aetheris_api_error', status = 400 } = {}) {
    super(message)
    this.name = 'AetherisApiError'
    this.code = code
    this.status = status
  }
}

/** Return a secret-free, auditable view; credentials are never read from the connection store. */
export function createAetherisApi({ catalogue = PROVIDERS, connections = [], readiness = null, ledger = null } = {}) {
  const audit = (action, outcome, subject, detail = {}) => {
    ledger?.record?.({ category: 'aetheris_api', action, outcome, subject, detail })
  }

  function listProviders({ status, category, capability, search } = {}) {
    const needle = typeof search === 'string' ? search.trim().toLowerCase() : ''
    return catalogue
      .filter((provider) => !status || provider.status === status)
      .filter((provider) => !category || provider.category === category)
      .filter((provider) => !capability || provider.capabilities?.some((item) => item.id === capability))
      .filter((provider) => !needle || `${provider.id} ${provider.label} ${provider.category}`.toLowerCase().includes(needle))
      .map((provider) => {
        const accounts = connections.filter((item) => item.providerId === provider.id || item.id === provider.id || item.id?.startsWith(`${provider.id}--acct-`))
        // Preserve the primary account when present; never silently route to a healthier account.
        const connection = accounts.find((item) => item.id === provider.id) ?? accounts[0] ?? null
        const health = connectionHealth(provider, connection)
        const credentialReady = (item) => !item ? 'not_configured' : item.configured === true ? (item.keyConfigured ? 'configured_not_necessarily_valid' : 'configured_without_stored_key') : item.keyConfigured ? 'configured_not_necessarily_valid' : 'no_stored_key'
        const implemented = provider.wire !== null && IMPLEMENTED.includes(provider.wire)
        return {
          ...describeProvider(provider.id),
          catalogueStatus: provider.status,
          adapterImplemented: implemented,
          credentialReadiness: credentialReady(connection),
          adapterCapabilities: implemented ? wireCapabilities(provider.wire) : null,
          connectionCount: accounts.length,
          connectionHealth: health,
          // Explicit per-account evidence, not aggregate vendor qualification or automatic selection.
          connections: accounts.map((item) => ({
            id: item.id, model: item.selectedModel ?? item.model ?? null,
            credentialReadiness: credentialReady(item),
            health: connectionHealth(provider, item),
            inferenceTestedModelCount: Object.keys(item.verified ?? {}).length,
          })),
          inferenceTestedModelCount: Object.keys(connection?.verified ?? {}).length,
          liveAuthentication: connection?.connectionCheck?.authentication ?? 'not_tested',
          liveInference: Object.keys(connection?.verified ?? {}).length > 0 ? 'connection_has_inference_evidence' : 'not_tested',
          connection: connection ? {
            id: connection.id,
            status: connection.status ?? 'configured',
            model: connection.selectedModel ?? connection.model ?? null,
            baseUrl: connection.baseUrl ?? null,
            updatedAt: connection.updatedAt ?? null,
          } : null,
          // A configured endpoint is not proof that its vendor credentials or account work.
          qualification: provider.liveVerification ?? (implemented ? 'not_live_verified' : 'adapter_pending'),
        }
      })
  }

  function provider(id) {
    try { providerById(id) } catch { throw new AetherisApiError(`Unknown provider '${id}'.`, { code: 'provider_not_found', status: 404 }) }
    return listProviders().find((item) => item.id === id)
  }

  function inspectWire(id) {
    const entry = provider(id)
    if (!entry.wire || !IMPLEMENTED.includes(entry.wire)) {
      throw new AetherisApiError(`No implemented wire is available for '${id}'.`, { code: 'wire_not_implemented', status: 409 })
    }
    const wire = wireFor(entry.wire)
    return { provider: id, wire: entry.wire, credentialKind: entry.credential ?? wire.credential ?? 'api_key', implemented: true }
  }

  function dispatch({ method = 'GET', path = '', session = null } = {}) {
    if (!session) throw new AetherisApiError('Authentication is required.', { code: 'unauthenticated', status: 401 })
    if (method !== 'GET') throw new AetherisApiError('The Aetheris discovery API is read-only.', { code: 'method_not_allowed', status: 405 })
    const segments = String(path).split('/').filter(Boolean)
    if (segments[0] === 'providers' && segments.length === 1) {
      const result = { api: 'aetheris', version: AETHERIS_API_VERSION, ...catalogueReport(), providers: listProviders() }
      audit('providers_list', 'success', session.accountId, { count: result.providers.length })
      return result
    }
    if (segments[0] === 'providers' && segments.length === 2) {
      const result = provider(segments[1])
      audit('provider_read', 'success', session.accountId, { provider: segments[1] })
      return result
    }
    if (segments[0] === 'providers' && segments[1] && segments[2] === 'wire' && segments.length === 3) {
      const result = inspectWire(segments[1])
      audit('provider_wire_read', 'success', session.accountId, { provider: segments[1] })
      return result
    }
    if (segments.length === 1 && segments[0] === 'status') {
      return { api: 'aetheris', version: AETHERIS_API_VERSION, readiness: typeof readiness === 'function' ? readiness() : readiness }
    }
    throw new AetherisApiError('Unknown Aetheris API endpoint.', { code: 'unknown_endpoint', status: 404 })
  }

  return Object.freeze({ dispatch, listProviders, provider, inspectWire, version: AETHERIS_API_VERSION })
}
