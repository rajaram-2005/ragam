// Private personal-Core connector. Company session encrypted at rest, never returned
// to the browser. The exact endpoint is explicitly selected/trusted by this user.
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { failure } from '../online/failure.mjs'
import { readBody, sendJson } from '../online/http.mjs'
import { companyOrigin, teamJson } from './transport.mjs'

export class CompanyConnector {
  constructor(dir) { this.generation = 0; this.connecting = false; this.disconnecting = 0; this.dir = join(dir, 'company-connector'); this.path = join(this.dir, 'session.json'); this.keyPath = join(this.dir, 'session.key') }
  key() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    if (!existsSync(this.keyPath)) writeFileSync(this.keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' })
    chmodSync(this.dir, 0o700); chmodSync(this.keyPath, 0o600)
    const key = readFileSync(this.keyPath)
    if (key.length !== 32) throw failure('team_local_credential_invalid', 'Company credential key is invalid; disconnect and re-enrol.', 409)
    return key
  }
  load() {
    if (!existsSync(this.path)) return null
    try {
      const data = JSON.parse(readFileSync(this.path, 'utf8'))
      const decipher = createDecipheriv('aes-256-gcm', this.key(), Buffer.from(data.iv, 'base64'))
      decipher.setAuthTag(Buffer.from(data.tag, 'base64'))
      return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data.sealed, 'base64')), decipher.final()]).toString('utf8'))
    } catch { throw failure('team_local_credential_invalid', 'Cannot decrypt company session. Disconnect and use a new invitation.', 409) }
  }
  save(value) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key(), iv)
    const sealed = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
    const temp = this.path + '.tmp'
    rmSync(temp, { force: true })
    writeFileSync(temp, JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), sealed: sealed.toString('base64') }), { mode: 0o600, flag: 'wx' })
    renameSync(temp, this.path)
  }
  state() { const data = this.load(); return { connected: Boolean(data), origin: data?.origin ?? null, expiresAt: data?.expiresAt ?? null } }
  async connect(input, signal) {
    if (this.connecting || this.disconnecting) throw failure('team_connection_busy', 'Wait for the current company connection transition to finish.', 409)
    if (this.load()) throw failure('team_already_connected', 'Disconnect the current company session before changing destination.', 409)
    if (input.confirmed !== true) throw failure('team_destination_approval_required', 'Explicitly approve connecting and sending the invitation to this company server.', 403)
    const origin = companyOrigin(input.origin, input.allowHttp === true)
    if (typeof input.invitation !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.invitation)) throw failure('team_invitation_invalid', 'Paste a one-use company invitation.')
    const generation = this.generation
    this.connecting = true
    try {
      const result = await teamJson(origin, 'POST', '/v1/join', { body: { invitation: input.invitation }, signal })
      if (typeof result.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(result.token) || !Number.isSafeInteger(result.expiresAt)) throw failure('team_invalid_response', 'Company server returned an invalid session.', 502)
      if (generation !== this.generation || signal?.aborted) {
        // A later disconnect wins. Revoke a known late join without ever persisting it.
        try { await teamJson(origin, 'POST', '/v1/logout', { token: result.token, body: {}, timeoutMs: 5000 }) } catch { /* Remote revocation is best-effort; the credential is never saved locally. */ }
        throw failure('team_connection_cancelled', 'Connection was cancelled by a later disconnect. No company session was saved.', 409)
      }
      this.save({ origin, token: result.token, expiresAt: result.expiresAt })
      return this.state()
    } finally { this.connecting = false }
  }
  async remote(method, path, body, signal) {
    const data = this.load()
    if (!data) throw failure('team_not_connected', 'Connect to a company workspace first.', 409)
    if (data.expiresAt <= Date.now()) throw failure('team_session_expired', 'Company session expired. Request a fresh one-use invitation.', 401)
    return teamJson(data.origin, method, path, { token: data.token, body, signal })
  }
  async disconnect(signal) {
    this.generation++ // Invalidates joins before awaiting any remote logout.
    this.disconnecting++
    try {
      let data
      try { data = this.load() } catch { rmSync(this.path, { force: true }); return { disconnected: true, remoteRevocation: 'not_established' } }
      // Clear locally first; a slow/unreachable server cannot retain the connection.
      rmSync(this.path, { force: true })
      let remoteRevocation = this.connecting ? 'not_established' : 'not_connected'
      if (data) { try { await teamJson(data.origin, 'POST', '/v1/logout', { token: data.token, body: {}, signal, timeoutMs: 5000 }); remoteRevocation = 'confirmed' } catch { remoteRevocation = 'not_established' } }
      return { disconnected: true, remoteRevocation }
    } finally { this.disconnecting-- }
  }
}

export async function companyRoutes(req, res, path, session, app, signal) {
  if (!path.startsWith('/api/team/')) return false
  if (session.mode !== 'local' || session.role !== 'owner') throw failure('team_local_owner_required', 'Company connection operations require the private personal workspace owner.', 403)
  const connector = app.companyConnector ??= new CompanyConnector(app.dir)
  const body = async () => {
    const value = await readBody(req, { maxBytes: 64 * 1024 })
    delete value.principal // personal identity never leaves this private Core
    return value
  }
  if (path === '/api/team/connection') {
    if (req.method === 'GET') return sendJson(res, 200, connector.state())
    if (req.method === 'POST') return sendJson(res, 200, await connector.connect(await body(), signal))
    if (req.method === 'DELETE') return sendJson(res, 200, await connector.disconnect(signal))
  }
  const fixed = { '/api/team/sync': ['POST', '/v1/sync'], '/api/team/workspace': ['GET', '/v1/workspace'], '/api/team/invitations': ['POST', '/v1/invitations'], '/api/team/channels': ['POST', '/v1/channels'] }
  const route = fixed[path]
  if (route && req.method === route[0]) return sendJson(res, 200, await connector.remote(req.method, route[1], req.method === 'GET' ? undefined : await body(), signal))
  const extra = {
    '/api/team/direct': ['POST', '/v1/direct'], '/api/team/search': ['POST', '/v1/search'],
    '/api/team/admin/policy': [req.method === 'GET' ? 'GET' : 'PUT', '/v1/admin/policy'],
    '/api/team/admin/audit': ['POST', '/v1/admin/audit'],
    '/api/team/admin/retention/preview': ['POST', '/v1/admin/retention/preview'],
    '/api/team/admin/retention/execute': ['POST', '/v1/admin/retention/execute'],
  }[path]
  if (extra && req.method === extra[0]) return sendJson(res, 200, await connector.remote(req.method, extra[1], req.method === 'GET' ? undefined : await body(), signal))
  const dynamic = /^\/api\/team\/(members\/[a-f0-9-]{36}|channels\/[a-f0-9-]{36}\/(?:members|messages|history|ai\/review|ai\/execute))$/.exec(path)
  if (dynamic && (dynamic[1].startsWith('members/') ? req.method === 'PATCH' : dynamic[1].endsWith('/members') ? ['GET', 'PATCH'].includes(req.method) : dynamic[1].endsWith('/messages') ? ['GET', 'POST'].includes(req.method) : req.method === 'POST')) return sendJson(res, 200, await connector.remote(req.method, '/v1/' + dynamic[1], req.method === 'GET' ? undefined : await body(), signal))
  throw failure('team_not_found', 'No such personal company-connector operation.', 404)
}
