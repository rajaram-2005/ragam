import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, readFileSync, statSync, existsSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CompanyConnector } from '../src/team/connector.mjs'
import { CompanyWorkspace } from '../src/team/workspace.mjs'
import { createCompanyServer } from '../src/team/server.mjs'
import { companyCoreBridge, companyOrigin, teamJson } from '../src/team/transport.mjs'
import { OnlineApp } from '../src/online/app.mjs'
import { generateWindowsCompany } from '../../../scripts/company-windows.mjs'
import { generateCompanyDeployment } from '../../../scripts/company-deploy.mjs'
import { backupCompany, restoreCompany } from '../../../scripts/company-storage.mjs'
import { startCompany } from '../../../scripts/company-server.mjs'

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) })
const temporary = t => { const dir = mkdtempSync(join(tmpdir(), 'ragam-company-test-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir }
const setup = (t, options = {}) => {
  const dir = temporary(t), workspace = new CompanyWorkspace({ dir, ...options })
  t.after(() => workspace.close())
  const invitation = workspace.bootstrap(), owner = workspace.redeem(invitation)
  const channel = workspace.state(owner.member.id).channels.find(c => c.kind === 'human')
  return { workspace, dir, invitation, owner, channel }
}
const code = expected => error => error.code === expected
const route = { provider: 'openai', model: 'fixture-model', revision: 1 }
const approve = review => ({ approvalId: review.id, digest: review.digest, approved: true })

test('team invitations are one-use, hashed, expiring; sessions persist and revoke independently', t => {
  let now = Date.now()
  const { workspace: w, owner, invitation, dir, channel } = setup(t, { now: () => now })
  assert.equal(w.bootstrap(), null)
  assert.throws(() => w.redeem(invitation), code('team_invitation_invalid'))
  const invite = w.invite(owner.member.id, { name: 'Colleague' }), member = w.redeem(invite.invitation)
  assert.equal(member.member.ai, false)
  assert.equal(w.authenticate(member.token).id, member.member.id)
  assert.throws(() => w.invite(member.member.id, { name: 'Not allowed' }), code('team_forbidden'))
  assert.throws(() => w.updateMember(owner.member.id, owner.member.id, { ai: false, active: false }), code('team_owner_protected'))
  w.post(member.member.id, channel.id, { text: 'Company-owned message', memberId: owner.member.id })
  assert.equal(w.messages(owner.member.id, channel.id)[0].member_id, member.member.id)
  const disk = readFileSync(join(dir, 'company.sqlite'))
  assert.equal(disk.includes(Buffer.from(member.token)), false)
  assert.equal(disk.includes(Buffer.from(invite.invitation)), false)
  assert.equal(statSync(join(dir, 'company.sqlite')).mode & 0o777, 0o600)
  w.updateMember(owner.member.id, member.member.id, { ai: true, active: true })
  assert.throws(() => w.authenticate(member.token), code('team_unauthenticated'))
  const fresh = w.redeem(w.invite(owner.member.id, { memberId: member.member.id }).invitation)
  assert.equal(fresh.member.ai, true)
  w.updateMember(owner.member.id, member.member.id, { ai: false, active: false })
  assert.throws(() => w.authenticate(fresh.token), code('team_unauthenticated'))
  assert.throws(() => w.post(member.member.id, channel.id, { text: 'Denied' }), code('team_forbidden'))
  const expiring = w.invite(owner.member.id, { name: 'Expired' })
  now += 86400001
  assert.throws(() => w.redeem(expiring.invitation), code('team_invitation_invalid'))
  assert.throws(() => w.authenticate(owner.token), code('team_unauthenticated'))
  const recovered = w.redeem(w.recoverOwner())
  assert.equal(recovered.member.role, 'owner')
})

test('human channels and shared AI require exact explicit review; no implicit history or personal context', async t => {
  const calls = [], core = { state: async () => ({ ...route }), chat: async input => { calls.push(input); return { text: 'Company answer' } } }
  const { workspace: w, owner, channel } = setup(t, { core, allowedRoutes: [route] })
  const other = w.createChannel(owner.member.id, { name: 'Private-to-no-one', kind: 'ai' })
  const include = w.post(owner.member.id, channel.id, { text: 'Approved team context' }).id
  w.post(owner.member.id, channel.id, { text: 'Do not automatically send this history' })
  const wrong = w.post(owner.member.id, other.id, { text: 'Other channel' }).id
  assert.equal(calls.length, 0)
  await assert.rejects(w.prepareAi(owner.member.id, channel.id, { prompt: 'Help', messageIds: [wrong] }), code('team_message_missing'))
  const review = await w.prepareAi(owner.member.id, channel.id, { prompt: 'Summarise', messageIds: [include] })
  assert.equal(calls.length, 0, 'review only reads company route metadata')
  assert.match(review.prompt, /Approved team context/)
  assert.doesNotMatch(review.prompt, /Do not automatically/)
  await assert.rejects(w.executeAi(owner.member.id, channel.id, { ...approve(review), digest: 'tampered' }), code('team_ai_approval_required'))
  assert.equal(calls.length, 0)
  await w.executeAi(owner.member.id, channel.id, approve(review))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].prompt, review.prompt)
  const ai = w.messages(owner.member.id, channel.id).at(-1)
  assert.equal(ai.kind, 'ai'); assert.equal(ai.provenance.approvedPrompt, review.prompt)
  await assert.rejects(w.executeAi(owner.member.id, channel.id, approve(review)), code('team_ai_approval_required'))
  const shared = await w.prepareAi(owner.member.id, other.id, { prompt: 'Separate shared conversation', messageIds: [] })
  await w.executeAi(owner.member.id, other.id, approve(shared))
  assert.equal(w.messages(owner.member.id, other.id).at(-1).kind, 'ai')
  const noAi = w.redeem(w.invite(owner.member.id, { name: 'Human member' }).invitation)
  await assert.rejects(w.prepareAi(noAi.member.id, channel.id, { prompt: 'No permission', messageIds: [] }), code('team_forbidden'))
})

test('AI approval expiry, route drift, allowlist and paid-attempt cap fail closed without retries', async t => {
  let now = Date.now(), revision = 1, count = 0, fail = false
  const core = { state: async () => ({ ...route, revision }), chat: async () => { count++; if (fail) throw new Error('Upstream failure'); return { text: 'Okay' } } }
  const { workspace: w, owner, channel } = setup(t, { core, now: () => now, allowedRoutes: [route], dailyAiLimit: 1 })
  const prepare = () => w.prepareAi(owner.member.id, channel.id, { prompt: 'Question', messageIds: [] })
  const expired = await prepare(); now += 120001
  await assert.rejects(w.executeAi(owner.member.id, channel.id, approve(expired)), code('team_ai_approval_required'))
  const drift = await prepare(); revision++
  await assert.rejects(w.executeAi(owner.member.id, channel.id, approve(drift)), code('team_ai_route_changed'))
  assert.equal(count, 0)
  const paid = await prepare(); fail = true
  await assert.rejects(w.executeAi(owner.member.id, channel.id, approve(paid)), /Upstream failure/)
  assert.equal(count, 1)
  const capped = await prepare()
  await assert.rejects(w.executeAi(owner.member.id, channel.id, approve(capped)), code('team_ai_daily_limit'))
  assert.equal(count, 1)
  core.state = async () => ({ ...route, provider: 'not-allowed' })
  await assert.rejects(prepare(), code('team_ai_route_denied'))
})

test('in-flight AI is serialized and membership changes prevent publishing even if permission is restored', async t => {
  let finish
  const core = { state: async () => ({ ...route }), chat: () => new Promise(resolve => { finish = resolve }) }
  const { workspace: w, owner, channel } = setup(t, { core, allowedRoutes: [route] })
  const member = w.redeem(w.invite(owner.member.id, { name: 'AI member' }).invitation).member
  w.updateMember(owner.member.id, member.id, { ai: true, active: true })
  const first = await w.prepareAi(member.id, channel.id, { prompt: 'One', messageIds: [] })
  const second = await w.prepareAi(owner.member.id, channel.id, { prompt: 'Two', messageIds: [] })
  const running = w.executeAi(member.id, channel.id, approve(first))
  await new Promise(resolve => setImmediate(resolve))
  await assert.rejects(w.executeAi(owner.member.id, channel.id, approve(second)), code('team_ai_busy'))
  w.updateMember(owner.member.id, member.id, { ai: false, active: true })
  w.updateMember(owner.member.id, member.id, { ai: true, active: true })
  finish({ text: 'Do not publish' })
  await assert.rejects(running, code('team_ai_permission_changed'))
  assert.equal(w.messages(owner.member.id, channel.id).length, 0)
})

test('history, input and AI-review bounds; SQLite messages survive process-level reopen', async t => {
  const dir = temporary(t)
  let w = new CompanyWorkspace({ dir })
  const owner = w.redeem(w.bootstrap()), channel = w.state(owner.member.id).channels[0]
  assert.throws(() => w.post(owner.member.id, channel.id, { text: 'x'.repeat(4001) }), code('invalid_team_input'))
  assert.throws(() => w.post(owner.member.id, channel.id, { text: '\u0000' }), code('invalid_team_input'))
  for (let i = 0; i < 110; i++) w.post(owner.member.id, channel.id, { text: 'தமிழ்'.repeat(650) })
  const history = w.messages(owner.member.id, channel.id)
  assert(history.length > 0 && history.length < 100)
  assert(Buffer.byteLength(JSON.stringify({ messages: history })) < 200 * 1024)
  const last = history.at(-1).id
  w.close(); w = new CompanyWorkspace({ dir })
  t.after(() => w.close())
  assert.equal(w.authenticate(owner.token).id, owner.member.id)
  assert.equal(w.messages(owner.member.id, channel.id).at(-1).id, last)
})

test('transport rejects unsafe origins, redirects, oversized/non-JSON responses, deadlines and cancellation', async t => {
  for (const value of ['http://company.test', 'https://user:pass@company.test', 'https://company.test/path', 'https://company.test/?token=x', 'file:///tmp/test']) assert.throws(() => companyOrigin(value), code('invalid_team_endpoint'))
  const peer = createServer((req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { location: '/secret' }); return res.end() }
    if (req.url === '/slow') return
    if (req.url === '/large') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ text: 'x'.repeat(270000) })) }
    res.end('<html>No JSON</html>')
  })
  const origin = await listen(peer); t.after(() => close(peer))
  await assert.rejects(teamJson(origin, 'GET', '/redirect'), code('team_remote_rejected'))
  await assert.rejects(teamJson(origin, 'GET', '/large'), code('team_response_too_large'))
  await assert.rejects(teamJson(origin, 'GET', '/text'), code('team_invalid_response'))
  await assert.rejects(teamJson(origin, 'GET', '/slow', { timeoutMs: 20 }), code('team_timeout'))
  const controller = new AbortController(); controller.abort()
  await assert.rejects(teamJson(origin, 'GET', '/slow', { signal: controller.signal }), code('cancelled'))
})

test('company HTTP never exposes personal owner/provider routes; requires membership and mutation guards', async t => {
  const { workspace: w, owner } = setup(t)
  const server = createCompanyServer(w), origin = await listen(server)
  t.after(() => close(server))
  assert.equal((await fetch(origin + '/v1/workspace')).status, 401)
  const headers = { authorization: 'Bearer ' + owner.token, 'content-type': 'application/json', 'x-aetheris-request': '1' }
  for (const path of ['/api/providers', '/api/auth', '/api/keys']) assert.equal((await fetch(origin + path, { headers })).status, 404)
  assert.equal((await fetch(origin + '/v1/workspace', { headers: { ...headers, origin: 'https://hostile.example' } })).status, 403)
  assert.equal((await fetch(origin + '/v1/channels', { method: 'POST', headers: { authorization: 'Bearer ' + owner.token } })).status, 403)
  assert.equal((await fetch(origin + '/v1/channels', { method: 'POST', headers, body: '[' })).status, 400)
  const oversized = await fetch(origin + '/v1/channels', { method: 'POST', headers, body: JSON.stringify({ name: 'x'.repeat(66000) }) })
  assert.equal(oversized.status, 413)
})

test('two independent personal Ragam installs exchange company messages and approved AI through actual company Core HTTP', async t => {
  const dirs = [temporary(t), temporary(t), temporary(t), temporary(t)], providerCalls = []
  const provider = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null
    if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: route.model }, { id: 'second-model' }] })) }
    providerCalls.push(body)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ model: body.model, choices: [{ message: { role: 'assistant', content: 'Shared provider answer' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3 } }))
  })
  const providerOrigin = await listen(provider)
  const core = new OnlineApp({ dataDir: dirs[0], localSingleUser: true, trustedOrigins: [providerOrigin], timeoutMs: 2000 })
  const coreServer = core.server(), coreOrigin = await listen(coreServer)
  const users = dirs.slice(1, 3).map(dataDir => new OnlineApp({ dataDir, localSingleUser: true }))
  const servers = users.map(app => app.server()), origins = await Promise.all(servers.map(listen))
  let company, companyServer
  t.after(async () => { await Promise.all([coreServer, provider, ...servers, ...(companyServer ? [companyServer] : [])].map(close)); core.close(); users.forEach(app => app.close()); company?.close() })
  const request = async (origin, method, path, body, token) => {
    const response = await fetch(origin + path, { method, headers: { 'x-aetheris-request': '1', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const data = await response.json(); return { status: response.status, data }
  }
  assert.equal((await request(coreOrigin, 'PUT', '/api/providers/openai', { baseUrl: providerOrigin + '/v1', apiKey: 'fixture-only-key' })).status, 200)
  assert.equal((await request(coreOrigin, 'POST', '/api/providers/openai/test', {})).status, 200)
  assert.equal((await request(coreOrigin, 'PUT', '/api/models/selection', { model: route.model })).status, 200)
  const key = core.apiKeys.issue({ accountId: core.localAccountId, scopes: ['model.read', 'chat.write'] }).secret
  const bridge = companyCoreBridge({ origin: coreOrigin, apiKey: key })
  assert.equal((await bridge.state()).model, route.model)
  company = new CompanyWorkspace({ dir: dirs[3], core: bridge, allowedRoutes: [route, { ...route, model: 'second-model' }] })
  const ownerInvite = company.bootstrap()
  companyServer = createCompanyServer(company)
  const companyPayloads = []
  companyServer.on('request', req => {
    const chunks = []; req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => companyPayloads.push(Buffer.concat(chunks).toString('utf8')))
  })
  const origin = await listen(companyServer)
  const connect = (base, invitation) => request(base, 'POST', '/api/team/connection', { origin, invitation, confirmed: true, allowHttp: true })
  assert.equal((await connect(origins[0], ownerInvite)).status, 200)
  const first = await request(origins[0], 'GET', '/api/team/workspace')
  assert.equal(first.status, 200, JSON.stringify(first.data))
  const channel = first.data.channels.find(c => c.kind === 'human')
  const invited = await request(origins[0], 'POST', '/api/team/invitations', { name: 'Second installation' })
  assert.equal((await connect(origins[1], invited.data.invitation)).status, 200)
  assert.equal((await request(origins[1], 'POST', `/api/team/channels/${channel.id}/messages`, { text: 'Hello from another Ragam installation' })).status, 200)
  const history = await request(origins[0], 'GET', `/api/team/channels/${channel.id}/messages`)
  assert.equal(history.data.messages[0].author, 'Second installation')
  assert.equal(providerCalls.length, 0, 'human messages and polling never invoke inference')
  const reviewed = await request(origins[0], 'POST', `/api/team/channels/${channel.id}/ai/review`, { prompt: 'Reply briefly.', messageIds: [] })
  assert.equal(reviewed.status, 200, JSON.stringify(reviewed.data))
  assert.equal(providerCalls.length, 0)
  const result = await request(origins[0], 'POST', `/api/team/channels/${channel.id}/ai/execute`, approve(reviewed.data))
  assert.equal(result.status, 200, JSON.stringify(result.data))
  assert.equal(providerCalls.length, 1)
  assert.equal(providerCalls[0].messages.at(-1).content, 'Reply briefly.')
  assert(!JSON.stringify(providerCalls).includes('Hello from another'))
  const secondHistory = await request(origins[1], 'GET', `/api/team/channels/${channel.id}/messages`)
  assert.equal(secondHistory.data.messages.at(-1).text, 'Shared provider answer')
  assert(!companyPayloads.join('').includes(users[0].localAccountId), 'personal account identity is not forwarded')
  assert(!companyPayloads.join('').includes(users[1].localAccountId), 'second personal account identity is not forwarded')
  const privateRoom = await request(origins[0], 'POST', '/api/team/channels', { name: 'Restricted planning', kind: 'human', visibility: 'private', memberIds: [invited.data.memberId] })
  assert.equal(privateRoom.status, 200)
  const secondState = (await request(origins[1], 'GET', '/api/team/workspace')).data
  assert(secondState.channels.some(c => c.id === privateRoom.data.id))
  // A pending personal-Core HTTP wait is released by the separate company's write.
  const live = request(origins[1], 'POST', '/api/team/sync', { cursor: secondState.syncCursor })
  await request(origins[0], 'POST', `/api/team/channels/${privateRoom.data.id}/messages`, { text: 'Private live message' })
  assert.equal((await live).data.changed, true)
  assert.deepEqual((await request(origins[0], 'GET', `/api/team/channels/${privateRoom.data.id}/members`)).data.memberIds, [invited.data.memberId])
  assert.equal((await request(origins[0], 'PATCH', `/api/team/channels/${privateRoom.data.id}/members`, { expectedRevision: 0, memberIds: [] })).status, 200)
  assert.equal((await request(origins[1], 'GET', `/api/team/channels/${privateRoom.data.id}/messages`)).status, 404)
  assert.equal((await request(origins[1], 'POST', `/api/team/channels/${privateRoom.data.id}/messages`, { text: 'Denied' })).status, 404)
  assert.equal((await request(origins[1], 'GET', `/api/team/channels/${privateRoom.data.id}/members`)).status, 403)
  assert(!(await request(origins[1], 'GET', '/api/team/workspace')).data.channels.some(c => c.id === privateRoom.data.id))
  assert.equal(providerCalls.length, 1, 'live sync and private-channel operations do not invoke AI')
  const dm = await request(origins[1], 'POST', '/api/team/direct', { memberId: first.data.me.id })
  assert.equal(dm.status, 200)
  const root = await request(origins[1], 'POST', `/api/team/channels/${dm.data.id}/messages`, { text: 'A direct root', mentionIds: [first.data.me.id] })
  await request(origins[0], 'POST', `/api/team/channels/${dm.data.id}/messages`, { text: 'A thread reply', rootId: root.data.id })
  const thread = await request(origins[1], 'POST', `/api/team/channels/${dm.data.id}/history`, { rootId: root.data.id })
  assert.equal(thread.status, 200); assert.equal(thread.data.messages.length, 2)
  const inbox = await request(origins[0], 'POST', '/api/team/search', { mentionsOnly: true })
  assert(inbox.data.messages.some(m => m.id === root.data.id))
  assert.equal((await request(origins[1], 'GET', '/api/team/admin/policy')).status, 403)
  assert.equal((await request(origins[0], 'GET', '/api/team/admin/policy')).status, 200)
  assert.equal((await request(origins[0], 'POST', '/api/team/admin/audit', {})).status, 200)
  assert.equal((await request(origins[1], 'POST', '/api/team/admin/retention/preview', { days: 90 })).status, 403)
  const textReview = await request(origins[0], 'POST', `/api/team/channels/${dm.data.id}/ai/review`, { prompt: 'Read approved text only.', rootId: root.data.id, messageIds: [], route: { provider: 'openai', model: 'second-model' }, documents: [{ name: 'reviewed.md', text: 'Explicitly approved document.' }] })
  assert.equal(textReview.status, 200, JSON.stringify(textReview.data))
  assert.equal((await request(origins[0], 'POST', `/api/team/channels/${dm.data.id}/ai/execute`, approve(textReview.data))).status, 200)
  assert.equal(providerCalls.at(-1).model, 'second-model')
  assert.match(providerCalls.at(-1).messages.at(-1).content, /Explicitly approved document/)
  assert.equal(providerCalls.length, 2, 'only the two explicitly approved AI executions invoked the provider')
  const localKey = users[0].apiKeys.issue({ accountId: users[0].localAccountId, scopes: ['universal'] }).secret
  assert.equal((await request(origins[0], 'GET', '/api/team/workspace', undefined, localKey)).status, 403)
  const connection = await request(origins[0], 'GET', '/api/team/connection')
  assert.equal('token' in connection.data, false)
  const sealed = readFileSync(join(dirs[1], 'company-connector', 'session.json'), 'utf8')
  const decrypt = users[0].companyConnector.load()
  assert(!sealed.includes(decrypt.token)); assert(!sealed.includes(ownerInvite))
  assert.equal(statSync(join(dirs[1], 'company-connector', 'session.key')).mode & 0o777, 0o600)
  assert.equal((await request(origins[0], 'DELETE', '/api/team/connection', {})).data.remoteRevocation, 'confirmed')
  assert.throws(() => company.authenticate(decrypt.token), code('team_unauthenticated'))
  assert.equal(existsSync(join(dirs[1], 'company-connector', 'session.json')), false)
})

test('company launcher creates only dedicated company storage, locks directory and recovers owner offline', async t => {
  const dir = temporary(t), logs = [], env = { RAGAM_COMPANY_DATA_DIR: dir, RAGAM_COMPANY_PORT: '0' }
  const instance = await startCompany({ env, stdout: line => logs.push(line) })
  let current = instance
  t.after(async () => current?.shutdown())
  const initial = readFileSync(join(dir, 'owner.invitation'), 'utf8').trim()
  assert.equal(statSync(join(dir, 'owner.invitation')).mode & 0o777, 0o600)
  assert(!logs.join('').includes(initial))
  const session = instance.workspace.redeem(initial)
  await assert.rejects(startCompany({ env, stdout() {} }), /locked/)
  await instance.shutdown(); current = null
  assert.equal(existsSync(join(dir, '.ragam-company.lock')), false)
  current = await startCompany({ env, recoverOwner: true, stdout() {} })
  assert.throws(() => current.workspace.authenticate(session.token), code('team_unauthenticated'))
  assert.notEqual(readFileSync(join(dir, 'owner.invitation'), 'utf8').trim(), initial)
  assert.equal(existsSync(join(dir, 'providers.json')), false)
})

test('AI review validates explicit context counts, duplicates, lengths and workspace configuration', async t => {
  const { workspace: w, owner, channel } = setup(t, { core: { state: async () => ({ ...route }) }, allowedRoutes: [route] })
  const ids = [1, 2, 3].map(() => w.post(owner.member.id, channel.id, { text: 'x'.repeat(4000) }).id)
  for (const messageIds of [[ids[0], ids[0]], Array.from({ length: 21 }, (_, i) => i + 1), [0], [-1], ['1']]) await assert.rejects(w.prepareAi(owner.member.id, channel.id, { prompt: 'Help', messageIds }), code('invalid_team_input'))
  await assert.rejects(w.prepareAi(owner.member.id, channel.id, { prompt: 'Help', messageIds: ids }), code('invalid_team_input'))
  await assert.rejects(w.prepareAi(owner.member.id, channel.id, { prompt: 'x'.repeat(4001), messageIds: [] }), code('invalid_team_input'))
  w.core = null
  await assert.rejects(w.prepareAi(owner.member.id, channel.id, { prompt: 'Help', messageIds: [] }), code('team_ai_unconfigured'))
})

test('AI cancellation before transfer or during inference does not publish or automatically retry', async t => {
  let count = 0, finish, metadata
  const core = { state: async () => ({ ...route }), chat: async () => { count++; return new Promise(resolve => { finish = resolve }) } }
  const { workspace: w, owner, channel } = setup(t, { core, allowedRoutes: [route] })
  const prepare = () => w.prepareAi(owner.member.id, channel.id, { prompt: 'Question', messageIds: [] })
  const first = await prepare(), controller = new AbortController()
  core.state = () => new Promise(resolve => { metadata = resolve })
  const pending = w.executeAi(owner.member.id, channel.id, approve(first), { signal: controller.signal })
  controller.abort(); metadata({ ...route })
  await assert.rejects(pending, code('team_cancelled'))
  assert.equal(count, 0)
  core.state = async () => ({ ...route })
  const second = await prepare(), active = new AbortController()
  const running = w.executeAi(owner.member.id, channel.id, approve(second), { signal: active.signal })
  await new Promise(resolve => setImmediate(resolve))
  active.abort(); finish({ text: 'Do not publish' })
  await assert.rejects(running, code('team_cancelled'))
  assert.equal(count, 1)
  assert.equal(w.messages(owner.member.id, channel.id).length, 0)
})


test('additive company migration preserves legacy public channels and history across restart', t => {
  const dir = temporary(t), db = new DatabaseSync(join(dir, 'company.sqlite'))
  db.exec("CREATE TABLE channels(id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL); INSERT INTO channels VALUES('legacy','Existing general','human')")
  db.close()
  let workspace = new CompanyWorkspace({ dir })
  const owner = workspace.redeem(workspace.bootstrap())
  workspace.post(owner.member.id, 'legacy', { text: 'Preserve this history' })
  assert.equal(workspace.state(owner.member.id).channels[0].visibility, 'workspace')
  workspace.close(); workspace = new CompanyWorkspace({ dir }); t.after(() => workspace.close())
  assert.equal(workspace.messages(owner.member.id, 'legacy')[0].text, 'Preserve this history')
  assert.equal(workspace.state(owner.member.id).channels[0].acl_revision, 0)
})

test('private channels hide names, messages and AI context from nonmembers at every service entry', async t => {
  let metadataCalls = 0
  const { workspace: w, owner } = setup(t, { core: { state: async () => { metadataCalls++; return { ...route } } }, allowedRoutes: [route] })
  const invited = w.redeem(w.invite(owner.member.id, { name: 'Invited' }).invitation).member
  const outsider = w.redeem(w.invite(owner.member.id, { name: 'Outsider' }).invitation).member
  w.updateMember(owner.member.id, outsider.id, { ai: true, active: true })
  const channel = w.createChannel(owner.member.id, { name: 'Restricted channel name', kind: 'ai', visibility: 'private', memberIds: [invited.id] })
  w.post(owner.member.id, channel.id, { text: 'Restricted message' })
  assert(w.state(invited.id).channels.some(c => c.id === channel.id))
  assert(!JSON.stringify(w.state(outsider.id)).includes('Restricted channel name'))
  assert.equal(w.messages(invited.id, channel.id)[0].text, 'Restricted message')
  assert.throws(() => w.messages(outsider.id, channel.id), code('team_channel_missing'))
  assert.throws(() => w.post(outsider.id, channel.id, { text: 'Guessing an ID is not permission' }), code('team_channel_missing'))
  await assert.rejects(w.prepareAi(outsider.id, channel.id, { prompt: 'Read secretly', messageIds: [] }), code('team_channel_missing'))
  assert.equal(metadataCalls, 0)
  assert.throws(() => w.channelMembers(invited.id, channel.id), code('team_forbidden'))
  assert.throws(() => w.updateChannelMembers(invited.id, channel.id, { memberIds: [outsider.id], expectedRevision: 0 }), code('team_forbidden'))
  assert.deepEqual(w.channelMembers(owner.member.id, channel.id).memberIds, [invited.id])
  assert(!('memberIds' in w.state(owner.member.id).channels.find(c => c.id === channel.id)), 'do not bulk-expand all ACL lists into bounded workspace metadata')
})

test('owner controls private membership with conflict detection, validated atomic replacement and retained history', t => {
  const { workspace: w, owner, channel: publicRoom } = setup(t)
  const one = w.redeem(w.invite(owner.member.id, { name: 'One' }).invitation).member
  const two = w.redeem(w.invite(owner.member.id, { name: 'Two' }).invitation).member
  const channel = w.createChannel(owner.member.id, { name: 'Owner only', kind: 'human', visibility: 'private' })
  w.post(owner.member.id, channel.id, { text: 'Retained history visible after explicit grant' })
  assert.throws(() => w.messages(one.id, channel.id), code('team_channel_missing'))
  w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 0, memberIds: [one.id] })
  assert.equal(w.messages(one.id, channel.id).length, 1)
  assert.throws(() => w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 0, memberIds: [two.id] }), code('team_channel_changed'))
  assert.throws(() => w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 1, memberIds: [one.id, one.id] }), code('invalid_team_input'))
  assert.throws(() => w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 1, memberIds: [two.id, 'not-a-member'] }), code('team_forbidden'))
  assert.deepEqual(w.channelMembers(owner.member.id, channel.id).memberIds, [one.id])
  w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 1, memberIds: [two.id] })
  assert.throws(() => w.messages(one.id, channel.id), code('team_channel_missing'))
  assert.equal(w.messages(two.id, channel.id).length, 1)
  assert.equal(w.messages(owner.member.id, channel.id).length, 1, 'company owner always has data-administrator access')
  w.updateMember(owner.member.id, two.id, { active: false, ai: false })
  assert.deepEqual(w.channelMembers(owner.member.id, channel.id).memberIds, [], 'revoked member records do not leave unsaveable ACL entries')
  assert.throws(() => w.updateChannelMembers(owner.member.id, publicRoom.id, { expectedRevision: 0, memberIds: [] }), code('team_channel_public'))
})

test('private ACL changes invalidate pending AI reviews and prevent in-flight publication even after regrant', async t => {
  let finish, metadata, calls = 0
  const core = { state: async () => ({ ...route }), chat: async () => { calls++; return new Promise(resolve => { finish = resolve }) } }
  const { workspace: w, owner } = setup(t, { core, allowedRoutes: [route] })
  const member = w.redeem(w.invite(owner.member.id, { name: 'AI collaborator' }).invitation).member
  w.updateMember(owner.member.id, member.id, { ai: true, active: true })
  const channel = w.createChannel(owner.member.id, { name: 'Private AI', kind: 'ai', visibility: 'private', memberIds: [member.id] })
  const prepare = () => w.prepareAi(member.id, channel.id, { prompt: 'Keep it private', messageIds: [] })
  const review = await prepare()
  w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 0, memberIds: [member.id] })
  await assert.rejects(w.executeAi(member.id, channel.id, approve(review)), code('team_ai_approval_required'))
  const beforeMetadata = await prepare()
  core.state = () => new Promise(resolve => { metadata = resolve })
  const paused = w.executeAi(member.id, channel.id, approve(beforeMetadata))
  w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 1, memberIds: [member.id] })
  metadata({ ...route })
  await assert.rejects(paused, code('team_channel_changed'))
  assert.equal(calls, 0, 'ACL change before metadata returns prevents paid transfer')
  core.state = async () => ({ ...route })
  const active = await prepare(), running = w.executeAi(member.id, channel.id, approve(active))
  await new Promise(resolve => setImmediate(resolve))
  w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 2, memberIds: [] })
  w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 3, memberIds: [member.id] })
  finish({ text: 'Do not publish this old response' })
  await assert.rejects(running, code('team_channel_changed'))
  assert.equal(calls, 1)
  assert.equal(w.messages(owner.member.id, channel.id).length, 0)
})

test('live invalidations are audience-scoped, push immediately and do not expose private channel traffic to outsiders', async t => {
  const { workspace: w, owner, channel: publicRoom } = setup(t)
  const member = w.redeem(w.invite(owner.member.id, { name: 'Private reader' }).invitation).member
  const outsider = w.redeem(w.invite(owner.member.id, { name: 'Public reader' }).invitation).member
  const before = w.cursor(outsider.id), channel = w.createChannel(owner.member.id, { name: 'Hidden', kind: 'human', visibility: 'private', memberIds: [member.id] })
  assert.equal(w.cursor(outsider.id), before, 'creation of an inaccessible channel does not signal an event to outsiders')
  const inside = w.waitForChange(member.id, w.cursor(member.id)), outside = w.waitForChange(outsider.id, before, { timeoutMs: 30 })
  w.post(owner.member.id, channel.id, { text: 'Only visible audience is notified' })
  assert.equal((await inside).changed, true)
  assert.equal((await outside).changed, false)
  const publicUpdate = w.waitForChange(outsider.id, w.cursor(outsider.id))
  w.post(owner.member.id, publicRoom.id, { text: 'Public update' })
  assert.equal((await publicUpdate).changed, true)
  const lost = w.waitForChange(member.id, w.cursor(member.id))
  w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 0, memberIds: [] })
  assert.equal((await lost).changed, true)
  assert(!w.state(member.id).channels.some(c => c.id === channel.id))
  assert.deepEqual(await w.waitForChange(outsider.id, null), { cursor: w.cursor(outsider.id), changed: true })
})

test('live waits recheck session revocation/expiry, bound concurrency and clean up on cancel/shutdown', async t => {
  let now = Date.now()
  const { workspace: w, owner } = setup(t, { now: () => now })
  const session = w.redeem(w.invite(owner.member.id, { name: 'Watching' }).invitation)
  const authenticate = () => w.authenticate(session.token)
  const revoked = w.waitForChange(session.member.id, w.cursor(session.member.id), { authenticate })
  w.logout(session.token)
  await assert.rejects(revoked, code('team_unauthenticated'))
  const controller = new AbortController()
  const cancelled = w.waitForChange(owner.member.id, w.cursor(owner.member.id), { signal: controller.signal })
  controller.abort(); await assert.rejects(cancelled, code('team_cancelled'))
  assert.equal(w.liveWaiters.size, 0)
  const expired = w.waitForChange(owner.member.id, w.cursor(owner.member.id), { authenticate: () => w.authenticate(owner.token), timeoutMs: 15 })
  now += 8 * 3600000 + 1
  await assert.rejects(expired, code('team_unauthenticated'))
  const waiting = Array.from({ length: 4 }, () => w.waitForChange(owner.member.id, w.cursor(owner.member.id)))
  assert.throws(() => w.waitForChange(owner.member.id, w.cursor(owner.member.id)), code('team_sync_limit'))
  const all = Promise.all(waiting.map(promise => assert.rejects(promise, code('team_closing'))))
  w.stopLive(); await all
  assert.equal(w.liveWaiters.size, 0)
})


test('DMs are pair-idempotent, private, immutable to channel editors and explicitly reopen retained pair history', t => {
  const { workspace: w, owner } = setup(t)
  const a = w.redeem(w.invite(owner.member.id, { name: 'Alice' }).invitation).member
  const b = w.redeem(w.invite(owner.member.id, { name: 'Bob' }).invitation).member
  const c = w.redeem(w.invite(owner.member.id, { name: 'Carol' }).invitation).member
  const outside = w.cursor(c.id), dm = w.direct(a.id, { memberId: b.id })
  assert.equal(w.direct(b.id, { memberId: a.id }).id, dm.id)
  w.post(a.id, dm.id, { text: 'Pair history' })
  assert.equal(w.messages(b.id, dm.id)[0].text, 'Pair history')
  assert.equal(w.messages(owner.member.id, dm.id).length, 1)
  assert.equal(w.cursor(c.id), outside)
  assert(!JSON.stringify(w.state(c.id)).includes(dm.id))
  assert(!JSON.stringify(w.state(a.id)).includes('dm_key'))
  assert.throws(() => w.messages(c.id, dm.id), code('team_channel_missing'))
  assert.throws(() => w.updateChannelMembers(owner.member.id, dm.id, { expectedRevision: 0, memberIds: [c.id] }), code('team_channel_public'))
  w.updateMember(owner.member.id, b.id, { active: false, ai: false })
  assert.throws(() => w.direct(a.id, { memberId: b.id }), code('team_forbidden'))
  w.updateMember(owner.member.id, b.id, { active: true, ai: false })
  assert.throws(() => w.messages(b.id, dm.id), code('team_channel_missing'))
  assert.equal(w.direct(a.id, { memberId: b.id }).id, dm.id)
  assert.equal(w.messages(b.id, dm.id).length, 1)
})

test('thread replies require an accessible root in the same conversation and are paginated independently', t => {
  const { workspace: w, owner, channel } = setup(t)
  const other = w.createChannel(owner.member.id, { name: 'Other', kind: 'human' })
  const root = w.post(owner.member.id, channel.id, { text: 'Root' }).id
  const reply = w.post(owner.member.id, channel.id, { text: 'Reply', rootId: root }).id
  w.post(owner.member.id, channel.id, { text: 'Unrelated' })
  const messages = w.queryMessages(owner.member.id, { rootId: root }, channel.id).messages
  assert.deepEqual(messages.map(row => row.id), [reply, root])
  assert.throws(() => w.post(owner.member.id, other.id, { text: 'Cross-channel reply', rootId: root }), code('team_thread_missing'))
  assert.throws(() => w.post(owner.member.id, channel.id, { text: 'Nested root unsupported', rootId: reply }), code('team_thread_missing'))
  assert.throws(() => w.queryMessages(owner.member.id, { rootId: root }), code('invalid_team_input'))
})

test('explicit mention targets must have channel access; mention inbox/search respects current ACLs', t => {
  const { workspace: w, owner } = setup(t)
  const a = w.redeem(w.invite(owner.member.id, { name: 'Mentioned' }).invitation).member
  const b = w.redeem(w.invite(owner.member.id, { name: 'Outsider' }).invitation).member
  const channel = w.createChannel(owner.member.id, { name: 'Restricted mention', kind: 'human', visibility: 'private', memberIds: [a.id] })
  assert.throws(() => w.post(owner.member.id, channel.id, { text: 'Cannot reveal channel', mentionIds: [b.id] }), code('team_channel_missing'))
  const sent = w.post(owner.member.id, channel.id, { text: 'Please review', mentionIds: [a.id] })
  assert.deepEqual(w.queryMessages(a.id, { mentionsOnly: true }).messages.map(row => row.id), [sent.id])
  assert.equal(w.queryMessages(b.id, { mentionsOnly: true }).messages.length, 0)
  w.updateChannelMembers(owner.member.id, channel.id, { expectedRevision: 0, memberIds: [] })
  assert.equal(w.queryMessages(a.id, { mentionsOnly: true }).messages.length, 0)
  assert.throws(() => w.post(owner.member.id, channel.id, { text: 'Duplicate', mentionIds: [owner.member.id, owner.member.id] }), code('invalid_team_input'))
})

test('search authorization happens before pagination; wildcard text is literal and result bounds hold', t => {
  const { workspace: w, owner, channel } = setup(t)
  const member = w.redeem(w.invite(owner.member.id, { name: 'Searcher' }).invitation).member
  for (let i = 0; i < 55; i++) w.post(owner.member.id, channel.id, { text: `Visible plan ${i}` })
  const hidden = w.createChannel(owner.member.id, { name: 'Secret plan title', kind: 'human', visibility: 'private' })
  for (let i = 0; i < 60; i++) w.post(owner.member.id, hidden.id, { text: `Hidden plan ${i}` })
  const first = w.queryMessages(member.id, { query: 'plan' })
  assert.equal(first.messages.length, 50); assert.equal(first.hasMore, true)
  assert(!JSON.stringify(first).includes('Secret'))
  const second = w.queryMessages(member.id, { query: 'plan', before: first.nextBefore })
  assert.equal(second.messages.length, 5)
  assert(!second.messages.some(row => first.messages.some(previous => row.id === previous.id)))
  w.post(owner.member.id, channel.id, { text: 'Literal 100%_ தமிழ்' })
  assert.equal(w.queryMessages(member.id, { query: '%_' }).messages.length, 1)
  assert.equal(w.queryMessages(member.id, { query: "' OR 1=1 --" }).messages.length, 0)
  assert.throws(() => w.queryMessages(member.id, { before: -1 }), code('invalid_team_input'))
})

test('delegated channel admins cannot bypass private ACLs or owner governance; viewers cannot write or invoke AI', async t => {
  const { workspace: w, owner, channel } = setup(t, { core: { state: async () => route }, allowedRoutes: [route] })
  const a = w.redeem(w.invite(owner.member.id, { name: 'Admin' }).invitation).member
  w.updateMember(owner.member.id, a.id, { role: 'admin', ai: true, active: true })
  const own = w.createChannel(a.id, { name: 'Admin channel', kind: 'human', visibility: 'private', memberIds: [a.id] })
  assert.equal(w.channelMembers(a.id, own.id).memberIds[0], a.id)
  const secret = w.createChannel(owner.member.id, { name: 'Owner secret', kind: 'human', visibility: 'private' })
  assert.throws(() => w.channelMembers(a.id, secret.id), code('team_channel_missing'))
  assert.throws(() => w.savePolicy(a.id, {}), code('team_forbidden'))
  assert.throws(() => w.auditPage(a.id), code('team_forbidden'))
  assert.throws(() => w.updateMember(a.id, a.id, { role: 'owner', ai: true, active: true }), code('team_forbidden'))
  w.updateMember(owner.member.id, a.id, { role: 'viewer', ai: false, active: true })
  assert.equal(w.messages(a.id, channel.id).length, 0)
  assert.throws(() => w.post(a.id, channel.id, { text: 'Forbidden' }), code('team_forbidden'))
  assert.throws(() => w.direct(a.id, { memberId: owner.member.id }), code('team_forbidden'))
  await assert.rejects(w.prepareAi(a.id, channel.id, { prompt: 'No', messageIds: [] }), code('team_forbidden'))
})

test('reactivating a member preserves identity without silently restoring private channel access', t => {
  const { workspace: w, owner } = setup(t)
  const original = w.redeem(w.invite(owner.member.id, { name: 'Former colleague' }).invitation)
  const room = w.createChannel(owner.member.id, { name: 'Private', kind: 'human', visibility: 'private', memberIds: [original.member.id] })
  w.updateMember(owner.member.id, original.member.id, { ai: false, active: false })
  assert(w.state(owner.member.id).members.some(m => m.id === original.member.id && !m.active))
  w.updateMember(owner.member.id, original.member.id, { ai: false, active: true })
  const fresh = w.redeem(w.invite(owner.member.id, { memberId: original.member.id }).invitation)
  assert.equal(fresh.member.id, original.member.id)
  assert.throws(() => w.authenticate(original.token), code('team_unauthenticated'))
  assert.throws(() => w.messages(fresh.member.id, room.id), code('team_channel_missing'))
})

test('reviewed document/model/thread AI sends only the exact approved context with no model fallback', async t => {
  const calls = [], second = { ...route, model: 'second-model' }
  const core = { state: async ({ model } = {}) => ({ ...route, model: model ?? route.model }), chat: async body => { calls.push(body); return { text: 'Reviewed answer' } } }
  const { workspace: w, owner, channel } = setup(t, { core, allowedRoutes: [route, second] })
  const root = w.post(owner.member.id, channel.id, { text: 'Not automatically in context' }).id
  const review = await w.prepareAi(owner.member.id, channel.id, { prompt: 'Read this', rootId: root, messageIds: [], route: second, documents: [{ name: 'brief.md', text: 'Explicit document context' }] })
  assert.match(review.prompt, /Explicit document context/)
  assert.doesNotMatch(review.prompt, /Not automatically/)
  assert.equal(calls.length, 0)
  await w.executeAi(owner.member.id, channel.id, { ...approve(review), model: 'tampered-model' })
  assert.equal(calls[0].route.model, 'second-model'); assert.equal(calls[0].prompt, review.prompt)
  assert.equal(w.messages(owner.member.id, channel.id).at(-1).root_id, root)
  await assert.rejects(w.prepareAi(owner.member.id, channel.id, { prompt: 'No', messageIds: [], documents: [{ name: 'too-long', text: 'x'.repeat(6001) }] }), code('invalid_team_input'))
  await assert.rejects(w.prepareAi(owner.member.id, channel.id, { prompt: 'No', messageIds: [], route: { provider: 'not-allowed', model: 'bad' } }), code('team_ai_route_denied'))
})

test('company-wide attempt caps are transactional, policy changes invalidate reviews and failed calls are not retried', async t => {
  let attempts = 0
  const { workspace: w, owner, channel } = setup(t, { core: { state: async () => ({ ...route }), chat: async () => { attempts++; throw Error('Paid fixture failure') } }, allowedRoutes: [route] })
  const second = w.redeem(w.invite(owner.member.id, { name: 'Second AI user' }).invitation).member
  w.updateMember(owner.member.id, second.id, { ai: true, active: true })
  const old = await w.prepareAi(owner.member.id, channel.id, { prompt: 'Old review', messageIds: [] })
  w.savePolicy(owner.member.id, { expectedRevision: 0, enabled: true, dailyAiLimit: 10, workspaceDailyLimit: 1 })
  await assert.rejects(w.executeAi(owner.member.id, channel.id, approve(old)), code('team_ai_approval_required'))
  const first = await w.prepareAi(owner.member.id, channel.id, { prompt: 'Attempt one', messageIds: [] })
  await assert.rejects(w.executeAi(owner.member.id, channel.id, approve(first)), /Paid fixture failure/)
  const next = await w.prepareAi(second.id, channel.id, { prompt: 'Attempt two', messageIds: [] })
  await assert.rejects(w.executeAi(second.id, channel.id, approve(next)), code('team_ai_workspace_limit'))
  assert.equal(attempts, 1)
  assert.equal(w.readPolicy(owner.member.id).monetaryBudgetEnforced, false)
  assert.throws(() => w.savePolicy(owner.member.id, { expectedRevision: 0 }), code('team_policy_changed'))
})

test('AI policy persists across restart and disabling during inference blocks publishing', async t => {
  const dir = temporary(t)
  let finish, w = new CompanyWorkspace({ dir, core: { state: async () => ({ ...route }), chat: () => new Promise(resolve => { finish = resolve }) }, allowedRoutes: [route] })
  const owner = w.redeem(w.bootstrap()), channel = w.state(owner.member.id).channels[0]
  const review = await w.prepareAi(owner.member.id, channel.id, { prompt: 'Pending', messageIds: [] })
  const running = w.executeAi(owner.member.id, channel.id, approve(review))
  await new Promise(resolve => setImmediate(resolve))
  w.savePolicy(owner.member.id, { expectedRevision: 0, enabled: false, dailyAiLimit: 3, workspaceDailyLimit: 9 })
  finish({ text: 'Do not publish' }); await assert.rejects(running, code('team_forbidden'))
  w.close(); w = new CompanyWorkspace({ dir, dailyAiLimit: 99 }); t.after(() => w.close())
  assert.equal(w.policy().enabled, false); assert.equal(w.policy().dailyAiLimit, 3)
})

test('retention is reviewed, single-use, mutation-bound, and retains complete threads with newer replies', t => {
  let now = Date.now() - 10 * 86400000
  const { workspace: w, owner, channel } = setup(t, { now: () => now })
  assert(w.db.prepare('PRAGMA index_list(messages)').all().some(index => index.name === 'thread_roots'), 'retention foreign-key checks must have a root index')
  const root = w.post(owner.member.id, channel.id, { text: 'Old root' }).id
  w.post(owner.member.id, channel.id, { text: 'Old standalone' })
  now += 10 * 86400000
  w.post(owner.member.id, channel.id, { text: 'New reply keeps old root', rootId: root })
  const old = w.retentionPreview(owner.member.id, { days: 5 })
  assert.equal(old.count, 1); assert.equal(w.messages(owner.member.id, channel.id).length, 3)
  w.post(owner.member.id, channel.id, { text: 'A new post requires a fresh preview' })
  assert.throws(() => w.retentionExecute(owner.member.id, { approvalId: old.id, digest: old.digest, approved: true }), code('team_retention_approval'))
  const fresh = w.retentionPreview(owner.member.id, { days: 5 }), approved = { approvalId: fresh.id, digest: fresh.digest, approved: true }
  assert.equal(w.retentionExecute(owner.member.id, approved).deleted, 1)
  assert(w.messages(owner.member.id, channel.id).some(m => m.id === root))
  assert.throws(() => w.retentionExecute(owner.member.id, approved), code('team_retention_approval'))
  assert(w.auditPage(owner.member.id).events.some(e => e.action === 'retention_delete'))
})

test('retention invalidates AI context even while review metadata is in flight', async t => {
  let metadata, now = Date.now() - 10 * 86400000
  const { workspace: w, owner, channel } = setup(t, { now: () => now, core: { state: () => new Promise(resolve => { metadata = resolve }) }, allowedRoutes: [route] })
  const id = w.post(owner.member.id, channel.id, { text: 'Old context' }).id
  now += 10 * 86400000
  const pending = w.prepareAi(owner.member.id, channel.id, { prompt: 'Read', messageIds: [id] })
  const review = w.retentionPreview(owner.member.id, { days: 5 })
  w.retentionExecute(owner.member.id, { approvalId: review.id, digest: review.digest, approved: true })
  metadata({ ...route }); await assert.rejects(pending, code('team_context_changed'))
  assert.equal(w.messages(owner.member.id, channel.id).length, 0)
})

test('Linux deployment bundle rejects configuration injection and never publishes or overwrites', t => {
  const dir = temporary(t), out = join(dir, 'bundle')
  const result = generateCompanyDeployment({ domain: 'chat.example.com', out })
  assert.equal(result.deployed, false)
  const service = readFileSync(join(out, 'ragam-company.service'), 'utf8'), proxy = readFileSync(join(out, 'Caddyfile'), 'utf8')
  assert.match(service, /User=ragam-team/); assert.match(service, /ProtectSystem=strict/)
  assert.match(proxy, /reverse_proxy 127.0.0.1:8795/); assert.match(proxy, /response_header_timeout 90s/)
  assert.equal(statSync(join(out, 'company.env.example')).mode & 0o777, 0o600)
  assert.throws(() => generateCompanyDeployment({ domain: 'chat.example.com', out }), /already exists/)
  for (const domain of ['https://chat.example.com', 'chat.example.com\nimport bad', '*.example.com', 'localhost', 'example.com:80']) assert.throws(() => generateCompanyDeployment({ domain, out: join(dir, 'unsafe') }))
})

test('offline backup/restore preserves messages, verifies integrity, revokes old credentials and refuses live locks/overwrites', t => {
  const dir = temporary(t), restoredDir = temporary(t), backup = join(temporary(t), 'snapshot.sqlite')
  const w = new CompanyWorkspace({ dir }), owner = w.redeem(w.bootstrap()), channel = w.state(owner.member.id).channels[0]
  w.post(owner.member.id, channel.id, { text: 'Restore this message' }); w.close()
  backupCompany({ dir, output: backup })
  assert.equal(statSync(backup).mode & 0o777, 0o600)
  assert.throws(() => backupCompany({ dir, output: backup }), /already exists/)
  assert.equal(restoreCompany({ dir: restoredDir, input: backup }).ownerRecoveryRequired, true)
  const restored = new CompanyWorkspace({ dir: restoredDir }); t.after(() => restored.close())
  assert.throws(() => restored.authenticate(owner.token), code('team_unauthenticated'))
  const fresh = restored.redeem(restored.recoverOwner())
  assert.equal(restored.messages(fresh.member.id, channel.id)[0].text, 'Restore this message')
  assert.throws(() => restoreCompany({ dir: restoredDir, input: backup }), /fresh target/)
  writeFileSync(join(dir, '.ragam-company.lock'), String(process.pid))
  assert.throws(() => backupCompany({ dir, output: backup + '.other' }), /Stop the company/)
  const manifest = JSON.parse(readFileSync(backup + '.json')); manifest.sha256 = 'bad'; writeFileSync(backup + '.json', JSON.stringify(manifest))
  assert.throws(() => restoreCompany({ dir: temporary(t), input: backup }), /verification failed/)
})

test('company launcher accepts private secret files, rejects ambiguous/world-readable sources, and recovers only dead-PID locks', async t => {
  const dir = temporary(t), key = join(temporary(t), 'scoped.key')
  writeFileSync(key, 'ragam_' + '0'.repeat(48), { mode: 0o600 })
  const env = { RAGAM_COMPANY_DATA_DIR: dir, RAGAM_COMPANY_PORT: '0', RAGAM_COMPANY_AI_CORE: 'http://127.0.0.1:8790', RAGAM_COMPANY_AI_ALLOW_HTTP: 'true', RAGAM_COMPANY_AI_KEY_FILE: key, RAGAM_COMPANY_AI_ROUTES: JSON.stringify([route]), RAGAM_COMPANY_RECOVER_STALE_LOCK: 'true' }
  writeFileSync(join(dir, '.ragam-company.lock'), '999999999')
  const instance = await startCompany({ env, stdout() {} }); t.after(() => instance.shutdown())
  await assert.rejects(startCompany({ env, stdout() {} }), /locked/)
  await instance.shutdown()
  chmodSync(key, 0o644); await assert.rejects(startCompany({ env, stdout() {} }), /world permissions/)
  chmodSync(key, 0o600); await assert.rejects(startCompany({ env: { ...env, RAGAM_COMPANY_AI_KEY: 'also-set' }, stdout() {} }), /one AI key source/)
})


test('Windows company bundle is offline, binds only the private host and isolates peer routes', t => {
  const out = join(temporary(t), 'windows'), peers = ['10.77.0.2', '10.77.0.3']
  const result = generateWindowsCompany({ out, peers, repoPath: "C:\\Company's Ragam" })
  assert.equal(result.deployed, false); assert.equal(result.keysGenerated, false)
  assert.equal(result.origin, 'http://10.77.0.1:8795')
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'settings.json'), 'utf8')).PeerAddresses, peers)
  assert.equal(JSON.parse(readFileSync(join(out, 'settings.json'), 'utf8')).RepoPath, "C:\\Company's Ragam")
  const host = readFileSync(join(out, 'RagamCompany.conf.example'), 'utf8')
  assert.match(host, /ListenPort = 51820/)
  assert.match(host, /AllowedIPs = 10\.77\.0\.2\/32/)
  assert.match(host, /AllowedIPs = 10\.77\.0\.3\/32/)
  for (const name of ['employee-1.conf.example', 'employee-2.conf.example']) {
    const client = readFileSync(join(out, name), 'utf8')
    assert.match(client, /AllowedIPs = 10\.77\.0\.1\/32/)
    assert.doesNotMatch(client, /0\.0\.0\.0\/0|DNS =|PostUp|PresharedKey/)
    assert.match(client, /PrivateKey = REPLACE_WITH/)
  }
  assert.throws(() => generateWindowsCompany({ out, peers }), /never overwritten/)
})

test('Windows company generator rejects public hosts, wildcard peers and path/configuration injection', t => {
  const out = join(temporary(t), 'rejected'), valid = { out, peers: ['10.77.0.2'] }
  for (const vpnHost of ['0.0.0.0', '8.8.8.1', '127.0.0.1', '10.77.0.256', '10.077.0.1', '10.77.0.1\nPostUp=bad', '192.168.256.1']) assert.throws(() => generateWindowsCompany({ ...valid, vpnHost }))
  for (const peers of [[], ['10.77.0.1'], ['10.77.0.0'], ['10.77.0.255'], ['10.77.1.2'], ['10.77.0.02'], ['10.77.0.2/32'], ['10.77.0.2', '10.77.0.2'], ['0.0.0.0/0'], ['10.77.0.2\nPostUp=bad']]) assert.throws(() => generateWindowsCompany({ ...valid, peers }))
  for (const repoPath of ['relative', 'C:\\Ragam\\..\\Personal', 'C:\\Ragam\nstart bad', 'C:\\Ragam";bad', 'C:\\Ragam:stream']) assert.throws(() => generateWindowsCompany({ ...valid, repoPath }))
  assert(!existsSync(out), 'invalid input must not create a partial bundle')
  const custom = generateWindowsCompany({ ...valid, vpnHost: '172.20.5.1', peers: ['172.20.5.254'] })
  assert.equal(custom.origin, 'http://172.20.5.1:8795')
})

test('Windows launcher and firewall templates fail closed and do not inherit personal AI settings', t => {
  const out = join(temporary(t), 'windows'); generateWindowsCompany({ out, peers: ['10.77.0.2'] })
  const read = name => readFileSync(join(out, name), 'utf8')
  const common = read('Common.ps1'), start = read('Start-Company.ps1'), firewall = read('Enable-Firewall.ps1')
  assert.equal(start.charCodeAt(0), 0xfeff, 'PowerShell 5.1 needs UTF-8 BOM')
  assert.match(common, /-Encoding UTF8/)
  assert.match(common, /AddressState -eq 'Preferred'/)
  assert.match(common, /Forwarding -ne 'Disabled'/)
  assert.match(common, /ReparsePoint/)
  assert.match(common, /SetAccessRuleProtection\(\$true, \$false\)/)
  assert.match(start, /Get-ChildItem Env:RAGAM_COMPANY_\* \| Remove-Item/)
  assert.match(start, /RAGAM_COMPANY_HOST = \$Settings.VpnHost/)
  assert.doesNotMatch(start, /0\.0\.0\.0|AI_KEY|AI_CORE/)
  assert.match(firewall, /-LocalAddress \$Settings.VpnHost -RemoteAddress \$Peers -InterfaceAlias \$Settings.InterfaceAlias -Program \$Node/)
  assert.match(firewall, /-PolicyStore ActiveStore/)
  assert.match(firewall, /EdgeTraversalPolicy Block/)
  assert.doesNotMatch(firewall, /Remove-NetFirewallRule|Set-NetFirewallProfile|Protocol UDP/)
})

test('Windows optional logon task is non-admin, passwordless and explicitly not a boot service', t => {
  const out = join(temporary(t), 'windows'); generateWindowsCompany({ out, peers: ['10.77.0.2'] })
  const task = readFileSync(join(out, 'Register-AtLogon.ps1'), 'utf8')
  assert.match(task, /-AtLogOn -User \$User/)
  assert.match(task, /-LogonType Interactive -RunLevel Limited/)
  assert.match(task, /-MultipleInstances IgnoreNew/)
  assert.match(task, /-ExecutionTimeLimit \(/)
  assert.doesNotMatch(task, /ExecutionPolicy Bypass|-Password|-AtStartup|-Force/)
  const guide = readFileSync(new URL('../../../docs/company-windows-deployment.md', import.meta.url), 'utf8')
  for (const boundary of ['CGNAT', '51820', '8795', 'private key', 'not deployed', 'Windows PowerShell 5.1', 'WireGuard']) assert(guide.includes(boundary), boundary)
})


test('disconnect invalidates an in-flight join and revokes a late remote credential without saving it', async t => {
  let release, arrived
  const accepted = new Promise(resolve => { arrived = resolve }), calls = []
  const server = createServer(async (req, res) => {
    for await (const chunk of req) {} // Complete body before pausing the response.
    calls.push(req.url)
    if (req.url === '/v1/join') { arrived(); await new Promise(resolve => { release = resolve }) }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(req.url === '/v1/join' ? { token: 'a'.repeat(43), expiresAt: Date.now() + 60000 } : { disconnected: true }))
  })
  const origin = await listen(server); t.after(() => close(server))
  const connector = new CompanyConnector(temporary(t))
  const pending = connector.connect({ origin, confirmed: true, allowHttp: true, invitation: 'b'.repeat(43) })
  const rejected = assert.rejects(pending, code('team_connection_cancelled'))
  await accepted
  await connector.disconnect()
  assert.equal(connector.state().connected, false)
  release(); await rejected
  assert.equal(connector.state().connected, false)
  assert(!existsSync(connector.path)); assert(calls.includes('/v1/logout'))
})

test('connector serializes concurrent joins and clears local credentials before a delayed logout', async t => {
  let releaseJoin, arrivedJoin, releaseLogout, arrivedLogout
  const joined = new Promise(resolve => { arrivedJoin = resolve }), loggingOut = new Promise(resolve => { arrivedLogout = resolve })
  let joins = 0
  const server = createServer(async (req, res) => {
    for await (const chunk of req) {}
    if (req.url === '/v1/join') { joins++; arrivedJoin(); await new Promise(resolve => { releaseJoin = resolve }) }
    else { arrivedLogout(); await new Promise(resolve => { releaseLogout = resolve }) }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(req.url === '/v1/join' ? { token: 'a'.repeat(43), expiresAt: Date.now() + 60000 } : { disconnected: true }))
  })
  const origin = await listen(server); t.after(() => close(server))
  const connector = new CompanyConnector(temporary(t)), input = { origin, confirmed: true, allowHttp: true, invitation: 'b'.repeat(43) }
  const first = connector.connect(input); await joined
  await assert.rejects(connector.connect(input), code('team_connection_busy'))
  assert.equal(joins, 1); releaseJoin(); await first
  const leaving = connector.disconnect(); await loggingOut
  assert.equal(connector.state().connected, false, 'logout network delay must not retain local credentials')
  await assert.rejects(connector.connect(input), code('team_connection_busy'))
  releaseLogout(); assert.equal((await leaving).remoteRevocation, 'confirmed')
  assert.equal(connector.state().connected, false)
})
