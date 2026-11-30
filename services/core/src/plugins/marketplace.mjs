// Plugin marketplace (Directive §11, Phase 2).
//
// A declared catalog of plugin offerings that an installation can browse and
// install. Each offer is a validated manifest plus a source describing where
// the plugin lives. The marketplace NEVER downloads or executes remote code:
//   • a hosted/declared offer is installed by registering its manifest (the
//     host binds any local_tool handlers in code, exactly as the built-ins are);
//   • a remote offer (http_api / mcp) is *connected* through the reviewed
//     ragam-plugin/1 remote protocol, never executed inside Core.
//
// The catalog is validated at construction (fail-closed: a malformed offer is
// rejected), and every install is recorded in the shared audit ledger. This is
// a catalog of what is available, not a remote code loader.

import { validateManifest, compareSemver, ManifestError, PROTOCOLS } from './manifest.mjs'

export class MarketplaceError extends Error {
  constructor(message, { code = 'marketplace_error', offerId = null } = {}) {
    super(message)
    this.name = 'MarketplaceError'
    this.code = code
    this.offerId = offerId
  }
}

const REMOTE_PROTOCOLS = new Set([PROTOCOLS.HTTP_API, PROTOCOLS.MCP])

/**
 * Create a plugin marketplace.
 * @param {object} options
 * @param {Array} options.offers  [{ manifest, source, hosted }]
 * @param {object} options.registry a PluginRegistry (must expose list/has/get/install)
 * @param {object} [options.ledger] audit ledger
 */
export function createMarketplace({ offers, registry, ledger = null } = {}) {
  if (!Array.isArray(offers)) throw new MarketplaceError('marketplace requires an offers array')
  if (!registry || typeof registry.list !== 'function') throw new MarketplaceError('marketplace requires a PluginRegistry')

  /** @type {Map<string, object>} */
  const catalog = new Map()
  for (const offer of offers) {
    const manifest = offer?.manifest
    if (!manifest || typeof manifest !== 'object') throw new MarketplaceError('each offer needs a manifest', { offerId: offer?.id })
    let normalized
    try {
      normalized = validateManifest(manifest).manifest
    } catch (error) {
      throw new MarketplaceError(`offer '${manifest.id ?? '(unknown)'}' has an invalid manifest: ${error.message}`, { offerId: manifest.id, code: 'invalid_offer' })
    }
    const source = offer.source ?? { kind: 'declared' }
    catalog.set(normalized.id, {
      id: normalized.id,
      name: normalized.name,
      version: normalized.version,
      description: normalized.description,
      protocol: normalized.protocol,
      scopes: normalized.scopes,
      elevated: normalized.elevated,
      capabilities: normalized.capabilities.map((c) => ({ name: c.name, description: c.description, readOnly: Boolean(c.readOnly), requiredScopes: c.requiredScopes ?? [] })),
      // 'hosted' = the host provides the implementation (built-in style); 'remote' = connect via the reviewed protocol.
      hosted: offer.hosted ?? !REMOTE_PROTOCOLS.has(normalized.protocol),
      source,
      // Install the manifest exactly as declared. The normalized form carries
      // null sentinel fields that would break registry.install's re-validation.
      manifest,
    })
  }

  const audit = (action, outcome, detail, subject = null) => {
    if (ledger && typeof ledger.record === 'function') ledger.record({ category: 'plugin', action, outcome, subject, detail })
  }

  function installedState(id) {
    if (typeof registry.has === 'function') {
      if (!registry.has(id)) return { installed: false, installedVersion: null, updateAvailable: false, state: null }
    } else if (!registry.list({}).some((p) => p.id === id)) {
      return { installed: false, installedVersion: null, updateAvailable: false, state: null }
    }
    const known = registry.get(id)
    return {
      installed: true,
      installedVersion: known.version,
      updateAvailable: compareSemver(catalog.get(id).version, known.version) > 0,
      state: known.state,
    }
  }

  function decorate(offer) {
    return { ...offer, ...installedState(offer.id), installable: offer.hosted, connectable: !offer.hosted }
  }

  return {
    /** Browse the catalog, optionally filtered by query and protocol. */
    list({ query = '', protocol = null } = {}) {
      const q = String(query).toLowerCase().trim()
      return [...catalog.values()]
        .filter((offer) => (protocol ? offer.protocol === protocol : true))
        .filter((offer) => (q ? (offer.name + ' ' + offer.id + ' ' + (offer.description ?? '')).toLowerCase().includes(q) : true))
        .map(decorate)
        .sort((a, b) => a.name.localeCompare(b.name))
    },

    /** A single offer, with its install state. */
    get(id) {
      const offer = catalog.get(id)
      if (!offer) throw new MarketplaceError(`no marketplace offer for '${id}'`, { code: 'offer_not_found', offerId: id })
      return decorate(offer)
    },

    /** Install a hosted offer by registering its declared manifest. */
    install(id, { allowDowngrade = false } = {}) {
      const offer = catalog.get(id)
      if (!offer) throw new MarketplaceError(`no marketplace offer for '${id}'`, { code: 'offer_not_found', offerId: id })
      if (!offer.hosted) {
        throw new MarketplaceError(`offer '${id}' is a remote plugin; connect it through the reviewed protocol instead of installing code`, { code: 'remote_offer', offerId: id })
      }
      const result = registry.install(offer.manifest, { allowDowngrade })
      audit('marketplace_install', 'success', { offer: id, version: offer.version, reinstalled: result.reinstalled ?? false }, id)
      return { ...result, fromMarketplace: true }
    },

    /** Summary counts for the marketplace UI. */
    summary() {
      const offers = [...catalog.values()]
      const installed = offers.filter((o) => installedState(o.id).installed).length
      return {
        total: offers.length,
        hosted: offers.filter((o) => o.hosted).length,
        remote: offers.filter((o) => !o.hosted).length,
        installed,
        available: offers.length - installed,
      }
    },

    /** The raw catalog ids (for tests and tooling). */
    ids() {
      return [...catalog.keys()].sort()
    },
  }
}
