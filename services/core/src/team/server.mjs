import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { readBody, sendJson } from '../online/http.mjs'
import { failure } from '../online/failure.mjs'

// This server never mounts personal Core routes or its implicit local-owner session.
export function createCompanyServer(workspace) {
  const buckets = new Map()
  return createServer(async (req, res) => {
    res.setHeader('referrer-policy', 'no-referrer')
    res.setHeader('content-security-policy', "default-src 'none'; frame-ancestors 'none'")
    const controller = new AbortController()
    res.on('close', () => { if (!res.writableEnded) controller.abort() })
    try {
      const url = new URL(req.url, 'http://company.invalid'), path = url.pathname
      if (url.search) throw failure('invalid_team_path', 'Company API does not accept query parameters.')
      if (req.headers.origin || req.headers['sec-fetch-site'] === 'cross-site') throw failure('team_origin_rejected', 'Connect through your personal Ragam Core, not cross-origin browser requests.', 403)
      if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-aetheris-request'] !== '1') throw failure('team_csrf_rejected', 'Company API mutation requires the explicit request header.', 403)
      const now = Date.now()
      const throttle = (source, limit) => {
        for (const [key, value] of buckets) if (value.until <= now) buckets.delete(key)
        if (!buckets.has(source) && buckets.size >= 8192) throw failure('team_rate_limited', 'Server admission is busy.', 429)
        const bucket = buckets.get(source) ?? { count: 0, until: now + 60000 }
        if (++bucket.count > limit) throw failure('team_rate_limited', 'Company request limit exceeded.', 429)
        buckets.set(source, bucket)
      }
      const body = async (authenticated = true) => {
        const value = await readBody(req, { maxBytes: 64 * 1024 })
        if (authenticated) workspace.authenticate(token) // revocation while reading a slow body must win
        return value
      }
      if (req.method === 'GET' && path === '/health') return sendJson(res, 200, { status: 'ok', service: 'ragam-company-team' })
      const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
      if (req.method === 'POST' && path === '/v1/join') {
        // Ignore X-Forwarded-For: proxy operators should additionally rate-limit this route.
        throttle('join:' + (req.socket.remoteAddress ?? 'unknown'), 20)
        return sendJson(res, 200, workspace.redeem((await body(false)).invitation))
      }
      const member = workspace.authenticate(token)
      // Authenticated per-session limits avoid treating a company NAT/proxy as one member.
      throttle('session:' + createHash('sha256').update(token).digest('hex'), 120)
      if (req.method === 'POST' && path === '/v1/logout') return sendJson(res, 200, workspace.logout(token))
      if (req.method === 'POST' && path === '/v1/sync') {
        const input = await body()
        return sendJson(res, 200, await workspace.waitForChange(member.id, input.cursor, { signal: controller.signal, authenticate: () => workspace.authenticate(token) }))
      }
      const channelMembers = /^\/v1\/channels\/([a-f0-9-]{36})\/members$/.exec(path)
      if (req.method === 'GET' && channelMembers) return sendJson(res, 200, workspace.channelMembers(member.id, channelMembers[1]))
      if (req.method === 'PATCH' && channelMembers) return sendJson(res, 200, workspace.updateChannelMembers(member.id, channelMembers[1], await body()))
      if (req.method === 'POST' && path === '/v1/direct') return sendJson(res, 200, workspace.direct(member.id, await body()))
      if (req.method === 'POST' && path === '/v1/search') return sendJson(res, 200, workspace.queryMessages(member.id, await body()))
      const history = /^\/v1\/channels\/([a-f0-9-]{36})\/history$/.exec(path)
      if (req.method === 'POST' && history) return sendJson(res, 200, workspace.queryMessages(member.id, await body(), history[1]))
      if (req.method === 'GET' && path === '/v1/admin/policy') return sendJson(res, 200, workspace.readPolicy(member.id))
      if (req.method === 'PUT' && path === '/v1/admin/policy') return sendJson(res, 200, workspace.savePolicy(member.id, await body()))
      if (req.method === 'POST' && path === '/v1/admin/audit') return sendJson(res, 200, workspace.auditPage(member.id, await body()))
      if (req.method === 'POST' && path === '/v1/admin/retention/preview') return sendJson(res, 200, workspace.retentionPreview(member.id, await body()))
      if (req.method === 'POST' && path === '/v1/admin/retention/execute') return sendJson(res, 200, workspace.retentionExecute(member.id, await body()))
      if (req.method === 'GET' && path === '/v1/workspace') return sendJson(res, 200, workspace.state(member.id))
      if (req.method === 'POST' && path === '/v1/invitations') return sendJson(res, 201, workspace.invite(member.id, await body()))
      if (req.method === 'POST' && path === '/v1/channels') return sendJson(res, 201, workspace.createChannel(member.id, await body()))
      const update = /^\/v1\/members\/([a-f0-9-]{36})$/.exec(path)
      if (req.method === 'PATCH' && update) return sendJson(res, 200, workspace.updateMember(member.id, update[1], await body()))
      const channel = /^\/v1\/channels\/([a-f0-9-]{36})\/(messages|ai\/review|ai\/execute)$/.exec(path)
      if (channel) {
        const [, id, action] = channel
        if (req.method === 'GET' && action === 'messages') return sendJson(res, 200, { messages: workspace.messages(member.id, id) })
        if (req.method === 'POST' && action === 'messages') return sendJson(res, 201, workspace.post(member.id, id, await body()))
        if (req.method === 'POST' && action === 'ai/review') return sendJson(res, 200, await workspace.prepareAi(member.id, id, await body(), { signal: controller.signal }))
        if (req.method === 'POST' && action === 'ai/execute') return sendJson(res, 201, await workspace.executeAi(member.id, id, await body(), { signal: controller.signal }))
      }
      throw failure('team_not_found', 'No such company operation.', 404)
    } catch (error) {
      if (res.destroyed) return
      const safe = /^(team_|invalid_team_)/.test(error?.code ?? '') || ['invalid_json', 'invalid_content_type', 'body_too_large'].includes(error?.code)
      sendJson(res, safe ? error.status ?? 400 : 500, { error: safe ? error.code : 'team_server_error', message: safe ? error.message : 'Company request failed. No raw provider or database error is exposed.' })
    }
  })
}
