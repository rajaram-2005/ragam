import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes, randomUUID, createCipheriv, createDecipheriv } from 'node:crypto'
import { failure, runtimeFor } from './gateway.mjs'
import { normaliseConnectionCheck, normaliseProviderUsage } from './provider-verification.mjs'
import { wireFor } from '../providers/wires/index.mjs'

// Server-owned store of provider connections. Several connections, one active at a time.
//
// Why several: a person may have a local Ollama for private work and a cloud key for a model they
// need occasionally. One slot forced them to overwrite one with the other, and overwriting a
// connection discards its key — so adding a second provider meant destroying the first. Each
// connection is a separate record with its own sealed credential; activating one does not touch
// the others.
//
// What did NOT change: the file holds credentials encrypted with AES-256-GCM, `public()` never
// returns one, and there is still exactly one *active* destination for a request. Multiple stored
// connections are not multiple concurrent recipients — a request goes to the active one, and the
// UI says which.
//
// Schema 5 is `{ schema, revision, active, connections: { [id]: record } }`. Legacy
// Klyvaron tier-to-model mappings, native-model selections and retired media-provider credentials are discarded; a
// capability profile never selects an external or first-party model. A schema-1 file was a single
// record `{ kind, baseUrl, key, models, selectedModel, verified, revision }`; supported connection
// ids migrate to schema 3. The removed `litellm` id is discarded, including its sealed credential.

export const STORE_SCHEMA = 5

/** Ids a connection may carry: a catalogue provider, or a named custom OpenAI-compatible endpoint. */
export const CONNECTION_ID = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*)(?:--acct-[a-f0-9]{12})?$/

// Image and Video provider connections remain encrypted alongside Chat connections.
// Their modality determines routing and activation; they are never promoted to active Chat.

/**
 * Migrate whatever was on disk into schema 5. LiteLLM and retired media records, plus legacy tier-to-model mappings
 * are deliberately discarded; their saved provider credentials remain independent connections.
 *
 * Exported so the test can feed it a schema-1 record without writing a file first — and so the
 * migration has one implementation rather than one per caller.
 */
export function migrateState(raw) {
  if (raw === null || raw === undefined) {
    return { schema: STORE_SCHEMA, revision: 0, active: null, connections: {} }
  }
  // A schema this build does not know is refused rather than read as schema 1. Reading it as
  // schema 1 would treat a future file as a single connection with no fields and silently drop
  // every key in it — the one failure a credential store must never have.
  if (Number.isInteger(raw.schema) && raw.schema > STORE_SCHEMA) {
    throw failure('store_schema_unsupported', `The provider store uses schema ${raw.schema}; this build understands ${STORE_SCHEMA}.`, 500)
  }
  if ([2, 3, 4, STORE_SCHEMA].includes(raw.schema) && raw.connections && typeof raw.connections === 'object') {
    // Only ids the store itself could have written are loaded. That also keeps a key named
    // `__proto__` in the file from reaching an assignment, where it would set a prototype.
    const connections = {}
    for (const [id, record] of Object.entries(raw.connections)) {
      const providerId = id.split('--acct-')[0]
      if (id !== 'litellm' && CONNECTION_ID.test(id)) connections[id] = normaliseRecord(id, record)
    }
    const active = typeof raw.active === 'string' && Object.hasOwn(connections, raw.active)
      && (wireFor(runtimeFor(raw.active.split('--acct-')[0]).wire).modality ?? 'chat') === 'chat'
      ? raw.active : (Object.keys(connections).find((id) => {
          try { return (wireFor(runtimeFor(id.split('--acct-')[0]).wire).modality ?? 'chat') === 'chat' && !id.includes('--acct-') } catch { return false }
        }) ?? null)
    const activeByModality = {}
    for (const modality of ['image', 'video']) {
      const selected = raw.activeByModality?.[modality]
      if (typeof selected === 'string' && Object.hasOwn(connections, selected)) {
        try { if (wireFor(runtimeFor(selected.split('--acct-')[0]).wire).modality === modality) activeByModality[modality] = selected } catch {}
      }
    }
    return { schema: STORE_SCHEMA, revision: Number.isInteger(raw.revision) ? raw.revision : 0, active, ...(Object.keys(activeByModality).length ? { activeByModality } : {}), connections }
  }
  // Schema 1: one connection, whose id was its `kind`.
  const legacyKind = typeof raw.kind === 'string' && CONNECTION_ID.test(raw.kind) ? raw.kind : null
  const kind = legacyKind === 'litellm' ? null : legacyKind
  let active = kind
  const activeByModality = {}
  if (kind) {
    try {
      const modality = wireFor(runtimeFor(kind).wire).modality
      if (modality === 'image' || modality === 'video') { activeByModality[modality] = kind; active = null }
    } catch {}
  }
  return {
    schema: STORE_SCHEMA,
    revision: Number.isInteger(raw.revision) ? raw.revision : 0,
    active,
    ...(Object.keys(activeByModality).length ? { activeByModality } : {}),
    connections: kind ? { [kind]: normaliseRecord(kind, raw) } : {},
  }
}

function normaliseRecord(id, record = {}) {
  return {
    id,
    accountId: typeof record.accountId === 'string' && /^[0-9a-f-]{36}$/i.test(record.accountId) ? record.accountId : randomUUID(),
    accountLabel: typeof record.accountLabel === 'string' && record.accountLabel.trim() ? record.accountLabel.slice(0, 80) : 'Default account',
    scopes: normaliseScopes(record.scopes),
    baseUrl: typeof record.baseUrl === 'string' ? record.baseUrl : '',
    authMode: ['google_adc', 'entra_azure_cli'].includes(record.authMode) ? record.authMode : 'credential',
    key: record.key ?? null,
    models: Array.isArray(record.models) ? record.models.filter((model) => typeof model === 'string') : [],
    modelDetails: normaliseModelDetails(record.modelDetails),
    options: normaliseOptions(record.options),
    selectedModel: typeof record.selectedModel === 'string' ? record.selectedModel : '',
    verified: record.verified && typeof record.verified === 'object' ? { ...record.verified } : {},
    checkedAt: typeof record.checkedAt === 'string' ? record.checkedAt : null,
    connectionCheck: normaliseConnectionCheck(record.connectionCheck),
    providerUsage: normaliseProviderUsage(record.providerUsage),
    timeoutMs: validTimeout(record.timeoutMs),
    credentialExpiresAt: validExpiry(record.credentialExpiresAt),
  }
}

export class OnlineStore {
  constructor(dir) {
    mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700)
    this.file = join(dir, 'provider.json')
    const master = join(dir, 'master.key')
    if (!existsSync(master)) writeFileSync(master, randomBytes(32), { mode: 0o600, flag: 'wx' })
    chmodSync(master, 0o600)
    this.key = readFileSync(master)
    if (this.key.length !== 32) throw Error('Invalid provider encryption key')
    const raw = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : null
    this.data = migrateState(raw)
    // A migrated file is written back immediately, so a later read never has to infer the schema
    // from a record that happens to look like both.
    const hasLegacyLiteConnection = Object.hasOwn(raw?.connections ?? {}, 'litellm') || raw?.kind === 'litellm' || raw?.active === 'litellm'
    const hasLegacyKlyvaronState = Object.hasOwn(raw ?? {}, 'klyvaron')
    if (raw !== null && (raw.schema !== STORE_SCHEMA || hasLegacyLiteConnection || hasLegacyKlyvaronState)) this.#persist()
    if (existsSync(this.file)) chmodSync(this.file, 0o600)
  }

  /**
   * The active connection's record, with the store revision alongside it.
   *
   * This is a getter rather than a field so that the rest of the service — written when there was
   * one connection and which reads `store.state.models` — keeps its meaning. A missing connection
   * yields the empty record rather than `undefined`, because every caller treats it as a record.
   */
  get state() {
    const record = this.data.active ? this.data.connections[this.data.active] : null
    return { ...(record ?? emptyRecord()), revision: this.data.revision }
  }

  /** The stored record for an id, or null. `hasOwn`: `connections['__proto__']` is not a record. */
  #record(id) {
    return typeof id === 'string' && Object.hasOwn(this.data.connections, id) ? this.data.connections[id] : null
  }

  get schema() { return this.data.schema }
  get revision() { return this.data.revision }
  get active() { return this.data.active }
  get connections() { return Object.values(this.data.connections) }

  /** The id of the active connection, or null when none is configured. */
  kind() { return this.data.active }

  #persist() {
    const temp = `${this.file}.${randomBytes(8).toString('hex')}.tmp`
    writeFileSync(temp, JSON.stringify(this.data), { mode: 0o600, flag: 'wx' }); renameSync(temp, this.file)
  }

  // Local provider mutations write synchronously to disk before returning.
  flush() {}
  close() {}

  seal(secret) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return { iv: iv.toString('base64'), data: data.toString('base64'), tag: cipher.getAuthTag().toString('base64') }
  }

  /** Decrypt a server-owned secret for an outbound request; callers never expose this value. */
  unseal(sealed) {
    try { return this.#open(sealed) } catch { throw failure('credential_store_corrupt', 'A saved connection credential could not be decrypted.', 500) }
  }

  #open(sealed) {
    const { iv, data, tag } = sealed
    const cipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64')); cipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([cipher.update(Buffer.from(data, 'base64')), cipher.final()]).toString('utf8')
  }

  /**
   * What a request needs for one connection: id, runtime label, endpoint and, where one is stored,
   * the decrypted key. Never returns a sealed value and never returns another connection's key.
   */
  config(id = this.data.active) {
    if (!id) throw failure('provider_not_configured', 'Add your gateway connection in Provider Settings.', 503)
    const providerId = String(id).split('--acct-')[0]
    const runtime = runtimeFor(providerId)
    const record = this.#record(id)
    if (!record) throw failure('provider_not_configured', `No saved connection for ${runtime.label}. Add it in Provider Settings.`, 503)
    if (record.credentialExpiresAt && Date.parse(record.credentialExpiresAt) <= Date.now()) throw failure('credential_expired', 'This connection credential expired. Replace it with a renewed credential.', 409)
    if (!record.baseUrl || (runtime.keyRequired && !record.key && !((providerId === 'vertex' && record.authMode === 'google_adc') || (providerId === 'azure-openai' && record.authMode === 'entra_azure_cli')))) {
      throw failure('provider_not_configured', `Add your ${runtime.label} connection in Provider Settings.`, 503)
    }
    return { id, kind: providerId, authMode: record.authMode ?? 'credential', accountId: record.accountId, scopes: [...record.scopes], label: runtime.label, wire: runtime.wire, baseUrl: record.baseUrl, options: { ...record.options }, apiKey: record.key ? this.#open(record.key) : null, timeoutMs: record.timeoutMs ?? 120_000 }
  }

  /** Save (create or update) one connection and make it active. */
  saveConnection(id, patch, { activate = true } = {}) {
    if (!CONNECTION_ID.test(id) || id.includes('--acct-')) throw failure('invalid_runtime', 'Use a catalogue provider ID; generated account IDs are managed by the account API.', 400)
    // Refuses an id the catalogue knows to be unimplemented, before anything is stored.
    runtimeFor(id)
    const existing = this.data.connections[id] ?? emptyRecord(id)
    const safePatch = { ...patch }
    if (Object.hasOwn(safePatch, 'accountLabel')) safePatch.accountLabel = normaliseAccountLabel(safePatch.accountLabel)
    if (Object.hasOwn(safePatch, 'scopes')) safePatch.scopes = normaliseScopes(safePatch.scopes)
    if (Object.hasOwn(safePatch, 'accountId')) throw failure('invalid_account_id', 'Account IDs are server-generated opaque identifiers.', 400)
    if (Object.hasOwn(safePatch, 'modelDetails')) safePatch.modelDetails = normaliseModelDetails(safePatch.modelDetails)
    if (Object.hasOwn(safePatch, 'options')) safePatch.options = normaliseOptions(safePatch.options)
    if (Object.hasOwn(safePatch, 'connectionCheck')) safePatch.connectionCheck = normaliseConnectionCheck(safePatch.connectionCheck)
    if (Object.hasOwn(safePatch, 'providerUsage')) safePatch.providerUsage = normaliseProviderUsage(safePatch.providerUsage)
    if (Object.hasOwn(safePatch, 'timeoutMs')) safePatch.timeoutMs = validTimeout(safePatch.timeoutMs)
    if (Object.hasOwn(safePatch, 'credentialExpiresAt')) safePatch.credentialExpiresAt = validExpiry(safePatch.credentialExpiresAt)
    this.data.connections[id] = { ...existing, ...safePatch, id, accountId: existing.accountId ?? randomUUID(), accountLabel: safePatch.accountLabel ?? existing.accountLabel ?? 'Default account', scopes: safePatch.scopes ?? existing.scopes ?? [] }
    if (activate) this.data.active = id
    this.data.revision += 1
    this.#persist()
    return this.public()
  }

  updateConnection(id, patch) {
    if (!this.#record(id)) throw failure('provider_not_found', 'No such saved connection.', 404)
    return id.includes('--acct-')
      ? this.updateProviderAccount(id, patch, { activate: false })
      : this.saveConnection(id, patch, { activate: false })
  }

  /** Create a second account for an existing provider without replacing its other credentials. */
  saveProviderAccount(providerId, patch, { activate = false } = {}) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(providerId)) throw failure('invalid_runtime', 'Choose a catalogue provider ID.', 400)
    runtimeFor(providerId)
    const accountId = randomUUID()
    const suffix = accountId.replaceAll('-', '').slice(0, 12)
    const id = `${providerId}--acct-${suffix}`
    const safePatch = { ...patch, accountLabel: normaliseAccountLabel(patch.accountLabel ?? 'Account'), scopes: normaliseScopes(patch.scopes) }
    if (Object.hasOwn(safePatch, 'accountId')) throw failure('invalid_account_id', 'Account IDs are server-generated opaque identifiers.', 400)
    const existing = this.data.connections[id]
    if (existing) throw failure('provider_account_exists', 'Generated account identifier collision. Retry the operation.', 409)
    const record = { ...emptyRecord(id), ...safePatch, id, accountId, key: safePatch.key ?? null, scopes: safePatch.scopes }
    this.#writeProviderAccount(record, { activate })
    return { ...this.public(), createdConnectionId: id }
  }

  #writeProviderAccount(record, { activate = false } = {}) {
    this.data.connections[record.id] = record
    if (activate) this.data.active = record.id
    this.data.revision += 1
    this.#persist()
  }

  /** Update one existing account without changing any sibling account credentials. */
  updateProviderAccount(id, patch, { activate = false } = {}) {
    if (typeof id !== 'string' || !id.includes('--acct-') || !this.#record(id)) {
      throw failure('provider_not_found', 'No such saved provider account.', 404)
    }
    const existing = this.#record(id)
    const safePatch = { ...patch }
    if (Object.hasOwn(safePatch, 'accountLabel')) safePatch.accountLabel = normaliseAccountLabel(safePatch.accountLabel)
    if (Object.hasOwn(safePatch, 'scopes')) safePatch.scopes = normaliseScopes(safePatch.scopes)
    if (Object.hasOwn(safePatch, 'accountId')) throw failure('invalid_account_id', 'Account IDs are server-generated opaque identifiers.', 400)
    if (Object.hasOwn(safePatch, 'modelDetails')) safePatch.modelDetails = normaliseModelDetails(safePatch.modelDetails)
    if (Object.hasOwn(safePatch, 'options')) safePatch.options = normaliseOptions(safePatch.options)
    if (Object.hasOwn(safePatch, 'connectionCheck')) safePatch.connectionCheck = normaliseConnectionCheck(safePatch.connectionCheck)
    if (Object.hasOwn(safePatch, 'providerUsage')) safePatch.providerUsage = normaliseProviderUsage(safePatch.providerUsage)
    if (Object.hasOwn(safePatch, 'timeoutMs')) safePatch.timeoutMs = validTimeout(safePatch.timeoutMs)
    if (Object.hasOwn(safePatch, 'credentialExpiresAt')) safePatch.credentialExpiresAt = validExpiry(safePatch.credentialExpiresAt)
    const record = { ...existing, ...safePatch, id, accountId: existing.accountId,
      accountLabel: safePatch.accountLabel ?? existing.accountLabel,
      scopes: safePatch.scopes ?? existing.scopes }
    this.#writeProviderAccount(record, { activate })
    return this.public()
  }

  /** List stored accounts for one provider. Scope sets are intentionally not merged. */
  providerAccounts(providerId) {
    return this.connections.filter((record) => record.id === providerId || record.id.startsWith(`${providerId}--acct-`))
      .map(({ id, accountId, accountLabel, scopes }) => ({ id, accountId, accountLabel, scopes: [...scopes] }))
  }

  /** Update the active connection in place. Kept for the call sites written when there was one. */
  save(patch) {
    if (!this.data.active) throw failure('provider_not_configured', 'No active connection.', 503)
    return this.saveConnection(this.data.active, patch)
  }

  activate(id, { modality = null } = {}) {
    // Native HSG has no saved credential record. An explicit native selection
    // clears only this modality's external preference; Chat and saved peers stay
    // untouched. Revision changes invalidate prior provider-transfer approvals.
    if (id === 'klyvaron-native') {
      if (!['image', 'video'].includes(modality)) throw failure('invalid_modality', 'Native HSG can be selected only for Image or Video.', 400)
      const next = { ...(this.data.activeByModality ?? {}) }
      delete next[modality]
      this.data.activeByModality = next
      this.data.revision += 1
      this.#persist()
      return this.public()
    }
    if (!this.#record(id)) throw failure('provider_not_found', 'No such saved connection.', 404)
    const runtime = runtimeFor(String(id).split('--acct-')[0])
    if (modality && !['chat', 'image', 'video'].includes(modality)) throw failure('invalid_modality', 'Choose Chat, Image or Video.', 400)
    const actual = wireFor(runtime.wire).modality ?? 'chat'
    if (modality && actual !== modality) throw failure('invalid_modality', 'This connection does not support that modality.', 409)
    if (!modality && actual !== 'chat') throw failure('invalid_modality', 'An Image or Video connection cannot become the active Chat destination. Select it in its own Studio.', 409)
    if (actual === 'image' || actual === 'video') this.data.activeByModality = { ...(this.data.activeByModality ?? {}), [actual]: id }
    else this.data.active = id
    this.data.revision += 1
    this.#persist()
    return this.public()
  }

  /** The stored record for the active provider of a modality, or null. */
  recordForModality(modality) {
    const id = this.data.activeByModality?.[modality]
    return id ? this.#record(id) : null
  }

  /**
   * Pin an exact model on the active provider for a non-chat modality (image/video). The Chat
   * path already pins a model on the global active connection; this mirrors it for the per-modality
   * active connection that the image/video engines actually read. No fallback is performed: the
   * model must be one the endpoint advertised for that connection.
   */
  selectModelForModality(modality, model) {
    if (!['image', 'video'].includes(modality)) throw failure('invalid_modality', 'Choose Image or Video.', 400)
    const id = this.data.activeByModality?.[modality]
    if (!id) throw failure('provider_not_configured', `No active ${modality} provider connection. Choose one first.`, 409)
    const record = this.#record(id)
    if (!record) throw failure('provider_not_found', 'No such saved connection.', 404)
    const models = record.models ?? []
    if (!models.includes(model)) throw failure('model_unavailable', 'Select a listed model; no fallback is performed.', 409)
    record.selectedModel = model
    this.data.revision += 1
    this.#persist()
    return this.public()
  }

  /** Remove a connection and its credential. Any other connection is untouched. */
  removeConnection(id) {
    if (!this.#record(id)) throw failure('provider_not_found', 'No such saved connection.', 404)
    delete this.data.connections[id]
    if (this.data.active === id) this.data.active = Object.keys(this.data.connections).find((candidate) => {
      try { return (wireFor(runtimeFor(candidate.split('--acct-')[0]).wire).modality ?? 'chat') === 'chat' } catch { return false }
    }) ?? null
    if (this.data.activeByModality) this.data.activeByModality = Object.fromEntries(Object.entries(this.data.activeByModality).filter(([, selected]) => selected !== id))
    this.data.revision += 1
    this.#persist()
    return this.public()
  }

  /** The public shape. Every field is derived from the active record plus the list of ids. */
  public() {
    // A stored record whose adapter this build no longer admits must not make the whole listing
    // throw: the settings page would break and the user could not delete the offending connection.
    // It is listed with `unsupported` and `configured: false`, and a request through it is refused
    // by `config()` with the catalogue's own code.
    const describe = (id) => {
      try {
        const runtime = runtimeFor(String(id).split('--acct-')[0])
        // The wire's own controls, so the UI does not keep a second copy of which provider
        // accepts a size, an aspect ratio or a resolution. An empty list means the adapter
        // deliberately offers no such control (model-specific geometry), not that the value
        // is unknown.
        let wire = null
        try { wire = wireFor(runtime.wire) } catch { wire = null }
        return {
          runtime, unsupported: null,
          media: wire ? {
            modality: wire.modality ?? null,
            chatInputKinds: Array.isArray(wire.chatInputKinds) ? [...wire.chatInputKinds] : [],
            chatNativeSearch: wire.chatNativeSearch === true,
            chatTools: wire.chatTools === true,
            curatedModels: Array.isArray(wire.MODELS),
          } : null,
        }
      } catch (error) { return { runtime: null, unsupported: error.code ?? 'invalid_runtime', media: null } }
    }
    const records = this.connections.map((record) => {
      const { runtime, unsupported, media } = describe(record.id)
      return {
        id: record.id,
        providerId: record.id.split('--acct-')[0],
        accountId: record.accountId,
        accountLabel: record.accountLabel,
        scopes: [...record.scopes],
        label: runtime?.label ?? record.id,
        wire: runtime?.wire ?? null,
        credential: runtime?.credential ?? null,
        baseUrl: record.baseUrl,
        keyRequired: runtime?.keyRequired ?? true,
        authMode: record.authMode ?? 'credential',
        keyConfigured: Boolean(record.key),
        configured: Boolean(runtime) && Boolean(record.baseUrl) && (Boolean(record.key) || !runtime.keyRequired || runtime.id === 'vertex' && record.authMode === 'google_adc' || runtime.id === 'azure-openai' && record.authMode === 'entra_azure_cli'),
        models: record.models,
        modelDetails: record.modelDetails,
        options: record.options,
        selectedModel: record.selectedModel,
        checkedAt: record.checkedAt,
        connectionCheck: normaliseConnectionCheck(record.connectionCheck),
        providerUsage: normaliseProviderUsage(record.providerUsage),
        timeoutMs: record.timeoutMs ?? 120_000,
        credentialExpiresAt: record.credentialExpiresAt ?? null,
        verified: record.verified,
        ...(media ?? {}),
        ...(unsupported ? { unsupported } : {}),
      }
    })
    const active = this.data.active
    const record = this.#record(active)
    const runtime = active ? describe(active).runtime : null
    const view = record ? records.find((entry) => entry.id === active) : null
    return {
      // `kind` and the record fields are the pre-schema-2 shape, kept so the existing UI and
      // clients keep working. `connections` is the new list; `active` says which one they see.
      kind: active,
      active,
      name: runtime?.label ?? null,
      wire: runtime?.wire ?? null,
      credential: runtime?.credential ?? null,
      baseUrl: record?.baseUrl ?? '',
      keyRequired: runtime?.keyRequired ?? true,
      authMode: record?.authMode ?? 'credential',
      keyConfigured: Boolean(record?.key),
      configured: Boolean(view?.configured),
      models: record?.models ?? [],
      modelDetails: record?.modelDetails ?? [],
      chatInputKinds: view?.chatInputKinds ?? [],
      chatNativeSearch: view?.chatNativeSearch ?? false,
      chatTools: view?.chatTools ?? false,
      options: record?.options ?? {},
      selectedModel: record?.selectedModel ?? '',
      checkedAt: record?.checkedAt ?? null,
      verified: record?.verified ?? {},
      activeByModality: { ...(this.data.activeByModality ?? {}) },
      revision: this.data.revision,
      connections: records,
    }
  }
}

function normaliseOptions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  if (Object.hasOwn(value, 'projectId') || Object.hasOwn(value, 'location')) {
    return { ...(typeof value.projectId === 'string' ? { projectId: value.projectId } : {}), ...(typeof value.location === 'string' ? { location: value.location } : {}) }
  }
  if (typeof value.tenantId === 'string' && /^[0-9a-f-]{36}$/i.test(value.tenantId)) return { tenantId: value.tenantId }
  const accountId = value.accountId
  return typeof accountId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(accountId) ? { accountId } : {}
}
function normaliseModelDetails(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 500).filter((row) => row && typeof row.id === 'string' && row.id.length <= 240).map((row) => {
    const source = row.capabilities && typeof row.capabilities === 'object' ? row.capabilities : {}
    const strings = (items) => Array.isArray(items) ? items.filter((item) => typeof item === 'string' && item.length <= 40).slice(0, 16) : ['unknown']
    const enumValue = (item, allowed) => allowed.includes(item) ? item : 'unknown'
    const provenance = source.provenance && typeof source.provenance === 'object'
      ? { source: String(source.provenance.source ?? 'unknown').slice(0, 40), provider: String(source.provenance.provider ?? '').slice(0, 80), ...(typeof source.provenance.docs === 'string' && source.provenance.docs.startsWith('https://') ? { docs: source.provenance.docs.slice(0, 300) } : {}) }
      : { source: 'unknown', provider: '' }
    return {
      id: row.id, name: typeof row.name === 'string' ? row.name.slice(0, 240) : row.id,
      capabilities: {
        input: strings(source.input), output: strings(source.output),
        contextTokens: Number.isSafeInteger(source.contextTokens) && source.contextTokens > 0 ? source.contextTokens : null,
        maxOutputTokens: Number.isSafeInteger(source.maxOutputTokens) && source.maxOutputTokens > 0 ? source.maxOutputTokens : null,
        streaming: enumValue(source.streaming, ['documented', 'reported', 'not_supported', 'unknown']),
        tools: enumValue(source.tools, ['documented', 'reported', 'not_supported', 'not_exposed_by_ragam', 'unknown']),
        structuredOutput: enumValue(source.structuredOutput, ['documented', 'reported', 'not_supported', 'not_exposed_by_ragam', 'unknown']),
        imageInput: enumValue(source.imageInput, ['documented', 'reported', 'not_supported', 'unknown']),
        provenance,
      },
    }
  })
}
function normaliseScopes(value) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((scope) => typeof scope === 'string' && /^[a-z][a-z0-9:._/-]{0,127}$/.test(scope)))].slice(0, 64).sort()
}

function normaliseAccountLabel(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 80 || /[\x00-\x1f\x7f]/.test(value)) throw failure('invalid_account_label', 'Account label must be 1–80 printable characters.', 400)
  return value.trim()
}

function emptyRecord(id = null) {
  return { id, accountId: randomUUID(), accountLabel: 'Default account', scopes: [], baseUrl: '', key: null, models: [], modelDetails: [], options: {}, selectedModel: '', verified: {}, checkedAt: null }
}

function validTimeout(value) { return Number.isSafeInteger(value) && value >= 1000 && value <= 120_000 ? value : 120_000 }
function validExpiry(value) { return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null }
