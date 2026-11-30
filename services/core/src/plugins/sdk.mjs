// Ragam plugin SDK (Directive §11, plugin platform).
//
// An authoring helper for plugin authors and for product code that installs
// plugins. It builds manifests the existing PluginRegistry accepts, validates
// them at authoring time, and binds local_tool handlers -- without executing
// any remote code. A plugin is a declared manifest plus, for local_tool
// plugins, an in-process handler map; this SDK never downloads or runs remote
// JavaScript.
//
// Fail-closed by construction: forbidden scopes are rejected, every manifest is
// validated before it is returned, and local_tool handlers must be functions.

import {
  validateManifest,
  compareSemver,
  ManifestError,
  PROTOCOLS,
  SCOPES,
  ELEVATED_SCOPES,
  FORBIDDEN_SCOPES,
} from './manifest.mjs'

export { validateManifest, compareSemver, ManifestError, PROTOCOLS, SCOPES, ELEVATED_SCOPES, FORBIDDEN_SCOPES }

/**
 * Build a capability object.
 * @param {string} name lowercase dotted identifier
 * @param {object} options
 * @param {string} options.description
 * @param {object} options.inputSchema  JSON Schema for the arguments
 * @param {string[]} [options.requiredScopes] scopes this capability needs
 * @param {object} [options.outputSchema]
 */
export function capability(name, { description, inputSchema, requiredScopes = [], outputSchema = null } = {}) {
  if (!name || !/^[a-z][a-z0-9_.]{1,63}$/.test(name)) {
    throw new ManifestError(`capability name '${name}' must be a lowercase dotted identifier`)
  }
  if (!description || !description.trim()) throw new ManifestError(`capability '${name}' needs a description`)
  if (!inputSchema || typeof inputSchema !== 'object') throw new ManifestError(`capability '${name}' must declare an inputSchema`)
  for (const scope of requiredScopes) {
    if (FORBIDDEN_SCOPES.includes(scope)) throw new ManifestError(`capability '${name}' requests forbidden scope '${scope}'`)
    if (!Object.values(SCOPES).includes(scope)) throw new ManifestError(`capability '${name}' requests unknown scope '${scope}'`)
  }
  return {
    name,
    description,
    inputSchema,
    ...(outputSchema ? { outputSchema } : {}),
    ...(requiredScopes.length ? { requiredScopes } : {}),
  }
}

/**
 * Define and validate a plugin manifest.
 *
 * @param {object} spec
 * @param {string} spec.id            lowercase plugin id (2-64 chars)
 * @param {string} spec.name
 * @param {string} spec.version       semver
 * @param {string} [spec.protocol]    one of PROTOCOLS (default local_tool)
 * @param {string[]} [spec.scopes]    plugin-level scopes
 * @param {Array} spec.capabilities   capability objects (use capability())
 * @param {object} [spec.metadata]
 * @returns {object} the normalized, validated manifest
 */
export function definePlugin(spec) {
  if (!spec || typeof spec !== 'object') throw new ManifestError('definePlugin requires a spec object')
  const scopes = Array.isArray(spec.scopes) ? spec.scopes : []
  for (const scope of scopes) {
    if (FORBIDDEN_SCOPES.includes(scope)) throw new ManifestError(`plugin requests forbidden scope '${scope}'`)
    if (!Object.values(SCOPES).includes(scope)) throw new ManifestError(`plugin requests unknown scope '${scope}'`)
  }
  const manifest = {
    manifestVersion: 1,
    protocol: spec.protocol ?? PROTOCOLS.LOCAL_TOOL,
    ...spec,
    scopes,
    capabilities: Array.isArray(spec.capabilities) ? spec.capabilities : [],
  }
  // validateManifest throws ManifestError listing every problem; nothing is
  // returned unless the whole manifest is valid. The raw constructed manifest
  // (not validateManifest's internal normalized form, which carries null
  // sentinel fields that would break re-validation by registry.install) is
  // what gets installed, so return it.
  validateManifest(manifest)
  return manifest
}

/**
 * Build a local_tool plugin ready to install: a validated manifest plus the
 * handler map the registry binds. The handler map keys are capability names.
 *
 * @param {object} spec  same shape as definePlugin, plus protocol local_tool
 * @param {object} handlers  { capabilityName: (args, ctx) => result }
 * @returns {{ manifest: object, handler: object }}
 */
export function localToolPlugin(spec, handlers = {}) {
  const manifest = definePlugin({ ...spec, protocol: PROTOCOLS.LOCAL_TOOL })
  const capabilityNames = new Set(manifest.capabilities.map((c) => c.name))
  const handler = {}
  for (const [name, fn] of Object.entries(handlers)) {
    if (typeof fn !== 'function') throw new ManifestError(`handler for capability '${name}' must be a function`)
    if (!capabilityNames.has(name)) throw new ManifestError(`handler '${name}' has no matching capability in the manifest`)
    handler[name] = fn
  }
  const missing = [...capabilityNames].filter((name) => typeof handlers[name] !== 'function')
  if (missing.length) throw new ManifestError(`capabilities without a handler: ${missing.join(', ')}`)
  return { manifest, handler }
}

/**
 * Install a plugin built by this SDK into a PluginRegistry.
 * @param {object} registry a PluginRegistry
 * @param {object} built the { manifest, handler } from localToolPlugin, or a manifest
 * @param {object} [options] { allowDowngrade }
 */
export function installPlugin(registry, built, options = {}) {
  const manifest = built?.manifest ?? built
  const handler = built?.handler ?? null
  return registry.install(manifest, { handler, ...options })
}
