import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { OPENROUTER_OAUTH } from '../providers/auth-manifest.mjs'
import { failure } from './failure.mjs'

const COOKIE = 'aetheris_provider_authorization'
const TTL = 10 * 60_000
export const pkceChallenge = (verifier) => createHash('sha256').update(verifier).digest('base64url')
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** Only the documented OpenRouter key flow is qualified. Not OIDC, no ID tokens,
 * client secrets, refresh tokens or invented standard /token endpoint. All secrets
 * (including the PKCE verifier) stay server-side. Pending state intentionally dies
 * on restart; the encrypted resulting API key does not. */
export class ProviderAuthorization {
  constructor(app, { publicOrigin = null, now = Date.now } = {}) {
    this.app = app
    this.now = now
    this.pending = new Map()
    this.publicOrigin = publicOrigin
    if (publicOrigin) {
      let url
      try { url = new URL(publicOrigin) } catch { throw Error('Invalid provider authorization public origin.') }
      if (url.origin !== publicOrigin || url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
        throw Error('Provider authorization requires an exact HTTPS origin (HTTP loopback only for development).')
      }
    }
  }
  get enabled() { return Boolean(this.publicOrigin) }
  get redirectUri() { return this.publicOrigin ? `${this.publicOrigin}${OPENROUTER_OAUTH.redirectPath}` : null }
  cookie(binding, maxAge = TTL / 1000) {
    return `${COOKIE}=${binding}; Path=${OPENROUTER_OAUTH.redirectPath}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${this.publicOrigin?.startsWith('https://') ? '; Secure' : ''}`
  }
  prune() {
    for (const [state, entry] of this.pending) if (entry.expiresAt <= this.now()) this.pending.delete(state)
  }
  begin(session) {
    if (!this.enabled) throw failure('oauth_not_configured', 'The operator must configure AETHERIS_PROVIDER_PUBLIC_ORIGIN before browser authorization.', 409)
    if (session.role !== 'owner') throw failure('owner_required', 'Only the installation owner can authorize providers.', 403)
    this.prune()
    // One outstanding flow per live session, bounded across the installation.
    for (const [state, entry] of this.pending) if (entry.sessionToken === session.token) this.pending.delete(state)
    if (this.pending.size >= 32) throw failure('authorization_capacity', 'Too many pending authorizations. Retry later.', 429)
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const binding = randomBytes(32).toString('base64url')
    this.pending.set(state, { verifier, binding, expiresAt: this.now() + TTL, sessionToken: session.token, accountId: session.accountId, revision: this.app.store.revision })
    const url = new URL(OPENROUTER_OAUTH.authorizationEndpoint)
    url.searchParams.set('callback_url', this.redirectUri)
    url.searchParams.set('state', state)
    url.searchParams.set('code_challenge', pkceChallenge(verifier))
    url.searchParams.set('code_challenge_method', 'S256')
    url.searchParams.set('key_label', 'Aetheris Omni')
    return { authorizationUrl: url.href, cookie: this.cookie(binding) }
  }
  async complete(req, url) {
    if (!this.enabled || url.pathname !== OPENROUTER_OAUTH.redirectPath || req.headers.host !== new URL(this.publicOrigin).host) {
      throw failure('invalid_oauth_callback', 'Invalid authorization callback.', 400)
    }
    // Strict allowlist + singular parameters: no callback destination, redirect override,
    // duplicate state/code or PKCE downgrade can be supplied by the browser.
    for (const key of url.searchParams.keys()) if (!['code', 'state'].includes(key) || url.searchParams.getAll(key).length !== 1) throw failure('invalid_oauth_callback', 'Invalid authorization callback.', 400)
    const state = url.searchParams.get('state')
    const code = url.searchParams.get('code')
    const entry = this.pending.get(state)
    const binding = /(?:^|;\s*)aetheris_provider_authorization=([A-Za-z0-9_-]+)/.exec(req.headers.cookie ?? '')?.[1]
    if (!entry || !equal(binding, entry.binding)) throw failure('invalid_oauth_state', 'Authorization is missing or does not belong to this browser. Start again.', 400)
    // Consume before asynchronous work: callback replay/races cannot exchange twice.
    this.pending.delete(state)
    if (entry.expiresAt <= this.now()) throw failure('oauth_expired', 'Authorization expired. Start again.', 400)
    if (typeof code !== 'string' || !/^[A-Za-z0-9._~-]{1,2048}$/.test(code)) throw failure('invalid_oauth_callback', 'Invalid authorization code.', 400)
    const session = await this.app.sessionFor({ headers: { cookie: `aetheris_session=${entry.sessionToken}` } })
    if (!session || session.role !== 'owner' || session.accountId !== entry.accountId || session.expires <= this.now()) throw failure('unauthenticated', 'Sign in again before connecting a provider.', 401)
    if (this.app.store.revision !== entry.revision) throw failure('provider_changed', 'Provider settings changed during authorization. Start again.', 409)
    let result
    try {
      result = await this.app.gateway.request({ id: 'custom', kind: 'custom', label: 'OpenRouter authorization', baseUrl: 'https://openrouter.ai/api/v1', apiKey: null }, '/auth/keys', {
        body: { code, code_verifier: entry.verifier, code_challenge_method: 'S256' }, headers: {},
      })
    } catch { throw failure('oauth_exchange_failed', 'OpenRouter rejected or could not exchange the code. Start authorization again.', 502) }
    if (typeof result?.key !== 'string' || !/^sk-or-v1-[a-f0-9]{64}$/.test(result.key)) throw failure('oauth_exchange_failed', 'OpenRouter returned an invalid API credential.', 502)
    const currentSession = await this.app.sessionFor({ headers: { cookie: `aetheris_session=${entry.sessionToken}` } })
    if (!currentSession || currentSession.role !== 'owner' || currentSession.accountId !== entry.accountId || currentSession.expires <= this.now()) throw failure('unauthenticated', 'The owner session ended during authorization. Sign in again and revoke the unused key in OpenRouter.', 401)
    // No await between this check and the synchronous local save. A concurrent
    // disconnect/replacement cannot resurrect the previous credential.
    if (this.app.store.revision !== entry.revision) throw failure('provider_changed', 'Provider settings changed during authorization. Revoke the unused key in OpenRouter and start again.', 409)
    await this.app.configure({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: result.key }, { session, kind: 'openrouter' })
    this.app.ledger.record({ category: 'provider', action: 'authorize', outcome: 'success', subject: session.accountId, detail: { kind: 'openrouter', protocol: OPENROUTER_OAUTH.protocol } })
    return { location: `${this.publicOrigin}/#provider-authorization-saved`, cookie: this.cookie('', 0) }
  }
  cancel(providerId) {
    if (providerId === 'openrouter') this.pending.clear()
  }
  close() { this.pending.clear() }
}
