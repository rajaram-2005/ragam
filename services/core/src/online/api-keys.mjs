// Developer API keys for Ragam and its integrated Aetheris capabilities.
//
// Plaintext keys are returned once. Only a SHA-256 digest is stored. The optional
// durable file is atomically replaced with mode 0600 inside the installation data
// directory (0700); a malformed or unknown schema fails closed without resetting keys.

import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const API_KEY_SCOPES = Object.freeze({
  CHAT: 'chat',
  IMAGE: 'image',
  VIDEO: 'video',
  USAGE_READ: 'usage.read',
  PLUGIN_READ: 'plugin.read',
  MODEL_READ: 'model.read',
  KNOWLEDGE_READ: 'knowledge.read',
  KNOWLEDGE_WRITE: 'knowledge.write',
  MEMORY_READ: 'memory.read',
  MEMORY_WRITE: 'memory.write',
  FILE_READ: 'file.read',
  FILE_WRITE: 'file.write',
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

const KEY_PREFIX = 'ragam_'
const KEY_BODY_BYTES = 24
const STORE_SCHEMA = 1
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const HASH_PATTERN = /^[0-9a-f]{64}$/
const SCOPE_VALUES = new Set(Object.values(API_KEY_SCOPES))

function hashKey(secret) {
  return createHash('sha256').update(secret).digest('hex')
}

function generateSecret() {
  return KEY_PREFIX + randomBytes(KEY_BODY_BYTES).toString('hex')
}

function normaliseStoredRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)
    || !UUID_PATTERN.test(String(record.id ?? ''))
    || !HASH_PATTERN.test(String(record.hash ?? ''))
    || typeof record.label !== 'string'
    || typeof record.prefix !== 'string' || !/^ragam_[0-9a-f]{8}$/.test(record.prefix)
    || !Array.isArray(record.scopes) || record.scopes.length > SCOPE_VALUES.size
    || record.scopes.some((scope) => !SCOPE_VALUES.has(scope))
    || !(record.accountId === null || UUID_PATTERN.test(String(record.accountId ?? '')))
    || !Number.isSafeInteger(record.createdAt) || record.createdAt < 0
    || !(record.revokedAt === null || (Number.isSafeInteger(record.revokedAt) && record.revokedAt >= record.createdAt))) {
    throw new ApiKeyError('The saved API key store is invalid. No keys were loaded or reset.', { code: 'api_key_store_invalid', status: 500 })
  }
  return {
    id: record.id,
    label: record.label.slice(0, 200),
    scopes: [...new Set(record.scopes)],
    accountId: record.accountId,
    prefix: record.prefix,
    hash: record.hash,
    createdAt: record.createdAt,
    revokedAt: record.revokedAt,
  }
}

export class ApiKeyStore {
  constructor({
    ledger = null,
    defaultScopes = [API_KEY_SCOPES.CHAT_WRITE, API_KEY_SCOPES.USAGE_READ],
    filePath = null,
  } = {}) {
    this.keys = new Map()
    this.ledger = ledger
    this.defaultScopes = defaultScopes
    this.filePath = filePath ? resolve(filePath) : null
    if (this.filePath) this.#load()
  }

  #load() {
    const directory = dirname(this.filePath)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    if (!existsSync(this.filePath)) return
    let data
    try {
      data = JSON.parse(readFileSync(this.filePath, 'utf8'))
    } catch {
      throw new ApiKeyError('The saved API key store cannot be read. No keys were reset.', { code: 'api_key_store_invalid', status: 500 })
    }
    if (!data || data.schema !== STORE_SCHEMA || !Array.isArray(data.keys)) {
      throw new ApiKeyError('The saved API key store uses an unsupported schema. No keys were reset.', { code: 'api_key_store_schema', status: 500 })
    }
    const loaded = new Map()
    for (const raw of data.keys) {
      const record = normaliseStoredRecord(raw)
      if (loaded.has(record.id)) throw new ApiKeyError('The saved API key store contains duplicate IDs.', { code: 'api_key_store_invalid', status: 500 })
      loaded.set(record.id, record)
    }
    this.keys = loaded
    chmodSync(this.filePath, 0o600)
  }

  #persist() {
    if (!this.filePath) return
    const directory = dirname(this.filePath)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    const temporary = join(directory, `.api-keys-${randomBytes(8).toString('hex')}.tmp`)
    const payload = JSON.stringify({ schema: STORE_SCHEMA, keys: [...this.keys.values()] })
    try {
      writeFileSync(temporary, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      renameSync(temporary, this.filePath)
      chmodSync(this.filePath, 0o600)
    } catch (error) {
      throw new ApiKeyError('The API key store could not be saved. The requested key change was not accepted.', { code: 'api_key_store_write_failed', status: 500 })
    }
  }

  #audit(action, outcome, detail, subject = null) {
    this.ledger?.record?.({ category: 'api_key', action, outcome, subject, detail })
  }

  #validateScopes(scopes) {
    const list = Array.isArray(scopes) ? scopes : this.defaultScopes
    if (list.length > SCOPE_VALUES.size) throw new ApiKeyError('Too many scopes were requested.', { code: 'invalid_scope' })
    for (const scope of list) {
      if (!SCOPE_VALUES.has(scope)) throw new ApiKeyError(`unknown API key scope '${scope}'`, { code: 'invalid_scope' })
    }
    return [...new Set(list)]
  }

  /** Issue a key once; only its digest is stored. */
  issue({ label = '', scopes = null, accountId = null } = {}) {
    const scopeList = this.#validateScopes(scopes)
    if (accountId !== null && !UUID_PATTERN.test(String(accountId))) {
      throw new ApiKeyError('API keys must belong to a valid account.', { code: 'invalid_account' })
    }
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
    try {
      this.#persist()
    } catch (error) {
      this.keys.delete(id)
      throw error
    }
    this.#audit('api_key_issue', 'success', { label: record.label, scopes: scopeList }, accountId ?? id)
    return { id, secret, label: record.label, scopes: scopeList, createdAt: record.createdAt }
  }

  /** Verify the exact bearer; unknown or revoked keys return null. */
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

  allows(record, scope) {
    return Boolean(record) && Array.isArray(record.scopes) && record.scopes.includes(scope)
  }

  list() {
    return [...this.keys.values()].map(({ hash, ...record }) => ({ ...record, scopes: [...record.scopes] }))
  }

  get(id, accountId) {
    const record = this.keys.get(id)
    if (!record || record.accountId !== accountId) return null
    const { hash, ...publicRecord } = record
    return { ...publicRecord, scopes: [...publicRecord.scopes] }
  }

  revoke(id) {
    const record = this.keys.get(id)
    if (!record || record.revokedAt) return false
    const previous = record.revokedAt
    record.revokedAt = Date.now()
    try {
      this.#persist()
    } catch (error) {
      record.revokedAt = previous
      throw error
    }
    this.#audit('api_key_revoke', 'success', { keyId: id }, record.accountId)
    return true
  }

  count() {
    return this.keys.size
  }
}
