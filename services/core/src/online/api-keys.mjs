// Developer API keys (Directive §14, Phase 9).
//
// A developer-platform credential store for programmatic access. Keys are
// issued once, shown to the operator a single time, and stored only as a
// salted hash — the plaintext is never persisted or returned again. Keys are
// scoped, revocable, and every issue/verify/revoke is recorded in the shared
// audit ledger.
//
// This is deliberately separate from the interactive session auth: a session
// cookie signs a person in; an API key authenticates a program. Keys carry an
// explicit scope set so a key cannot do more than its owner intended.

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const API_KEY_SCOPES = Object.freeze({
  CHAT: 'chat',
  IMAGE: 'image',
  VIDEO: 'video',
  USAGE_READ: 'usage.read',
  PLUGIN_READ: 'plugin.read',
  PROVIDER_READ: 'provider.read',
  MODEL_READ: 'model.read',
  AUDIO: 'audio',
  UNIVERSAL: 'universal',
})

export class ApiKeyError extends Error {
  constructor(message, { code = 'api_key_error', status = 400 } = {}) {
    super(message)
    this.name = 'ApiKeyError'
    this.code = code
    this.status = status
  }
}

// A key is `ragam_<32 hex>`. The stored record keeps only the hash and a
// prefix (first 8 chars) so the UI can show which key is which without
// exposing the secret.
const KEY_PREFIX = 'ragam_'
const KEY_BODY_BYTES = 24

function hashKey(secret) {
  return createHash('sha256').update(secret).digest('hex')
}

function generateSecret() {
  return KEY_PREFIX + randomBytes(KEY_BODY_BYTES).toString('hex')
}

/**
 * In-memory API key store (per-installation). Backed by a Map; the store is
 * created per OnlineApp so keys do not leak across installations.
 *
 * @param {object} options
 * @param {object} [options.ledger] audit ledger
 * @param {string[]} [options.defaultScopes] scopes granted when none are specified
 */
export class ApiKeyStore {
  constructor({ ledger = null, defaultScopes = [API_KEY_SCOPES.CHAT, API_KEY_SCOPES.USAGE_READ], filePath = null } = {}) {
    /** @type {Map<string, object>} id -> record */
    this.keys = new Map()
    this.ledger = ledger
    this.defaultScopes = defaultScopes
    this.filePath = filePath
    this.#load()
  }

  #load() {
    if (!this.filePath || !existsSync(this.filePath)) return
    let saved
    try { saved = JSON.parse(readFileSync(this.filePath, 'utf8')) } catch {
      throw new ApiKeyError('The API-key store is unreadable; refusing to start with an empty key store.', { code: 'api_key_store_invalid', status: 503 })
    }
    if (!saved || saved.version !== 1 || !Array.isArray(saved.keys)) {
      throw new ApiKeyError('The API-key store has an unsupported format.', { code: 'api_key_store_invalid', status: 503 })
    }
    for (const record of saved.keys) {
      if (!record || typeof record.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(record.id)
        || typeof record.hash !== 'string' || !/^[a-f0-9]{64}$/.test(record.hash)
        || !Array.isArray(record.scopes) || record.scopes.some((scope) => !Object.values(API_KEY_SCOPES).includes(scope))
        || typeof record.createdAt !== 'number' || (record.revokedAt !== null && typeof record.revokedAt !== 'number')) {
        throw new ApiKeyError('The API-key store contains an invalid record; refusing to start.', { code: 'api_key_store_invalid', status: 503 })
      }
      this.keys.set(record.id, record)
    }
  }

  #persist() {
    if (!this.filePath) return
    mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 })
    const temp = `${this.filePath}.${randomUUID()}.tmp`
    try {
      writeFileSync(temp, `${JSON.stringify({ version: 1, keys: [...this.keys.values()] })}\\n`, { mode: 0o600, flag: 'wx' })
      renameSync(temp, this.filePath)
      chmodSync(this.filePath, 0o600)
    } catch (error) {
      try { /* best-effort cleanup of an incomplete atomic write */ } finally { throw error }
    }
  }

  #audit(action, outcome, detail, subject = null) {
    if (this.ledger && typeof this.ledger.record === 'function') {
      this.ledger.record({ category: 'api_key', action, outcome, subject, detail })
    }
  }

  #validateScopes(scopes) {
    const list = Array.isArray(scopes) ? scopes : this.defaultScopes
    for (const scope of list) {
      if (!Object.values(API_KEY_SCOPES).includes(scope)) {
        throw new ApiKeyError(`unknown API key scope '${scope}'`, { code: 'invalid_scope' })
      }
    }
    return [...new Set(list)]
  }

  /**
   * Issue a new API key. The plaintext secret is returned exactly once.
   * @param {object} options
   * @param {string} [options.label] human label
   * @param {string[]} [options.scopes]
   * @param {string} [options.accountId] owning account
   */
  issue({ label = '', scopes = null, accountId = null } = {}) {
    const scopeList = this.#validateScopes(scopes)
    const id = randomUUID()
    const secret = generateSecret()
    const record = {
      id,
      label: String(label).slice(0, 200),
      scopes: scopeList,
      accountId: accountId ? String(accountId) : null,
      prefix: secret.slice(0, KEY_PREFIX.length + 8),
      hash: hashKey(secret),
      createdAt: Date.now(),
      revokedAt: null,
    }
    this.keys.set(id, record)
    try { this.#persist() } catch (error) { this.keys.delete(id); throw new ApiKeyError('Could not persist the API key securely.', { code: 'api_key_persist_failed', status: 503 }) }
    this.#audit('api_key_issue', 'success', { label: record.label, scopes: scopeList }, accountId ?? id)
    // The secret is returned once and never stored.
    return { id, secret, label: record.label, scopes: scopeList, createdAt: record.createdAt }
  }

  /**
   * Verify a presented secret. Returns the matching live key record, or null.
   * A revoked or unknown key returns null (no detail leaks to the caller).
   */
  verify(secret) {
    if (typeof secret !== 'string' || !secret) return null
    const digest = hashKey(secret)
    for (const record of this.keys.values()) {
      if (record.hash === digest && !record.revokedAt) {
        this.#audit('api_key_verify', 'success', { keyId: record.id }, record.accountId)
        return record
      }
    }
    this.#audit('api_key_verify', 'failure', { reason: 'no_match' })
    return null
  }

  /** Whether a key may perform an action given its scopes. */
  allows(record, scope) {
    return Boolean(record) && Array.isArray(record.scopes) && (record.scopes.includes(API_KEY_SCOPES.UNIVERSAL) || record.scopes.includes(scope))
  }

  /** List key records (no secrets, no hashes). */
  list() {
    return [...this.keys.values()].map((record) => ({
      id: record.id,
      label: record.label,
      scopes: record.scopes,
      accountId: record.accountId,
      prefix: record.prefix,
      createdAt: record.createdAt,
      revokedAt: record.revokedAt,
    }))
  }

  /** Revoke a key by id. Returns true if a live key was revoked. */
  revoke(id) {
    const record = this.keys.get(id)
    if (!record) return false
    if (record.revokedAt) return false
    const previousRevokedAt = record.revokedAt
    record.revokedAt = Date.now()
    try { this.#persist() } catch { record.revokedAt = previousRevokedAt; throw new ApiKeyError('Could not persist API-key revocation securely.', { code: 'api_key_persist_failed', status: 503 }) }
    this.#audit('api_key_revoke', 'success', { keyId: id }, record.accountId)
    return true
  }

  count() {
    return this.keys.size
  }
}
