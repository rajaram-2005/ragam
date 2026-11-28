import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { failure, runtimeFor } from './gateway.mjs'
import { wireFor } from '../providers/wires/index.mjs'
import { normaliseProviderGrant, grantAllows, providerGrantFingerprint } from './provider-identity.mjs'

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
// Schema 4 keeps the connection id separate from the provider catalogue id. This permits
// multiple independently encrypted accounts for one provider while preserving schema-1..3 ids.
// Legacy Klyvaron tier-to-model mappings and native-model selections remain discarded.

export const STORE_SCHEMA = 4

/** Ids a connection may carry: a catalogue provider, or a named custom OpenAI-compatible endpoint. */
export const CONNECTION_ID = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*)$/

/**
 * Migrate whatever was on disk into schema 3. LiteLLM records and legacy tier-to-model mappings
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
  if ([2, 3, STORE_SCHEMA].includes(raw.schema) && raw.connections && typeof raw.connections === 'object') {
    // Only ids the store itself could have written are loaded. That also keeps a key named
    // `__proto__` in the file from reaching an assignment, where it would set a prototype.
    const connections = {}
    for (const [id, record] of Object.entries(raw.connections)) {
      if (id !== 'litellm' && CONNECTION_ID.test(id)) connections[id] = normaliseRecord(id, record)
    }
    const active = typeof raw.active === 'string' && Object.hasOwn(connections, raw.active)
      ? raw.active : (Object.keys(connections)[0] ?? null)
    return { schema: STORE_SCHEMA, revision: Number.isInteger(raw.revision) ? raw.revision : 0, active, connections }
  }
  // Schema 1: one connection, whose id was its `kind`.
  const legacyKind = typeof raw.kind === 'string' && CONNECTION_ID.test(raw.kind) ? raw.kind : null
  const kind = legacyKind === 'litellm' ? null : legacyKind
  return {
    schema: STORE_SCHEMA,
    revision: Number.isInteger(raw.revision) ? raw.revision : 0,
    active: kind,
    connections: kind ? { [kind]: normaliseRecord(kind, raw) } : {},
  }
}

function normaliseRecord(id, record = {}) {
  const providerId = typeof record.providerId === 'string' && CONNECTION_ID.test(record.providerId) ? record.providerId : id
  return {
    id,
    providerId,
    account: normaliseAccount(record.account),
    oauth: normaliseOAuth(record.oauth),
    baseUrl: typeof record.baseUrl === 'string' ? record.baseUrl : '',
    key: record.key ?? null,
    models: Array.isArray(record.models) ? record.models.filter((model) => typeof model === 'string') : [],
    modelDetails: normaliseModelDetails(record.modelDetails),
    options: normaliseOptions(record.options),
    selectedModel: typeof record.selectedModel === 'string' ? record.selectedModel : '',
    verified: record.verified && typeof record.verified === 'object' ? { ...record.verified } : {},
    checkedAt: typeof record.checkedAt === 'string' ? record.checkedAt : null,
  }
}

export class OnlineStore {
  constructor(dir) {
    mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700)
    this.file = join(dir, 'provider.json')
    const master = join(dir, 'master.key')
    if (!existsSync(master)) writeFileSync(master, randomBytes(32), { mode: 0o600, flag: 'wx' })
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
    const record = this.#record(id)
    if (!record) throw failure('provider_not_configured', 'No saved connection for this provider account. Add it in Provider Settings.', 503)
    const providerId = record.providerId ?? id
    const runtime = runtimeFor(providerId)
    if (!record.baseUrl || (runtime.keyRequired && !record.key)) {
      throw failure('provider_not_configured', `Add your ${runtime.label} connection in Provider Settings.`, 503)
    }
    if (record.oauth && record.oauth.expiresAt <= Date.now()) throw failure('oauth_access_token_expired', 'The saved OAuth access token has expired. Refresh the provider account before making requests.', 401)
    return { id: providerId, providerId, connectionId: id, account: record.account, kind: providerId, label: runtime.label, wire: runtime.wire, baseUrl: record.baseUrl, options: { ...record.options }, apiKey: record.key ? this.#open(record.key) : null, authType: record.oauth?.type ?? 'api_key', authExpiresAt: record.oauth?.expiresAt ?? null }
  }

  /** Provider catalogue id behind a saved connection/account id. */
  providerId(id = this.data.active) { return this.#record(id)?.providerId ?? null }

  /** Save OAuth tokens only as authenticated ciphertext, retaining explicit identity/scope metadata. */
  saveOAuthConnection(id, { providerId, account, baseUrl, options = {}, auth, accessToken, refreshToken = null, clientSecret = null }) {
    if (typeof accessToken !== 'string' || accessToken.length < 8 || accessToken.length > 16_384 || /[\r\n]/.test(accessToken)) {
      throw failure('oauth_access_token_invalid', 'The OAuth access token is invalid.', 400)
    }
    const grant = normaliseProviderGrant(auth?.grant)
    const scopes = Array.isArray(auth?.scopes) ? [...new Set(auth.scopes)] : []
    if (!scopes.length || scopes.some((scope) => !grant.scopes.includes(scope))) throw failure('oauth_scope_mismatch', 'The token scopes must be covered by the verified provider grant.', 400)
    const expiresAt = Number(auth.expiresAt)
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw failure('oauth_expiry_invalid', 'OAuth token expiry must be in the future.', 400)
    if (refreshToken !== null && (typeof refreshToken !== 'string' || refreshToken.length < 8 || refreshToken.length > 16_384 || /[\\r\\n]/.test(refreshToken))) throw failure('oauth_refresh_token_invalid', 'The OAuth refresh token is invalid.', 400)
    if (clientSecret !== null && (typeof clientSecret !== 'string' || clientSecret.length > 4096 || /[\\r\\n]/.test(clientSecret))) throw failure('oauth_client_secret_invalid', 'The OAuth client secret is invalid.', 400)
    const oauth = {
      type: 'oauth2_oidc',
      issuer: String(auth.issuer), tokenEndpoint: String(auth.tokenEndpoint), jwksUri: String(auth.jwksUri),
      userinfoEndpoint: typeof auth.userinfoEndpoint === 'string' ? auth.userinfoEndpoint : null,
      revocationEndpoint: typeof auth.revocationEndpoint === 'string' ? auth.revocationEndpoint : null,
      clientId: String(auth.clientId),
      tokenAuthMethods: Array.isArray(auth.tokenAuthMethods) ? [...new Set(auth.tokenAuthMethods.filter((method) => ['none', 'client_secret_post', 'client_secret_basic'].includes(method)))] : [],
      clientSecret: clientSecret ? this.seal(clientSecret) : null,
      refreshToken: refreshToken ? this.seal(refreshToken) : null,
      expiresAt, scopes, audience: grant.audience, grant,
      grantFingerprint: providerGrantFingerprint(providerId, grant),
    }
    return this.saveConnection(id, {
      providerId, account, baseUrl, options, key: this.seal(accessToken), oauth,
      models: [], modelDetails: [], selectedModel: '', verified: {}, checkedAt: null,
    })
  }

  /** Save renewable credentials obtained from a host-owned CLI; only the encrypted credential is durable. */
  saveManagedCredential(id, { providerId, account, baseUrl, credential, auth }) {
    if (!['google_adc', 'aws_sso_cli', 'entra_cli'].includes(auth?.type)) throw failure('managed_auth_invalid', 'Unsupported managed credential acquisition method.', 400)
    if (typeof credential !== 'string' || credential.length < 8 || credential.length > 16_384 || /[\r\n]/.test(credential)) throw failure('managed_auth_invalid', 'The managed credential payload is invalid.', 400)
    const metadata = normaliseOAuth({ ...auth, expiresAt: Number(auth.expiresAt) })
    if (!metadata || metadata.expiresAt <= Date.now()) throw failure('managed_auth_expiry_invalid', 'Managed credential expiry must be in the future.', 400)
    return this.saveConnection(id, { providerId, account, baseUrl, key: this.seal(credential), oauth: metadata, models: [], modelDetails: [], selectedModel: '', verified: {}, checkedAt: null })
  }

  /** Privileged internal read for host-owned credential refresh; never expose through public(). */
  managedCredential(id) {
    const record = this.#record(id)
    if (!record?.oauth || !['google_adc', 'aws_sso_cli', 'entra_cli'].includes(record.oauth.type) || !record.key) throw failure('managed_auth_not_configured', 'This provider account does not use managed CLI authentication.', 404)
    return Object.freeze({ ...record.oauth, credential: this.#open(record.key) })
  }

  /** Atomically replace a CLI-acquired credential while retaining its non-secret acquisition settings. */
  updateManagedCredential(id, { credential, expiresAt }) {
    const record = this.#record(id)
    if (!record?.oauth || !['google_adc', 'aws_sso_cli', 'entra_cli'].includes(record.oauth.type)) throw failure('managed_auth_not_configured', 'This provider account does not use managed CLI authentication.', 404)
    if (typeof credential !== 'string' || credential.length < 8 || credential.length > 16_384 || /[\r\n]/.test(credential)) throw failure('managed_auth_invalid', 'The refreshed managed credential is invalid.', 400)
    const expiry = Number(expiresAt)
    if (!Number.isFinite(expiry) || expiry <= Date.now()) throw failure('managed_auth_expiry_invalid', 'Managed credential expiry must be in the future.', 400)
    return this.saveConnection(id, { key: this.seal(credential), oauth: { ...record.oauth, expiresAt: expiry } })
  }

  /** Privileged internal read; tokens are decrypted only for refresh/revocation operations. */
  oauthCredentials(id) {
    const record = this.#record(id)
    if (!record?.oauth || record.oauth.type !== 'oauth2_oidc' || !record.key) throw failure('oauth_not_configured', 'This provider account has no saved OIDC grant.', 404)
    return Object.freeze({
      ...record.oauth,
      accessToken: this.#open(record.key),
      refreshToken: record.oauth.refreshToken ? this.#open(record.oauth.refreshToken) : null,
      clientSecret: record.oauth.clientSecret ? this.#open(record.oauth.clientSecret) : null,
    })
  }

  /** Replace tokens after refresh and persist rotation before returning the new credentials. */
  updateOAuthTokens(id, { accessToken, refreshToken, expiresAt, scopes = null }) {
    if (typeof accessToken !== 'string' || accessToken.length < 8 || accessToken.length > 16_384 || /[\r\n]/.test(accessToken)) {
      throw failure('oauth_access_token_invalid', 'The refreshed OAuth access token is invalid.', 400)
    }
    if (refreshToken !== undefined && refreshToken !== null && (typeof refreshToken !== 'string' || refreshToken.length < 8 || refreshToken.length > 16_384 || /[\\r\\n]/.test(refreshToken))) {
      throw failure('oauth_refresh_token_invalid', 'The refreshed OAuth refresh token is invalid.', 400)
    }
    const record = this.#record(id)
    if (!record?.oauth || record.oauth.type !== 'oauth2_oidc') throw failure('oauth_not_configured', 'This provider account has no saved OIDC grant.', 404)
    const effectiveScopes = scopes ?? record.oauth.scopes
    if (!Array.isArray(effectiveScopes) || !effectiveScopes.length || effectiveScopes.some((scope) => !record.oauth.grant.scopes.includes(scope))) {
      throw failure('oauth_scope_escalation', 'Refreshed token scopes exceed the stored provider grant.', 409)
    }
    const nextGrant = normaliseProviderGrant({ ...record.oauth.grant, scopes: effectiveScopes })
    const oauth = {
      ...record.oauth,
      refreshToken: refreshToken ? this.seal(refreshToken) : record.oauth.refreshToken,
      expiresAt: Number(expiresAt), scopes: [...effectiveScopes], grant: nextGrant,
      grantFingerprint: providerGrantFingerprint(record.providerId, nextGrant),
    }
    if (!Number.isFinite(oauth.expiresAt) || oauth.expiresAt <= Date.now()) throw failure('oauth_expiry_invalid', 'Refreshed token expiry must be in the future.', 400)
    return this.saveConnection(id, { key: this.seal(accessToken), oauth })
  }

  /** Sharing is allowed only for the exact same issuer, subject, account and audience with subset scopes. */
  canShareOAuthCredential(id, requestedGrant) {
    const record = this.#record(id)
    if (!record?.oauth || record.oauth.type !== 'oauth2_oidc') return false
    try { return grantAllows(record.oauth.grant, requestedGrant) } catch { return false }
  }

  /** Clear OAuth token material locally, regardless of whether vendor revocation is available. */
  removeOAuthCredential(id) {
    const record = this.#record(id)
    if (!record?.oauth) return false
    this.data.connections[id] = { ...record, key: null, oauth: null }
    this.data.revision += 1
    this.#persist()
    return true
  }

  /** Save (create or update) one provider account and make it active. */
  saveConnection(id, patch) {
    if (!CONNECTION_ID.test(id)) throw failure('invalid_runtime', 'Connection ids are lower-case words separated by single hyphens.', 400)
    const existing = this.data.connections[id] ?? emptyRecord(id)
    const providerId = patch.providerId ?? existing.providerId ?? id
    // Refuses an id the catalogue knows to be unimplemented, before anything is stored.
    runtimeFor(providerId)
    if (existing.providerId && existing.providerId !== providerId) throw failure('provider_account_immutable', 'A saved account cannot be reassigned to another provider.', 409)
    const safePatch = { ...patch }
    if (Object.hasOwn(safePatch, 'modelDetails')) safePatch.modelDetails = normaliseModelDetails(safePatch.modelDetails)
    if (Object.hasOwn(safePatch, 'options')) safePatch.options = normaliseOptions(safePatch.options)
    if (Object.hasOwn(safePatch, 'account')) safePatch.account = normaliseAccount(safePatch.account)
    safePatch.providerId = providerId
    this.data.connections[id] = { ...existing, ...safePatch, id, providerId }
    this.data.active = id
    this.data.revision += 1
    this.#persist()
    return this.public()
  }

  /** Update the active connection in place. Kept for the call sites written when there was one. */
  save(patch) {
    if (!this.data.active) throw failure('provider_not_configured', 'No active connection.', 503)
    return this.saveConnection(this.data.active, patch)
  }

  activate(id) {
    const record = this.#record(id)
    if (!record) throw failure('provider_not_found', 'No such saved connection.', 404)
    runtimeFor(record.providerId ?? id)
    this.data.active = id
    this.data.revision += 1
    this.#persist()
    return this.public()
  }

  /** Remove a connection and its credential. Any other connection is untouched. */
  removeConnection(id) {
    if (!this.#record(id)) throw failure('provider_not_found', 'No such saved connection.', 404)
    delete this.data.connections[id]
    if (this.data.active === id) this.data.active = Object.keys(this.data.connections)[0] ?? null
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
        const record = this.#record(id)
        const runtime = runtimeFor(record?.providerId ?? id)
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
            sizes: Array.isArray(wire.SIZES) ? [...wire.SIZES] : [],
            aspectRatios: Array.isArray(wire.ASPECT_RATIOS) ? [...wire.ASPECT_RATIOS] : [],
            resolutions: Array.isArray(wire.RESOLUTIONS) ? [...wire.RESOLUTIONS] : [],
            curatedModels: Array.isArray(wire.MODELS),
          } : null,
        }
      } catch (error) { return { runtime: null, unsupported: error.code ?? 'invalid_runtime', media: null } }
    }
    const records = this.connections.map((record) => {
      const { runtime, unsupported, media } = describe(record.id)
      return {
        id: record.id,
        providerId: record.providerId ?? record.id,
        account: record.account ?? null,
        label: runtime ? `${runtime.label}${record.account?.label ? ` · ${record.account.label}` : ''}` : record.id,
        wire: runtime?.wire ?? null,
        credential: runtime?.credential ?? null,
        baseUrl: record.baseUrl,
        keyRequired: runtime?.keyRequired ?? true,
        keyConfigured: Boolean(record.key),
        authType: record.oauth?.type ?? 'api_key',
        authExpiresAt: record.oauth?.expiresAt ?? null,
        authScopes: record.oauth?.scopes ?? [],
        configured: Boolean(runtime) && Boolean(record.baseUrl) && (Boolean(record.key) || !runtime.keyRequired),
        models: record.models,
        modelDetails: record.modelDetails,
        options: record.options,
        selectedModel: record.selectedModel,
        checkedAt: record.checkedAt,
        verified: record.verified,
        ...(media ?? {}),
        ...(unsupported ? { unsupported } : {}),
      }
    })
    // Which saved connection a media request will use, computed once here so the settings
    // page and the Image/Video areas agree with the server rather than each implementing a
    // preference rule that can drift. A configured connection is required; an unconfigured
    // OpenAI Images record must not shadow a configured Gemini Images one.
    const usable = records.filter((record) => record.configured)
    const preferredImage = usable.find((record) => record.wire === 'openai_images' && record.modality === 'image')
      ?? usable.find((record) => record.modality === 'image') ?? null
    const preferredVideo = usable.find((record) => record.wire === 'gemini_veo' && record.modality === 'video')
      ?? usable.find((record) => record.modality === 'video') ?? null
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
      revision: this.data.revision,
      connections: records,
      // The connection each media area will act on, and why it is not simply the active one:
      // chat may be pointed at a text provider while images are rendered by another.
      preferred: {
        image: preferredImage?.id ?? null,
        video: preferredVideo?.id ?? null,
      },
    }
  }
}

function normaliseOAuth(value) {
  if (!value || typeof value !== 'object') return null
  const expiresAt = Number(value.expiresAt)
  if (!Number.isFinite(expiresAt)) throw failure('auth_store_corrupt', 'Saved managed credential expiry is invalid.', 500)
  if (['google_adc', 'aws_sso_cli', 'entra_cli'].includes(value.type)) {
    if (value.type === 'google_adc') {
      const scopes = Array.isArray(value.scopes) ? [...new Set(value.scopes.filter((scope) => typeof scope === 'string' && scope.length <= 256))] : []
      if (!scopes.length) throw failure('auth_store_corrupt', 'Saved Google ADC scopes are invalid.', 500)
      return { type: value.type, expiresAt, scopes }
    }
    if (value.type === 'aws_sso_cli') {
      if (typeof value.profile !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value.profile)
        || typeof value.region !== 'string' || !/^[a-z]{2}(-[a-z]+)+-\d$/.test(value.region)) throw failure('auth_store_corrupt', 'Saved AWS SSO profile or region is invalid.', 500)
      return { type: value.type, expiresAt, profile: value.profile, region: value.region }
    }
    if (typeof value.scope !== 'string' || !/^[A-Za-z0-9:._/-]{1,256}$/.test(value.scope)) throw failure('auth_store_corrupt', 'Saved Microsoft Entra scope is invalid.', 500)
    return { type: value.type, expiresAt, scope: value.scope, tenantId: typeof value.tenantId === 'string' ? value.tenantId : null }
  }
  if (!['oauth2_oidc', 'oauth2'].includes(value.type)) return null
  const grant = normaliseProviderGrant(value.grant)
  const sealed = (item) => item && typeof item === 'object'
    && ['iv', 'data', 'tag'].every((key) => typeof item[key] === 'string') ? item : null
  const strings = ['issuer', 'tokenEndpoint', 'jwksUri', 'clientId']
  if (strings.some((key) => typeof value[key] !== 'string' || !value[key] || value[key].length > 1024)) {
    throw failure('oauth_store_corrupt', 'Saved OAuth metadata is invalid.', 500)
  }
  const scopes = Array.isArray(value.scopes) ? [...new Set(value.scopes.filter((scope) => typeof scope === 'string' && scope.length <= 256))] : []
  if (!scopes.length || scopes.some((scope) => !grant.scopes.includes(scope))) throw failure('oauth_store_corrupt', 'Saved OAuth scopes are invalid.', 500)
  if (value.clientSecret && !sealed(value.clientSecret)) throw failure('oauth_store_corrupt', 'Saved OAuth client secret envelope is invalid.', 500)
  if (value.refreshToken && !sealed(value.refreshToken)) throw failure('oauth_store_corrupt', 'Saved OAuth refresh token envelope is invalid.', 500)
  return {
    type: 'oauth2_oidc', issuer: value.issuer, tokenEndpoint: value.tokenEndpoint, jwksUri: value.jwksUri,
    userinfoEndpoint: typeof value.userinfoEndpoint === 'string' ? value.userinfoEndpoint : null,
    revocationEndpoint: typeof value.revocationEndpoint === 'string' ? value.revocationEndpoint : null,
    clientId: value.clientId,
    tokenAuthMethods: Array.isArray(value.tokenAuthMethods) ? value.tokenAuthMethods.filter((method) => ['none', 'client_secret_post', 'client_secret_basic'].includes(method)) : [],
    clientSecret: value.clientSecret ?? null, refreshToken: value.refreshToken ?? null,
    expiresAt, scopes, audience: grant.audience, grant,
    grantFingerprint: typeof value.grantFingerprint === 'string' ? value.grantFingerprint : null,
  }
}
function normaliseAccount(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const rawId = typeof value.id === 'string' ? value.id.trim() : ''
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(rawId)) throw failure('invalid_provider_account', 'Account ids must be stable, lower-risk identifiers.', 400)
  const id = rawId.toLowerCase()
  const label = typeof value.label === 'string' ? value.label.trim().slice(0, 100) : ''
  return { id, ...(label ? { label } : {}) }
}
function normaliseOptions(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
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
function emptyRecord(id = null) {
  return { id, providerId: null, account: null, baseUrl: '', key: null, oauth: null, models: [], modelDetails: [], options: {}, selectedModel: '', verified: {}, checkedAt: null }
}
