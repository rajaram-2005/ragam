// Authorization and aliases come from the same exact method/path registry.
import { resolveCapability } from './capability-manifest.mjs'
export function apiKeyScopesFor(method, path) {
  const operation = resolveCapability(method, path)
  if (!operation || operation.ownerOnly) return []
  return operation.scope ? [operation.scope] : null
}
