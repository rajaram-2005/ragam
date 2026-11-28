import { createHash } from 'node:crypto'
import { failure } from './failure.mjs'

const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SCOPE = /^[A-Za-z0-9:._/-]{1,256}$/

/**
 * Provider credential identity is deliberately separate from a provider catalogue id.
 * Multiple vendor accounts may connect the same provider. Sharing is only permitted
 * within the same provider account, audience and explicitly granted scope set.
 */
export function normaliseProviderGrant(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw failure('invalid_provider_grant', 'Provider grant must be an object.', 400)
  }
  const accountId = typeof value.accountId === 'string' ? value.accountId.trim() : ''
  const audience = typeof value.audience === 'string' ? value.audience.trim() : ''
  const identityIssuer = typeof value.identityIssuer === 'string' ? value.identityIssuer.trim() : ''
  const subject = typeof value.subject === 'string' ? value.subject.trim() : ''
  if (!Array.isArray(value.scopes) || value.scopes.length > 256 || value.scopes.some((scope) => typeof scope !== 'string' || !SCOPE.test(scope))) {
    throw failure('invalid_provider_scopes', 'Provider scopes contain an invalid value.', 400)
  }
  const scopes = [...new Set(value.scopes)].sort()
  if (!ACCOUNT_ID.test(accountId)) throw failure('invalid_provider_account', 'A stable provider account id is required.', 400)
  if (!audience || audience.length > 512 || !identityIssuer || identityIssuer.length > 512 || !subject || subject.length > 512) {
    throw failure('invalid_provider_identity', 'Provider identity issuer, subject and audience are required.', 400)
  }
  return Object.freeze({ accountId, identityIssuer, subject, audience, scopes: Object.freeze(scopes) })
}

export function providerGrantFingerprint(providerId, grant) {
  if (typeof providerId !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(providerId)) {
    throw failure('invalid_runtime', 'Invalid provider id.', 400)
  }
  const normalized = normaliseProviderGrant(grant)
  return createHash('sha256').update(JSON.stringify({
    providerId,
    accountId: normalized.accountId,
    identityIssuer: normalized.identityIssuer,
    subject: normalized.subject,
    audience: normalized.audience,
    scopes: normalized.scopes,
  })).digest('hex')
}

/** A grant can cover a requested operation only when issuer, subject and audience match. */
export function grantAllows(granted, requested) {
  const source = normaliseProviderGrant(granted)
  const target = normaliseProviderGrant(requested)
  if (source.accountId !== target.accountId
    || source.identityIssuer !== target.identityIssuer
    || source.subject !== target.subject
    || source.audience !== target.audience) return false
  const set = new Set(source.scopes)
  return target.scopes.every((scope) => set.has(scope))
}
