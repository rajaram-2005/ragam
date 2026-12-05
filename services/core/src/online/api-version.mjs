// Versioned developer API (Directive §14, Phase 9).
//
// Read-only discovery endpoints live here. Inference, media, account context,
// tools and orchestration are dispatched to the same guarded native handlers;
// the capability manifest documents that real operation surface.
import { generateOpenApi } from './openapi.mjs'
import { providerQualificationMatrix } from './provider-qualification.mjs'
import { resolveCapability } from './capability-manifest.mjs'
import { capabilityReport, listCapabilities } from './capability-manifest.mjs'

export const API_VERSIONS = Object.freeze({ SUPPORTED: ['v1'], CURRENT: 'v1' })

export const API_SCOPES = Object.freeze({
  STATUS: null,
  USAGE: 'usage.read',
  PROVIDERS: 'model.read',
  API_KEYS: 'api_keys.manage',
  CAPABILITIES: null,
})

const ENDPOINT_SCOPE_KEY = Object.freeze({
  status: 'STATUS',
  usage: 'USAGE',
  providers: 'PROVIDERS',
  'api-keys': 'API_KEYS',
  capabilities: 'CAPABILITIES',
})

export class ApiVersionError extends Error {
  constructor(message, { code = 'api_version_error', status = 400 } = {}) {
    super(message)
    this.name = 'ApiVersionError'
    this.code = code
    this.status = status
  }
}

export function createApiVersion({ usage, readiness, providers = null, apiKeys = null, ledger = null }) {
  const audit = (action, outcome, detail, subject) => {
    ledger?.record?.({ category: 'api_version', action, outcome, subject, detail })
  }

  const handlers = {
    status: (session) => {
      const value = typeof readiness === 'function' ? readiness() : readiness
      return {
        service: 'ragam',
        version: API_VERSIONS.CURRENT,
        supported: API_VERSIONS.SUPPORTED,
        apiKeyId: session.token?.startsWith('api:') ? session.token.slice(4) : null,
        modalities: Object.entries(value?.capabilities ?? {}).filter(([, enabled]) => enabled === true).map(([name]) => name),
      }
    },
    usage: (session) => usage.summary({ accountId: session.accountId }),
    providers: (session, id = null) => {
      if (!providers) throw new ApiVersionError('Provider discovery is unavailable.', { code: 'providers_unavailable', status: 503 })
      return id ? providers.provider(id) : { api: 'ragam', brand: 'aetheris', version: API_VERSIONS.CURRENT, providers: providers.listProviders() }
    },
    'api-keys': (session) => {
      if (!apiKeys) throw new ApiVersionError('API key metadata is unavailable.', { code: 'api_keys_unavailable', status: 503 })
      return { keys: apiKeys.list().filter((item) => item.accountId === session.accountId) }
    },
    'openapi.json': () => generateOpenApi(),
    'providers-qualification': () => providerQualificationMatrix(),
    capabilities: () => ({ ...capabilityReport(), capabilities: listCapabilities().map((item) => ({ ...item, effectiveAvailability: item.deployment === 'local' && (typeof readiness === 'function' ? readiness() : readiness)?.policy !== 'strict_offline' ? 'unsupported_in_this_deployment' : item.availability })) }),
  }

  function dispatch({ method, path, session, app }) {
    const segments = String(path).split('/').filter(Boolean)
    if (method !== 'GET') throw new ApiVersionError('The versioned discovery API accepts GET requests only.', { code: 'method_not_allowed', status: 405 })
    const endpoint = segments[0]
    const providerPath = endpoint === 'providers'
    if (!providerPath && !Object.hasOwn(handlers, endpoint)) {
      throw new ApiVersionError(`No versioned API endpoint '${endpoint}'.`, { code: 'unknown_endpoint', status: 404 })
    }
    const scopeKey = ENDPOINT_SCOPE_KEY[providerPath ? 'providers' : endpoint]
    const operation = resolveCapability(method, `/api/v1/${path}`)
    if (operation?.ownerOnly && (session.mode === 'api_key' || session.token?.startsWith('api:') || session.role !== 'owner')) throw new ApiVersionError('Use an interactive owner session.', { code: 'owner_required', status: 403 })
    const requiredScope = operation?.scope ?? (scopeKey ? API_SCOPES[scopeKey] : null)
    if (requiredScope && (session.mode === 'api_key' || session.token?.startsWith('api:')) && !(app.apiKeys?.allows(session, requiredScope) ?? session.scopes?.includes(requiredScope))) {
      audit('api_call', 'denied', { endpoint, reason: 'scope_denied' }, session.token)
      throw new ApiVersionError(`This API key does not hold the '${requiredScope}' scope.`, { code: 'scope_denied', status: 403 })
    }
    if ((providerPath && segments.length > 3) || (!providerPath && segments.length !== 1) || (segments.length === 3 && segments[2] !== 'wire')) {
      throw new ApiVersionError('Unknown versioned API endpoint.', { code: 'unknown_endpoint', status: 404 })
    }
    let result
    if (providerPath && segments[2] === 'wire') result = providers.inspectWire(segments[1])
    else if (providerPath) result = handlers.providers(session, segments[1] ?? null)
    else result = handlers[endpoint](session)
    audit('api_call', 'success', { endpoint }, session.token)
    return result
  }

  return { dispatch, API_VERSIONS }
}
