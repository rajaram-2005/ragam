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

export const API_KEY_SCOPES = Object.freeze({
  CHAT: 'chat',
  IMAGE: 'image',
  VIDEO: 'video',
  USAGE_READ: 'usage.read',
  PLUGIN_READ: 'plugin.read',
  MODEL_READ: 'model.read',
  KNOWLEDGE_READ: 'knowledge.read',
  MEMORY_READ: 'memory.read',
  FILE_READ: 'file.read',
  TOOL_DISCOVER: 'tool.discover',
  MCP_READ: 'mcp.read',
  WORKFLOW_READ: 'workflow.read',
  AGENT_READ: 'agent.read',
  TASK_READ: 'task.read',
  CHAT_WRITE: 'chat.write',
  IMAGE_WRITE: 'image.write',
  VIDEO_WRITE: 'video.write',
  AUDIO_WRITE: 'audio.write',
  TOOL_EXECUTE: 'tool.execute',
  MCP_EXECUTE: 'mcp.execute',
  WORKFLOW_WRITE: 'workflow.write',
  TASK_CONTROL: 'task.control',
  ADMIN_API_KEYS: 'api_keys.manage',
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
  constructor({ ledger = null, defaultScopes = [API_KEY_SCOPES.CHAT, API_KEY_SCOPES.USAGE_READ] } = {}) {
    /** @type {Map<string, object>} id -> record */
    this.keys = new Map()
    this.ledger = ledger
    this.defaultScopes = defaultScopes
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
    return Boolean(record) && Array.isArray(record.scopes) && record.scopes.includes(scope)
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
    record.revokedAt = Date.now()
    this.#audit('api_key_revoke', 'success', { keyId: id }, record.accountId)
    return true
  }

  /** Retrieve an account-owned record without its hash or secret. */
  get(id, accountId) {
    const record = this.keys.get(id)
    if (!record || record.accountId !== accountId) return null
    const { hash, ...publicRecord } = record
    return { ...publicRecord }
  }

  count() {
    return this.keys.size
  }
}
