// Versioned developer API (Directive §14, Phase 9).
//
// A stable, versioned HTTP surface for programmatic clients. A versioned
// path prefix (`/api/v1/...`) lets the API evolve without breaking callers
// that pin a version. Each endpoint declares the scope it requires, and the
// gateway refuses a caller whose API key does not hold that scope — fail
// closed, exactly like the rest of the product.
//
// Only read-only, bounded, audited operations are exposed here. Mutating
// acts (issuing keys, installing plugins, changing settings) stay on the
// interactive owner surface and are not reachable from a versioned API key.

export const API_VERSIONS = Object.freeze({ SUPPORTED: ['v1'], CURRENT: 'v1' })

/**
 * Scope required for each versioned endpoint, keyed by the path after the
 * version prefix. `null` means any authenticated key may call it.
 */
export const API_SCOPES = Object.freeze({
  STATUS: null,
  USAGE: 'usage.read',
  PROVIDERS: 'model.read',
  API_KEYS: 'api_keys.manage',
  PROVIDER_CATALOG: 'model.read',
  PROVIDER_DETAIL: 'model.read',
})

/** Endpoint name -> API_SCOPES key. */
const ENDPOINT_SCOPE_KEY = Object.freeze({
  status: 'STATUS',
  usage: 'USAGE',
  providers: 'PROVIDERS',
  'api-keys': 'API_KEYS',
  'provider-catalog': 'PROVIDER_CATALOG',
  'provider-detail': 'PROVIDER_DETAIL',
})

export class ApiVersionError extends Error {
  constructor(message, { code = 'api_version_error', status = 400 } = {}) {
    super(message)
    this.name = 'ApiVersionError'
    this.code = code
    this.status = status
  }
}

/**
 * Build the versioned API handlers. `deps` supplies the bounded operations
 * behind each endpoint; every call is recorded in the audit ledger naming
 * the caller's key id and the endpoint hit.
 *
 * @param {object} deps
 * @param {object} deps.usage usage meter
 * @param {object} deps.readiness app readiness reader
 * @param {object} [deps.providers] Aetheris provider discovery facade
 * @param {object} [deps.apiKeys] scoped developer key store
 * @param {object} [deps.ledger] audit ledger
 */
export function createApiVersion({ usage, readiness, providers = null, apiKeys = null, ledger = null }) {
  const audit = (action, outcome, detail, subject) => {
    if (ledger && typeof ledger.record === 'function') {
      ledger.record({ category: 'api_version', action, outcome, subject, detail })
    }
  }

  const handlers = {
    status: (session) => {
      const readinessValue = typeof readiness === 'function' ? readiness() : readiness
      return {
        service: 'ragam',
        version: API_VERSIONS.CURRENT,
        supported: API_VERSIONS.SUPPORTED,
        apiKeyId: session.token.startsWith('api:') ? session.token.slice(4) : null,
        modalities: readinessValue?.capabilities?.image || readinessValue?.capabilities?.video
          ? Object.keys(readinessValue.capabilities ?? {})
          : [],
      }
    },
    usage: (session) => usage.summary({ accountId: session.accountId }),
    'provider-catalog': (session) => {
      if (!providers) throw new ApiVersionError('Provider discovery is unavailable.', { code: 'providers_unavailable', status: 503 })
      return providers.dispatch({ method: 'GET', path: 'providers', session })
    },
    'provider-detail': (session, id) => {
      if (!providers) throw new ApiVersionError('Provider discovery is unavailable.', { code: 'providers_unavailable', status: 503 })
      return providers.provider(id)
    },
    providers: (session) => {
      if (!providers) throw new ApiVersionError('Provider discovery is unavailable.', { code: 'providers_unavailable', status: 503 })
      return providers.listProviders()
    },
    'api-keys': (session) => {
      if (!apiKeys) throw new ApiVersionError('API key management is unavailable.', { code: 'api_keys_unavailable', status: 503 })
      return { keys: apiKeys.list().filter((item) => item.accountId === session.accountId) }
    },
  }

  /**
   * Resolve and authorize a versioned request.
   * @param {object} request inbound request
   * @param {object} app the OnlineApp (for the key store)
   * @param {object} session the resolved session (may be an API key or cookie session)
   */
  function dispatch({ method, path, session, app }) {
    const segments = path.split('/').filter(Boolean)
    // path is already the version-stripped remainder, e.g. 'status', 'usage'
    if (method !== 'GET') {
      throw new ApiVersionError('The versioned API accepts GET requests only.', { code: 'method_not_allowed', status: 405 })
    }
    const endpoint = segments[0]
    if (endpoint === 'providers' && segments.length === 1) {
      // Shared provider catalogue endpoint — all entries and status metadata.
    } else if (endpoint === 'providers' && segments.length === 2) {
      // Provider detail endpoint — scoped by model.read.
    } else if (!(endpoint in handlers)) {
      throw new ApiVersionError(`No versioned API endpoint '${endpoint}'.`, { code: 'unknown_endpoint', status: 404 })
    }
    const effectiveEndpoint = endpoint === 'providers' && segments.length === 2 ? 'provider-detail'
      : endpoint === 'providers' ? 'provider-catalog' : endpoint
    const scopeKey = ENDPOINT_SCOPE_KEY[effectiveEndpoint]
    const requiredScope = scopeKey ? API_SCOPES[scopeKey] : null
    if (requiredScope && !(app.apiKeys?.allows(session, requiredScope))) {
      audit('api_call', 'denied', { endpoint, reason: 'scope_denied' }, session.token)
      throw new ApiVersionError(`This API key does not hold the '${requiredScope}' scope.`, { code: 'scope_denied', status: 403 })
    }
    const result = endpoint === 'providers' && segments.length === 2
      ? handlers['provider-detail'](session, segments[1])
      : endpoint === 'providers'
        ? handlers['provider-catalog'](session)
        : handlers[endpoint](session)
    audit('api_call', 'success', { endpoint }, session.token)
    return result
  }

  return { dispatch, API_VERSIONS }
}
