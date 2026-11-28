import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OnlineApp } from '../src/online/app.mjs'
import { OnlineStore, migrateState, STORE_SCHEMA } from '../src/online/store.mjs'
import { gatewayUrl, privateAddress, OnlineGateway } from '../src/online/gateway.mjs'
const listen = (s) => new Promise((done) => s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${s.address().port}`)))
const close = (s) => new Promise((done) => { s.closeAllConnections(); s.close(done) })
async function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-online-test-'))
  const f = { calls: [], mode: 'normal' }
  const gateway = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null
    f.calls.push({ path: req.url, body, authorization: req.headers.authorization })
    if (f.mode === 'redirect') { res.writeHead(302, { location: '/stolen' }); return res.end() }
    if (f.mode === 'auth') { res.writeHead(401); return res.end('NEVER SHOW synthetic-gateway-secret') }
    if (req.url === '/system_stats') return res.end(JSON.stringify({ system: { os: 'Windows', argv: ['private'], ram_total: 999 }, devices: [{ name: 'fixture GPU', type: 'cuda', vram_total: 8, vram_free: 4 }] }))
    if (req.url.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'model-a' }, { id: 'model-b' }] }))
    if (f.mode === 'body-stall') { res.writeHead(200, { 'content-type': 'application/json' }); res.flushHeaders(); return setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: 'late' } }] })), 250) }
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: '+JSON.stringify({ model: body.model, choices: [{ delta: { content: 'Synthetic fixture only.' } }] })+'\r\n\r\n')
      return res.end(f.mode === 'truncated' ? '' : 'data: [DONE]\n\n')
    }
    return res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: `Synthetic fixture ${body.model}` } }] }))
  })
  f.gatewayUrl = await listen(gateway)
  const create = () => new OnlineApp({ dataDir: dir, trustedOrigins: options.trustedOrigins ?? [f.gatewayUrl], timeoutMs: options.timeoutMs ?? 2000, ...(options.providerAuthFetch ? { providerAuthFetch: options.providerAuthFetch } : {}), ...(options.providerAuthResolveHost ? { providerAuthResolveHost: options.providerAuthResolveHost } : {}), ...(options.providerAuthRunCommand ? { providerAuthRunCommand: options.providerAuthRunCommand } : {}) })
  f.app = create(); const server = f.app.server(); f.url = await listen(server)
  f.request = async (method, path, body, opts = {}) => {
    const response = await fetch(f.url + path, { method, redirect: opts.redirect ?? 'follow', headers: { cookie: opts.cookie ?? f.cookie ?? '', ...(body ? { 'content-type': 'application/json', 'x-aetheris-request': '1' } : {}), ...opts.headers }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const text = await response.text(); let data; try { data = JSON.parse(text) } catch { data = text }
    return { status: response.status, data, headers: response.headers }
  }
  // Sign-in is an account: an email address and a password. The first account created on
  // an installation is its owner, which is the one allowed to change the gateway.
  f.account = { email: 'owner@example.test', password: 'a-long-owner-password' }
  f.login = async () => {
    let r = await f.request('POST','/api/auth/register',f.account)
    if (r.status !== 201) r = await f.request('POST','/api/auth/login',f.account)
    f.cookie = r.headers.get('set-cookie').split(';')[0]; f.accountId = r.data.account.id; return r
  }
  f.configure = async () => { await f.login(); const r = await f.request('PUT','/api/providers/openai',{ baseUrl: f.gatewayUrl+'/v1', apiKey: 'synthetic-gateway-secret' }); assert.equal(r.status,200); const checked = await f.request('POST','/api/models/probe',{}); assert.equal(checked.status,200); return checked.data }
  f.chat = (extra = {}) => ({ prompt: 'ordinary question', model: 'model-a', localOnly: false, authorization: { confirmed: true, providerRevision: f.app.store.state.revision }, ...extra })
  // Calling the app in process, rather than over HTTP, still has to say who is asking:
  // history, memory and knowledge are resolved from the session's account.
  f.session = () => f.app.sessionFor({ headers: { cookie: f.cookie } })
  f.restart = () => { f.app.close(); f.app = create() }
  f.dir = dir
  t.after(async () => { await close(server); await close(gateway); f.app.close(); rmSync(dir,{ recursive:true, force:true }) })
  return f
}

test('online entry has no local startup requirements and defaults to setup required', async (t) => {
 const f = await fixture(t); assert.equal(f.app.readiness().policy,'online_only'); assert.equal(f.app.readiness().status,'setup_required'); assert.equal('localExecution' in f.app,false); assert.equal('hardware' in f.app,false)
})
test('Klyvaron starts without loading model files and retires artifact, qualification, and worker APIs', async (t) => {
 const f = await fixture(t)
 assert.equal(f.app.nativeKlyvaron.enableLegacyArtifacts, false)
 assert.equal(f.app.nativeKlyvaron.providers.size, 0)
 assert.ok([...f.app.nativeKlyvaron.records.values()].every((record) => record.status === 'legacy_artifacts_disabled'))
 await f.login()
 const product = await f.request('GET', '/api/klyvaron')
 assert.equal(product.status, 200)
 assert.equal(product.data.modelIndependentProcessor.modelRequired, false)
 assert.equal(product.data.modelIndependentProcessor.weightsRequired, false)
 assert.deepEqual(product.data.tiers.map((tier) => tier.id), ['lite', 'pro', 'max'])
 for (const path of [
   '/api/klyvaron/manifests', '/api/klyvaron/qualification', '/api/klyvaron/qualification/run',
   '/api/klyvaron/models', '/api/klyvaron/models/verify', '/api/klyvaron/worker',
   '/api/klyvaron/worker/execute',
 ]) {
   const method = path.endsWith('/manifests') || path.endsWith('/qualification') || path.endsWith('/models') || path.endsWith('/worker') ? 'GET' : 'POST'
   const response = await f.request(method, path, method === 'GET' ? undefined : {})
   assert.equal(response.status, 410, `${path}: ${JSON.stringify(response.data)}`)
   assert.equal(response.data.error, 'model_independent_architecture')
 }
})
test('provider, context, model and tool routes require owner authentication', async (t) => {
 const f = await fixture(t)
 for (const path of ['/api/providers','/api/models','/api/sessions','/api/memory','/api/knowledge/documents','/api/plugins','/api/mcp/tools']) assert.equal((await f.request('GET',path)).status,401,path)
})
test('the provider catalogue is authenticated, read-only and carries no secrets', async (t) => {
  const f = await fixture(t)
  assert.equal((await f.request('GET', '/api/providers/catalog')).status, 401)
  await f.login()
  const r = await f.request('GET', '/api/providers/catalog')
  assert.equal(r.status, 200)
  assert.equal(r.data.valid, true)
  assert.equal(r.data.counts.ready, 23, 'two local runtimes, six native chat wires, nine cloud image wires, one local image wire and five video wires have a tested path')
  assert.ok(r.data.counts.pending > 0, 'the unimplemented adapters must be stated, not hidden')
  assert.match(r.data.summary, /^23 ready/)
  for (const provider of r.data.providers) {
    assert.ok(provider.docsUrl.startsWith('https://'), `${provider.id} must cite documentation`)
    // A descriptor has no credential field, so there is nothing to redact — but assert it anyway,
    // because "there is nothing to redact" is exactly the property that silently regresses.
    for (const field of ['apiKey', 'key', 'token', 'secret']) assert.equal(field in provider, false)
    // A kind is not a secret, and it must be one the form understands.
    assert.ok(provider.credential === null || ['none', 'api_key', 'service_account', 'aws_credentials', 'client_credentials'].includes(provider.credential))
  }
  const text = JSON.stringify(r.data)
  assert.ok(!/sk-[A-Za-z0-9]|bearer\s+[a-z0-9]/i.test(text), 'the catalogue leaked a credential shape')
})

test('readiness exposes a contract-tested provider fabric without secrets or a live call', async (t) => {
  const f = await fixture(t)
  await f.configure()
  const callsBefore = f.calls.length
  const r = await f.request('GET', '/api/ready')
  assert.equal(r.status, 200)
  assert.equal(f.calls.length, callsBefore, 'readiness must not probe a provider')
  const fabric = r.data.providerFabric
  assert.equal(fabric.schemaVersion, 1)
  assert.equal(fabric.catalogueValid, true)
  assert.equal(fabric.evidenceState, 'contract-tested')
  assert.equal(fabric.liveCallPerformed, false)
  assert.equal(fabric.activeProviderId, 'openai')
  assert.equal(fabric.counts.liveVerified, 0)
  assert.equal(fabric.liveQualification.state, 'not_requested')
  assert.equal(fabric.liveQualification.liveVerified, false)
  assert.equal(fabric.measurements.state, 'not_measured')
  assert.equal(fabric.routing.state, 'not_requested')
  const text = JSON.stringify(fabric)
  assert.ok(!text.includes(f.gatewayUrl), 'provider fabric must not expose the raw endpoint')
  assert.doesNotMatch(text, /synthetic-gateway-secret|"apiKey"|"token"|"secret"|Authorization:/i)
})

test('Phase 3–9 orchestration routes are authenticated, local-only and leak no secrets', async (t) => {
  const f = await fixture(t)
  const envelope = {
    schemaVersion: 1,
    taskId: 'task-1',
    traceId: 'trace-1',
    kind: 'document',
    assets: [],
    requiredCapabilities: ['document.parse'],
    profile: 'lite',
    privacyMode: 'local-only',
    remoteExecutionConsent: false,
    allowedProviders: [],
    costCeiling: null,
    latencyTargetMs: null,
    resourceBudget: { maxSteps: 2, maxChars: 16000, maxAssets: 0 },
    steps: [{ id: 'parse', capability: 'document.parse', dependsOn: [], inputRefs: [] }],
    outputPolicy: { format: 'json', maxBytes: 262144, classification: 'internal', provenance: true },
    retentionPolicy: { mode: 'session-only', ttlSeconds: 0 },
  }
  for (const path of ['/api/orchestration/plan', '/api/orchestration/execute']) {
    assert.equal((await f.request('POST', path, { envelope, context: { text: '# Local heading' } })).status, 401, path)
  }
  await f.login()
  const callsBefore = f.calls.length
  const plan = await f.request('POST', '/api/orchestration/plan', { envelope })
  assert.equal(plan.status, 200)
  assert.equal(plan.data.evidenceState, 'contract-tested')
  assert.equal(plan.data.liveCallPerformed, false)
  assert.equal(plan.data.providerCalls, 0)
  const run = await f.request('POST', '/api/orchestration/execute', { envelope, context: { text: '# Local heading' } })
  assert.equal(run.status, 200)
  assert.equal(run.data.status, 'PASS')
  assert.equal(run.data.liveCallPerformed, false)
  assert.equal(run.data.modelWeightsUsed, false)
  assert.equal(run.data.providerCalls, 0)
  assert.equal(f.calls.length, callsBefore, 'orchestration must not call the provider gateway')
  const text = JSON.stringify({ plan: plan.data, run: run.data })
  assert.doesNotMatch(text, /synthetic-gateway-secret|"apiKey"|"token"|"secret"|Authorization:/i)
})

test('owner login uses an HttpOnly secure cookie; wrong passwords and cross-origin mutations fail', async (t) => {
 const f = await fixture(t); assert.equal((await f.request('POST','/api/auth/login',{email:f.account.email,password:'a-long-wrong-password'})).status,401)
 const r = await f.login(); assert.match(r.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/); assert.match(r.headers.get('set-cookie'),/Secure/)
 assert.equal((await f.request('POST','/api/auth/logout',{}, {headers:{origin:'https://attacker.example'}})).status,403)
 assert.equal((await f.request('POST','/api/auth/logout',{}, {headers:{'x-aetheris-request':''}})).status,403)
 assert.equal((await f.request('POST','/api/auth/logout',{})).status,200); assert.equal((await f.request('GET','/api/providers')).status,401)
})
test('a private gateway needs an exactly matching trusted origin, and nothing is stored without one', async (t) => {
 // "Bring your own gateway" includes a gateway on your own machine fronting a local
 // runtime, and this refusal is what keeps that from meaning "anybody who can reach the
 // API can point it at an internal address". Verified against a running server rather
 // than only against gatewayUrl(), because the operator-visible half is the route's
 // status, code and message — and because a refused save must not leave a
 // half-configured provider behind.
 for (const trustedOrigins of [[], ['http://127.0.0.1:4000/'], ['http://localhost:4000']]) {
   const f = await fixture(t, { trustedOrigins })
   await f.login()
   const refused = await f.request('PUT', '/api/providers/openai', { baseUrl: 'http://127.0.0.1:4000/v1', apiKey: 'sk-local-dev' })
   assert.equal(refused.status, 400, JSON.stringify(trustedOrigins))
   assert.equal(refused.data.error, 'endpoint_blocked', JSON.stringify(trustedOrigins))
   assert.match(refused.data.message, /trusted origin/)
   const state = (await f.request('GET', '/api/providers')).data
   assert.equal(state.baseUrl, '', 'a refused endpoint must not be stored')
   assert.equal(state.keyConfigured, false)
   assert.deepEqual(state.models, [])
 }

 // The same URL is accepted once its exact origin is trusted. That is the whole of the
 // local-gateway setup, and the reason the variable exists.
 const f = await fixture(t, { trustedOrigins: ['http://127.0.0.1:4000'] })
 await f.login()
 const saved = await f.request('PUT', '/api/providers/openai', { baseUrl: 'http://127.0.0.1:4000/v1', apiKey: 'sk-local-dev' })
 assert.equal(saved.status, 200)
 assert.equal(saved.data.baseUrl, 'http://127.0.0.1:4000/v1')
 assert.equal(saved.data.keyConfigured, true)
 assert.ok(!JSON.stringify(saved.data).includes('sk-local-dev'), 'the key is never returned to the browser')
})

test('gateway credential is encrypted at rest and never returned publicly', async (t) => {
 const f = await fixture(t); const settings = await f.configure()
 assert.equal(settings.keyConfigured,true); assert.ok(!JSON.stringify(settings).includes('synthetic-gateway-secret'))
 assert.ok(!readFileSync(join(f.dir,'provider.json'),'utf8').includes('synthetic-gateway-secret'))
 assert.equal(statSync(join(f.dir,'provider.json')).mode & 0o777,0o600)
 assert.equal((await f.request('GET','/api/providers')).data.apiKey,undefined)
 assert.equal(f.calls[0].authorization,'Bearer synthetic-gateway-secret')
})
test('model discovery remains unverified and never silently selects a model', async (t) => {
 const f = await fixture(t); await f.configure(); const r = await f.request('GET','/api/models')
 assert.equal(r.data.selectedModel,''); assert.ok(r.data.models.every((m) => m.availability==='listed_unverified')); assert.equal(f.app.readiness().models.ready,0)
})
test('explicit model selection and encrypted connection survive recreation', async (t) => {
 const f = await fixture(t); await f.configure(); assert.equal((await f.request('PUT','/api/models/selection',{model:'model-b'})).status,200)
 f.restart(); assert.equal(f.app.store.state.selectedModel,'model-b'); assert.equal(f.app.store.config().apiKey,'synthetic-gateway-secret'); assert.equal(f.app.authenticated({headers:{cookie:f.cookie}}),null)
})
test('changing model sends the exact id; unknown models fail without network fallback', async (t) => {
 const f = await fixture(t); await f.configure()
 for (const model of ['model-a','model-b']) { const r = await f.request('POST','/api/chat',f.chat({model})); assert.equal(r.status,200,JSON.stringify(r.data)); assert.equal(f.calls.at(-1).body.model,model); assert.equal(r.data.sentExternally,true) }
 const calls=f.calls.length; assert.equal((await f.request('POST','/api/chat',f.chat({model:'missing'}))).status,409); assert.equal(f.calls.length,calls)
})
test('all local or hybrid execution requests are rejected', async (t) => {
 const f = await fixture(t); await f.configure()
 for (const executionMode of ['local','hybrid']) assert.equal((await f.request('POST','/api/chat',f.chat({executionMode}))).data.error,'online_only')
 assert.equal(f.calls.filter((c)=>c.body).length,0)
})
test('classified history cannot be downgraded by a public label', async (t) => {
 const f = await fixture(t); await f.configure()
 const r = await f.request('POST','/api/chat',f.chat({messages:[{role:'user',content:'confidential internal only report'},{role:'assistant',content:'noted'},{role:'user',content:'hello'}],dataClass:'public'}))
 assert.equal(r.status,403); assert.equal(r.data.error,'sensitive_consent_required'); assert.equal(f.calls.length,1)
})
test('context and sensitive transfers require explicit current-recipient consent', async (t) => {
 const f = await fixture(t); await f.configure()
 assert.equal((await f.request('POST','/api/chat',f.chat({authorization:{confirmed:true,providerRevision:0}}))).status,403)
 assert.equal((await f.request('POST','/api/chat',f.chat({useMemory:true}))).data.error,'context_consent_required')
 const body=f.chat({prompt:'AUDIT_SECRET_TOKEN=not-a-real-credential'}); body.authorization.allowSensitive=true
 const r=await f.request('POST','/api/chat',body); assert.equal(r.status,200); assert.equal(r.data.classification,'restricted'); assert.ok(!JSON.stringify(f.calls.at(-1).body).includes('not-a-real-credential'))
})
test('provider body timeout covers headers-to-body delay', async (t) => {
 const f = await fixture(t,{timeoutMs:60}); await f.configure(); f.mode='body-stall'
 const r=await f.request('POST','/api/chat',f.chat()); assert.equal(r.status,504); assert.equal(r.data.error,'provider_timeout')
})
test('redirects are not followed and provider errors do not expose raw bodies', async (t) => {
 const f=await fixture(t); await f.configure(); f.mode='redirect'; const count=f.calls.length
 assert.equal((await f.request('POST','/api/chat',f.chat())).status,502); assert.equal(f.calls.length,count+1)
 f.mode='auth'; const r=await f.request('POST','/api/chat',f.chat()); assert.equal(r.data.error,'provider_auth_failed'); assert.ok(!JSON.stringify(r).includes('NEVER SHOW'))
})
test('streaming passes deltas and requires a real completion sentinel', async (t) => {
 const f=await fixture(t); await f.configure(); let r=await f.request('POST','/api/chat/stream',f.chat()); assert.equal(r.status,200); assert.match(r.data,/event: delta/); assert.match(r.data,/event: done/)
 f.mode='truncated';r=await f.request('POST','/api/chat/stream',f.chat()); assert.match(r.data,/event: error/); assert.ok(!r.data.includes('event: done'))
})
test('completed conversations are stored; failed streams do not become saved assistant turns', async (t) => {
 const f=await fixture(t);await f.configure(); const {data:s}=await f.request('POST','/api/sessions',{title:'test'})
 assert.equal((await f.request('POST','/api/chat',f.chat({sessionId:s.id}))).status,200)
 const memory=f.app.contextFor(f.accountId).memory
 const before=memory.getSession(s.id).turns.length;assert.equal(before,2)
 f.mode='truncated';await f.request('POST','/api/chat/stream',f.chat({sessionId:s.id}));assert.equal(memory.getSession(s.id).turns.length,before)
})
test('file knowledge and approved memory remain opt-in and backed by real stores', async (t) => {
 const f=await fixture(t);await f.configure()
 const saved=await f.request('POST','/api/knowledge/ingest',{title:'public sample',text:'The orchard gate opens at sunrise every morning.',classification:'public'})
 assert.equal(saved.status,201,JSON.stringify(saved.data))
 assert.equal((await f.request('GET','/api/knowledge/documents')).data.documents.length,1)
 assert.equal((await f.request('POST','/api/chat',f.chat({useKnowledge:true}))).status,403)
 const body=f.chat({prompt:'When does the orchard gate open?',useKnowledge:true});body.authorization.includeContext=true;body.authorization.allowSensitive=true
 assert.equal((await f.request('POST','/api/chat',body)).status,200)
 assert.ok(f.calls.at(-1).body.messages.some((m)=>m.content.includes('orchard')))
})
test('manufacturing operations guidance reaches the selected gateway; retired native models fail closed without fallback', async (t) => {
 const f=await fixture(t); await f.configure()
 const requestCount=f.calls.length
 const blockedRemote=await f.request('POST','/api/chat',f.chat({localOnly:true}))
 assert.equal(blockedRemote.status,409)
 assert.equal(blockedRemote.data.error,'local_only_blocked')
 assert.equal(f.calls.length,requestCount,'Local-only must block before contacting a remote gateway')
 const defaultBody=f.chat(); delete defaultBody.localOnly
 const defaultBlocked=await f.request('POST','/api/chat',defaultBody)
 assert.equal(defaultBlocked.status,409,'omitted mode defaults to Local-only on the server')
 assert.equal(defaultBlocked.data.error,'local_only_blocked')
 assert.equal(f.calls.length,requestCount)
 const external=await f.request('POST','/api/chat',f.chat({industryMode:'manufacturing'}))
 assert.equal(external.status,200,JSON.stringify(external.data))
 const sent=f.calls.at(-1).body.messages
 assert.ok(sent.some((message)=>message.role==='system' && message.content.includes('lockout/tagout')))
 assert.equal(external.data.industryMode,'manufacturing')
 const invalid=await f.request('POST','/api/chat',f.chat({industryMode:'anything-else'}))
 assert.equal(invalid.status,400)
 assert.equal(invalid.data.error,'invalid_industry_mode')

 const beforeRetiredModel=f.calls.length
 const retired=await f.request('POST','/api/chat',f.chat({model:'klyvaron-pro-lm',industryMode:'manufacturing'}))
 assert.equal(retired.status,410,JSON.stringify(retired.data))
 assert.equal(retired.data.error,'model_independent_architecture')
 assert.equal(f.calls.length,beforeRetiredModel,'retired first-party model IDs must not silently fall back to a gateway')

 const localSaved=await f.request('PUT','/api/providers/ollama',{baseUrl:f.gatewayUrl+'/v1'})
 assert.equal(localSaved.status,200,JSON.stringify(localSaved.data))
 const localProbe=await f.request('POST','/api/models/probe',{})
 assert.equal(localProbe.status,200,JSON.stringify(localProbe.data))
 const localGateway=await f.request('POST','/api/chat',f.chat({localOnly:true}))
 assert.equal(localGateway.status,200,JSON.stringify(localGateway.data))
 assert.equal(f.calls.at(-1).path,'/v1/chat/completions','verified private Ollama-compatible endpoints remain usable in Local-only mode')
 const ollamaConfig=f.app.store.connections.find((connection)=>connection.id==='ollama')
 ollamaConfig.baseUrl='https://8.8.8.8/v1'
 const beforePublicAttempt=f.calls.length
 const publicEndpoint=await f.request('POST','/api/chat',f.chat({localOnly:true}))
 assert.equal(publicEndpoint.status,409)
 assert.equal(publicEndpoint.data.error,'local_only_blocked')
 assert.equal(f.calls.length,beforePublicAttempt,'a local-provider ID cannot bless a public endpoint')
})
test('only reviewed built-in tools execute; custom installs and removed features are unavailable', async (t) => {
 const f=await fixture(t);await f.login()
 assert.equal((await f.request('POST','/api/plugins/install',{builtin:true})).status,403)
 assert.equal((await f.request('POST','/api/plugins/aetheris.online-status/invoke',{capability:'status',input:{}})).status,200)
 assert.equal((await f.request('POST','/api/mcp/call',{server:'aetheris.online',tool:'connection.status',arguments:{}})).status,200)
 for (const path of ['/api/hardware','/api/tasks','/api/storage']) assert.equal((await f.request('GET',path)).status,404)
 assert.equal((await f.request('GET','/api/skills')).status,200,'reviewed procedures are a product surface, not a removed offline feature')
 assert.equal((await f.request('POST','/api/image/generate',{})).data.error,'provider_not_configured')
 assert.equal((await f.request('POST','/api/video/generate',{})).data.error,'provider_not_configured')
})
test('connection removal clears credentials and model selection without deleting conversations', async (t) => {
 const f=await fixture(t);await f.configure();await f.request('POST','/api/sessions',{title:'keep me'})
 const r=await f.request('DELETE','/api/providers/openai',{});assert.equal(r.data.keyConfigured,false);assert.deepEqual(r.data.models,[]);assert.equal((await f.request('GET','/api/sessions')).data.sessions.length,1)
})
test('public HTTPS endpoints are required unless the operator trusts an exact internal origin', () => {
 for (const url of ['file:///etc/passwd','https://user:pass@host.example/v1','http://public.example/v1','https://169.254.169.254','https://127.0.0.1','https://[::1]']) assert.throws(()=>gatewayUrl(url))
 assert.equal(gatewayUrl('https://gateway.example/v1/'),'https://gateway.example/v1')
 assert.equal(gatewayUrl('http://127.0.0.1:9999/v1',['http://127.0.0.1:9999']),'http://127.0.0.1:9999/v1')
 // The comparison is on the exact origin, and that is worth pinning because it surprises
 // people: a trailing slash, or `localhost` where the base URL says `127.0.0.1`, produces
 // the same refusal as never setting the variable at all.
 for (const trusted of [['http://127.0.0.1:9999/'], ['http://localhost:9999'], ['127.0.0.1:9999']]) {
   assert.throws(() => gatewayUrl('http://127.0.0.1:9999/v1', trusted), /trusted origin/, JSON.stringify(trusted))
 }
 for (const ip of ['127.0.0.1','10.0.0.2','169.254.169.254','::1','::ffff:127.0.0.1','fc00::1']) assert.equal(privateAddress(ip),true,ip)
 assert.equal(privateAddress('8.8.8.8'),false)
})
test('an already cancelled request never reaches the gateway', async (t) => {
 const f=await fixture(t);await f.configure();const controller=new AbortController();controller.abort();const n=f.calls.length
 await assert.rejects(f.app.chat(f.chat(),{signal:controller.signal,session:f.session()}),{code:'cancelled'});assert.equal(f.calls.length,n)
})


test('a schema-1 store migrates to one connection without losing the key', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aetheris-migrate-'))
  const seed = new OnlineStore(dir)
  const sealed = seed.seal('synthetic-legacy-secret')
  writeFileSync(join(dir, 'provider.json'), JSON.stringify({
    kind: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    key: sealed,
    models: ['legacy-model'],
    selectedModel: 'legacy-model',
    verified: { 'legacy-model': '2026-10-01T00:00:00.000Z' },
    revision: 7,
  }))
  const migrated = new OnlineStore(dir)
  assert.equal(migrated.schema, STORE_SCHEMA)
  assert.equal(migrated.kind(), 'ollama')
  assert.equal(migrated.config().baseUrl, 'http://127.0.0.1:11434/v1')
  assert.equal(migrated.config().apiKey, 'synthetic-legacy-secret')
  assert.deepEqual(migrated.state.models, ['legacy-model'])
  assert.equal(migrated.state.revision, 7)
  // And the migrated file is in the current schema on disk, so migration happens once.
  const onDisk = JSON.parse(readFileSync(join(dir, 'provider.json'), 'utf8'))
  assert.equal(onDisk.schema, STORE_SCHEMA)
  rmSync(dir, { recursive: true, force: true })
})

test('the migration is pure and refuses a record that is neither schema', () => {
  const fresh = migrateState(null)
  assert.deepEqual(fresh, { schema: STORE_SCHEMA, revision: 0, active: null, connections: {} })
  const legacy = migrateState({ kind: 'openai', baseUrl: 'https://g.example/v1', key: null, revision: 2 })
  assert.equal(legacy.active, 'openai')
  assert.equal(legacy.revision, 2)
  assert.equal(legacy.connections.openai.baseUrl, 'https://g.example/v1')

  // A schema this build does not know is refused, not read as schema 1. Reading it as one
  // connection would drop every key in the file at the first restart.
  assert.throws(() => migrateState({ schema: STORE_SCHEMA + 1, connections: {} }),
    (e) => e.code === 'store_schema_unsupported')

  // Ids the store could not have written are dropped, and the active id falls back to a real one.
  // `__proto__` is the case that matters: assigned into a plain object it would set a prototype.
  // Parsed with JSON.parse because an object literal treats a `__proto__` key as a prototype
  // assignment instead of an own property — it would not exercise the loader at all.
  const dirty = migrateState(JSON.parse(JSON.stringify({
    schema: STORE_SCHEMA, revision: 4, active: '__proto__',
    connections: {
      openai: { baseUrl: 'https://g.example/v1' },
      '__proto__': { baseUrl: 'https://evil.example/v1' },
      'Bad Id': { baseUrl: 'https://bad.example/v1' },
    },
  })))
  assert.deepEqual(Object.keys(dirty.connections), ['openai'])
  assert.equal(dirty.active, 'openai')
  assert.equal(Object.getPrototypeOf(dirty.connections).baseUrl, undefined, 'the prototype was not polluted')
  const oldTierModels = migrateState({
    schema: STORE_SCHEMA, revision: 5, active: 'openai',
    connections: { openai: { models: ['model-a'], selectedModel: 'model-a' } },
    klyvaron: { selectedModel: 'klyvaron:legacy', tiers: { max: { chat: { connectionId: 'openai', model: 'model-a' } } } },
  })
  assert.equal(Object.hasOwn(oldTierModels, 'klyvaron'), false)
  assert.equal(oldTierModels.connections.openai.selectedModel, 'model-a', 'external provider selection is preserved')

  // LiteLLM is retired: upgrading old schema-1 or schema-2 state drops that connection,
  // its credential, and any Klyvaron tier pointer to it rather than leaving a hidden route.
  const retired = migrateState({
    schema: 2, revision: 9, active: 'litellm',
    connections: { litellm: { baseUrl: 'https://old-gateway.example/v1', key: 'sealed-old-key', models: ['old-model'] } },
    klyvaron: { tiers: { lite: { chat: { connectionId: 'litellm', model: 'old-model' } } } },
  })
  assert.equal(retired.active, null)
  assert.deepEqual(retired.connections, {})
  assert.equal(Object.hasOwn(retired, 'klyvaron'), false)
  const retiredSchema1 = migrateState({ kind: 'litellm', baseUrl: 'https://old-gateway.example/v1', key: 'sealed-old-key' })
  assert.equal(retiredSchema1.active, null)
  assert.deepEqual(retiredSchema1.connections, {})

  const retiredDir = mkdtempSync(join(tmpdir(), 'ragam-retired-provider-'))
  new OnlineStore(retiredDir)
  writeFileSync(join(retiredDir, 'provider.json'), JSON.stringify({
    schema: 2, revision: 9, active: 'litellm',
    connections: { litellm: { baseUrl: 'https://old-gateway.example/v1', key: 'sealed-old-key' } },
    klyvaron: { tiers: {} },
  }))
  const retiredStore = new OnlineStore(retiredDir)
  const retiredDisk = readFileSync(join(retiredDir, 'provider.json'), 'utf8')
  assert.equal(retiredStore.kind(), null)
  assert.equal(retiredDisk.includes('litellm'), false)
  assert.equal(retiredDisk.includes('sealed-old-key'), false)
  assert.equal(retiredDisk.includes('old-gateway.example'), false)
  rmSync(retiredDir, { recursive: true, force: true })
})

test('a saved connection this build cannot resolve is listed as unsupported, and can still be removed', () => {
  // Reached when the catalogue changes under a stored id (an adapter withdrawn, a status moved to
  // pending). Throwing here would take the whole settings page down and leave the user no way to
  // delete the record that caused it.
  const dir = mkdtempSync(join(tmpdir(), 'ragam-store-unsupported-'))
  writeFileSync(join(dir, 'provider.json'), JSON.stringify({
    schema: STORE_SCHEMA, revision: 5, active: 'ollama',
    connections: {
      ollama: { baseUrl: 'http://127.0.0.1:11434/v1', key: null },
      ghost: { baseUrl: 'https://ghost.example/v1', key: null },
    },
  }))
  const store = new OnlineStore(dir)
  const view = store.public()
  assert.equal(view.active, 'ollama')
  const ghost = view.connections.find((connection) => connection.id === 'ghost')
  assert.equal(ghost.unsupported, 'invalid_runtime')
  assert.equal(ghost.configured, false)
  assert.equal(ghost.keyRequired, true, 'an unknown adapter is assumed to need a key')
  store.removeConnection('ghost')
  assert.deepEqual(store.connections.map((connection) => connection.id), ['ollama'])
  rmSync(dir, { recursive: true, force: true })
})

test('a second provider connection is stored beside the first, with its own key', async (t) => {
  const f = await fixture(t)
  await f.login()
  const first = await f.request('PUT', '/api/providers/openai', { baseUrl: `${f.gatewayUrl}/v1`, apiKey: 'synthetic-gateway-secret' })
  assert.equal(first.status, 200)

  // A second, different catalogue connection is added without touching the first.
  const second = await f.request('PUT', '/api/providers/openrouter', { baseUrl: `${f.gatewayUrl}/v1`, apiKey: 'synthetic-second-secret' })
  assert.equal(second.status, 200, JSON.stringify(second.data))
  assert.equal(second.data.active, 'openrouter')
  assert.equal(second.data.connections.length, 2)
  assert.equal(second.data.connections.find((c) => c.id === 'openai').keyConfigured, true)
  assert.equal(second.data.connections.find((c) => c.id === 'openrouter').keyConfigured, true)

  // Each connection decrypts to its own key; activating one does not rewrite the other.
  assert.equal(f.app.store.config('openai').apiKey, 'synthetic-gateway-secret')
  assert.equal(f.app.store.config('openrouter').apiKey, 'synthetic-second-secret')

  const switched = await f.request('PUT', '/api/providers/active', { id: 'openai' })
  assert.equal(switched.status, 200)
  assert.equal(switched.data.active, 'openai')
  assert.equal(f.app.store.config().apiKey, 'synthetic-gateway-secret')

  // Removing one leaves the other intact — the whole point of separate records.
  const removed = await f.request('DELETE', '/api/providers/openrouter', {})
  assert.equal(removed.status, 200)
  assert.equal(removed.data.connections.length, 1)
  assert.equal(removed.data.connections[0].id, 'openai')
  assert.equal(f.app.store.config().apiKey, 'synthetic-gateway-secret')
})

test('multiple accounts for one provider remain isolated and independently activatable', async (t) => {
  const f = await fixture(t)
  await f.login()
  const personal = await f.request('PUT', '/api/providers/openai-personal', {
    providerId: 'openai',
    account: { id: 'personal', label: 'Personal' },
    baseUrl: `${f.gatewayUrl}/v1`,
    apiKey: 'synthetic-openai-personal-secret',
  })
  assert.equal(personal.status, 200, JSON.stringify(personal.data))
  const work = await f.request('PUT', '/api/providers/openai-work', {
    providerId: 'openai',
    account: { id: 'work', label: 'Work' },
    baseUrl: `${f.gatewayUrl}/v1`,
    apiKey: 'synthetic-openai-work-secret',
  })
  assert.equal(work.status, 200, JSON.stringify(work.data))
  assert.equal(work.data.active, 'openai-work')
  assert.equal(work.data.connections.length, 2)
  assert.deepEqual(
    work.data.connections.map((connection) => [connection.id, connection.providerId, connection.account?.id]),
    [['openai-personal', 'openai', 'personal'], ['openai-work', 'openai', 'work']],
  )
  assert.equal(f.app.store.config('openai-personal').id, 'openai')
  assert.equal(f.app.store.config('openai-personal').apiKey, 'synthetic-openai-personal-secret')
  assert.equal(f.app.store.config('openai-work').apiKey, 'synthetic-openai-work-secret')
  assert.equal(f.app.store.config('openai-work').connectionId, 'openai-work')

  const switched = await f.request('PUT', '/api/providers/active', { id: 'openai-personal' })
  assert.equal(switched.status, 200)
  assert.equal(switched.data.active, 'openai-personal')
  assert.equal(f.app.store.config().apiKey, 'synthetic-openai-personal-secret')

  const invalidReassignment = await f.request('PUT', '/api/providers/openai-work', {
    providerId: 'openrouter',
    account: { id: 'work', label: 'Work' },
    baseUrl: `${f.gatewayUrl}/v1`,
    apiKey: 'synthetic-must-not-save',
  })
  assert.equal(invalidReassignment.status, 400)
  assert.equal(invalidReassignment.data.error, 'invalid_provider_account')

  const publicState = JSON.stringify((await f.request('GET', '/api/providers')).data)
  for (const secret of ['synthetic-openai-personal-secret', 'synthetic-openai-work-secret']) {
    assert.ok(!publicState.includes(secret), 'the account list must not expose credential material')
  }
})

test('OAuth credentials are encrypted, scope-bound, refreshable and removable per provider account', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ragam-oauth-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = new OnlineStore(dir)
  const grant = {
    accountId: 'personal',
    identityIssuer: 'https://login.microsoftonline.com',
    subject: 'verified-subject-1',
    audience: 'https://api.openai.com',
    scopes: ['models.read', 'chat.write'],
  }
  store.saveOAuthConnection('openai-personal', {
    providerId: 'openai',
    account: { id: 'personal', label: 'Personal' },
    baseUrl: 'https://api.openai.com/v1',
    auth: {
      issuer: 'https://login.microsoftonline.com/example-tenant/v2.0',
      tokenEndpoint: 'https://login.microsoftonline.com/example-tenant/oauth2/v2.0/token',
      jwksUri: 'https://login.microsoftonline.com/example-tenant/discovery/v2.0/keys',
      revocationEndpoint: 'https://login.microsoftonline.com/example-tenant/oauth2/v2.0/revoke',
      clientId: 'client-id',
      expiresAt: Date.now() + 60_000,
      scopes: ['models.read', 'chat.write'],
      grant,
    },
    accessToken: 'synthetic-oauth-access-token',
    refreshToken: 'synthetic-oauth-refresh-token',
    clientSecret: 'synthetic-oauth-client-secret',
  })

  const privateCredentials = store.oauthCredentials('openai-personal')
  assert.equal(privateCredentials.accessToken, 'synthetic-oauth-access-token')
  assert.equal(privateCredentials.refreshToken, 'synthetic-oauth-refresh-token')
  assert.equal(privateCredentials.clientSecret, 'synthetic-oauth-client-secret')
  assert.equal(store.config('openai-personal').apiKey, 'synthetic-oauth-access-token')
  assert.equal(store.canShareOAuthCredential('openai-personal', { ...grant, scopes: ['models.read'] }), true)
  assert.equal(store.canShareOAuthCredential('openai-personal', { ...grant, scopes: ['admin.write'] }), false)
  assert.equal(store.canShareOAuthCredential('openai-personal', { ...grant, subject: 'different-subject', scopes: ['models.read'] }), false)
  assert.equal(store.canShareOAuthCredential('openai-personal', { ...grant, audience: 'https://other-api.example.test', scopes: ['models.read'] }), false)

  const publicData = JSON.stringify(store.public())
  for (const secret of ['synthetic-oauth-access-token', 'synthetic-oauth-refresh-token', 'synthetic-oauth-client-secret']) {
    assert.equal(publicData.includes(secret), false)
  }
  const diskData = readFileSync(join(dir, 'provider.json'), 'utf8')
  for (const secret of ['synthetic-oauth-access-token', 'synthetic-oauth-refresh-token', 'synthetic-oauth-client-secret']) {
    assert.equal(diskData.includes(secret), false, 'OAuth bearer and refresh material are encrypted at rest')
  }

  store.updateOAuthTokens('openai-personal', {
    accessToken: 'synthetic-rotated-access-token',
    refreshToken: 'synthetic-rotated-refresh-token',
    expiresAt: Date.now() + 120_000,
    scopes: ['models.read'],
  })
  assert.equal(store.oauthCredentials('openai-personal').accessToken, 'synthetic-rotated-access-token')
  assert.equal(store.oauthCredentials('openai-personal').refreshToken, 'synthetic-rotated-refresh-token')
  assert.equal(store.canShareOAuthCredential('openai-personal', { ...grant, scopes: ['chat.write'] }), false)

  const reopened = new OnlineStore(dir)
  assert.equal(reopened.schema, STORE_SCHEMA)
  assert.equal(reopened.oauthCredentials('openai-personal').refreshToken, 'synthetic-rotated-refresh-token')
  assert.equal(reopened.removeOAuthCredential('openai-personal'), true)
  assert.throws(() => reopened.oauthCredentials('openai-personal'), (error) => error.code === 'oauth_not_configured')
  assert.equal(reopened.removeOAuthCredential('openai-personal'), false)
})

test('Google ADC, AWS SSO and Entra CLI credentials are acquired and stored as separate provider accounts', async (t) => {
  const commands = []
  const runCommand = async (binary, args) => {
    commands.push({ binary, args })
    if (binary === 'gcloud') return { stdout: 'synthetic-google-adc-token' }
    if (binary === 'aws') return { stdout: JSON.stringify({
      Version: 1,
      AccessKeyId: 'ASIAABCDEFGHIJKLMNOP',
      SecretAccessKey: 'synthetic-aws-secret-key-material-012345',
      SessionToken: 'synthetic-aws-session-token',
      Expiration: new Date(Date.now() + 60 * 60_000).toISOString(),
    }) }
    if (binary === 'az') return { stdout: JSON.stringify({
      accessToken: 'synthetic-entra-bearer-token',
      expires_on: Math.floor(Date.now() / 1000) + 3600,
      tenant: 'synthetic-tenant',
      subscription: 'synthetic-subscription',
    }) }
    throw new Error('Unexpected CLI binary: ' + binary)
  }
  const f = await fixture(t, { providerAuthRunCommand: runCommand })
  await f.login()

  const vertex = await f.request('POST', '/api/providers/vertex/auth/cli', {
    accountId: 'work', label: 'GCP Work', baseUrl: 'https://us-central1-aiplatform.googleapis.com',
  })
  assert.equal(vertex.status, 201, JSON.stringify(vertex.data))
  const vertexConnection = f.app.store.connections.find((connection) => connection.id === 'vertex-work')
  assert.equal(vertexConnection.oauth.type, 'google_adc')
  assert.equal(f.app.store.config('vertex-work').authType, 'google_adc')
  assert.equal(f.app.store.config('vertex-work').apiKey, 'synthetic-google-adc-token')
  assert.deepEqual(f.app.store.managedCredential('vertex-work').scopes, ['https://www.googleapis.com/auth/cloud-platform'])

  const bedrock = await f.request('POST', '/api/providers/bedrock/auth/cli', {
    accountId: 'engineering', label: 'AWS Engineering',
    baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com',
    profile: 'engineering', region: 'us-east-1',
  })
  assert.equal(bedrock.status, 201, JSON.stringify(bedrock.data))
  const awsConfig = f.app.store.config('bedrock-engineering')
  assert.equal(awsConfig.authType, 'aws_sso_cli')
  const awsCredential = JSON.parse(awsConfig.apiKey)
  assert.equal(awsCredential.accessKeyId, 'ASIAABCDEFGHIJKLMNOP')
  assert.equal(awsCredential.region, 'us-east-1')
  assert.equal(awsCredential.sessionToken, 'synthetic-aws-session-token')
  assert.equal(f.app.store.managedCredential('bedrock-engineering').profile, 'engineering')

  const azure = await f.request('POST', '/api/providers/azure-openai/auth/cli', {
    accountId: 'development', label: 'Azure Development',
    baseUrl: 'https://dev-resource.openai.azure.com',
    scope: 'https://cognitiveservices.azure.com/.default',
    tenantId: 'synthetic-tenant',
  })
  assert.equal(azure.status, 201, JSON.stringify(azure.data))
  const entraConfig = f.app.store.config('azure-openai-development')
  assert.equal(entraConfig.authType, 'entra_cli')
  assert.equal(entraConfig.apiKey, 'synthetic-entra-bearer-token')
  assert.equal(f.app.store.managedCredential('azure-openai-development').tenantId, 'synthetic-tenant')

  assert.deepEqual(commands.map((entry) => entry.binary), ['gcloud', 'aws', 'az'])
  assert.ok(commands[0].args.includes('--scopes=https://www.googleapis.com/auth/cloud-platform'))
  assert.ok(commands[1].args.includes('--profile') && commands[1].args.includes('engineering'))
  assert.ok(commands[2].args.includes('--scope') && commands[2].args.includes('https://cognitiveservices.azure.com/.default'))

  const publicState = JSON.stringify(f.app.store.public())
  for (const secret of [
    'synthetic-google-adc-token', 'synthetic-aws-secret-key-material-012345',
    'synthetic-aws-session-token', 'synthetic-entra-bearer-token',
  ]) assert.equal(publicState.includes(secret), false)

  const originalGoogle = f.app.store.managedCredential('vertex-work')
  f.app.store.saveConnection('vertex-work', { oauth: { ...vertexConnection.oauth, expiresAt: Date.now() - 1000 } })
  const refreshed = await f.app.providerConfig('vertex-work')
  assert.equal(refreshed.authType, 'google_adc')
  assert.equal(refreshed.apiKey, 'synthetic-google-adc-token')
  assert.ok(f.app.store.managedCredential('vertex-work').expiresAt > Date.now())
  assert.equal(originalGoogle.type, 'google_adc')
  assert.equal(f.app.store.connections.length, 3)

  const commandCountBeforeRemoval = commands.length
  const removedGoogle = await f.request('DELETE', '/api/providers/vertex-work', {})
  assert.equal(removedGoogle.status, 200, JSON.stringify(removedGoogle.data))
  assert.deepEqual(removedGoogle.data.revocation, {
    supported: false, revoked: false, reason: 'managed_cli_session_not_revoked',
  })
  assert.equal(f.app.store.connections.some((connection) => connection.id === 'vertex-work'), false)
  assert.equal(commands.length, commandCountBeforeRemoval, 'disconnect does not log out of a shared Core-host CLI session')
})

test('Azure OpenAI Entra OIDC links an account, probes identity and removes locally when vendor revocation is unavailable', async (t) => {
  const oldEnv = {}
  const envKeys = [
    'AETHERIS_PUBLIC_URL',
    'AETHERIS_OAUTH_AZURE_OPENAI_ISSUER',
    'AETHERIS_OAUTH_AZURE_OPENAI_CLIENT_ID',
    'AETHERIS_OAUTH_AZURE_OPENAI_CLIENT_SECRET',
    'AETHERIS_OAUTH_AZURE_OPENAI_AUDIENCE',
    'AETHERIS_OAUTH_AZURE_OPENAI_SCOPES',
    'AETHERIS_OAUTH_AZURE_OPENAI_API_BASE_URL',
    'AETHERIS_OAUTH_AZURE_OPENAI_TRUSTED_ISSUER_HOSTS',
    'AETHERIS_OAUTH_AZURE_OPENAI_TRUSTED_ENDPOINT_HOSTS',
    'AETHERIS_OAUTH_AZURE_OPENAI_RESOURCE_PROBE_URL',
    'AETHERIS_OAUTH_AZURE_OPENAI_RESOURCE_HOSTS',
  ]
  for (const key of envKeys) oldEnv[key] = process.env[key]
  t.after(() => {
    for (const key of envKeys) {
      if (oldEnv[key] === undefined) delete process.env[key]
      else process.env[key] = oldEnv[key]
    }
  })
  process.env.AETHERIS_PUBLIC_URL = 'https://aetheris.example.test'
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_ISSUER = 'https://login.microsoftonline.com/example-tenant/v2.0'
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_CLIENT_ID = 'client-id'
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_CLIENT_SECRET = 'synthetic-oauth-client-secret'
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_AUDIENCE = 'https://cognitiveservices.azure.com'
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_SCOPES = 'openid profile email https://cognitiveservices.azure.com/.default'
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_API_BASE_URL = 'https://test-resource.openai.azure.com'
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_TRUSTED_ISSUER_HOSTS = 'login.microsoftonline.com'
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_TRUSTED_ENDPOINT_HOSTS = 'login.microsoftonline.com graph.microsoft.com'

  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'provider-fixture-key', use: 'sig', alg: 'RS256' }
  const metadata = {
    issuer: 'https://login.microsoftonline.com/example-tenant/v2.0',
    authorization_endpoint: 'https://login.microsoftonline.com/example-tenant/oauth2/v2.0/authorize',
    token_endpoint: 'https://login.microsoftonline.com/example-tenant/oauth2/v2.0/token',
    jwks_uri: 'https://login.microsoftonline.com/example-tenant/discovery/v2.0/keys',
    userinfo_endpoint: 'https://graph.microsoft.com/oidc/userinfo',
    token_endpoint_auth_methods_supported: ['client_secret_post'],
    code_challenge_methods_supported: ['S256'],
  }
  const fetchCalls = []
  let started = null
  const providerAuthFetch = async (url, options = {}) => {
    const target = String(url)
    fetchCalls.push({ url: target, method: options.method ?? 'GET', body: options.body })
    if (target.endsWith('/.well-known/openid-configuration')) return { ok: true, status: 200, json: async () => metadata }
    if (target.endsWith('/discovery/v2.0/keys')) return { ok: true, status: 200, json: async () => ({ keys: [jwk] }) }
    if (target.endsWith('/token') && options.method === 'POST') {
      const form = new URLSearchParams(options.body)
      if (form.get('grant_type') === 'refresh_token') {
        assert.equal(form.get('refresh_token'), 'synthetic-azure-openai-refresh-token')
        assert.equal(form.get('client_secret'), 'synthetic-oauth-client-secret')
        return { ok: true, status: 200, json: async () => ({
          access_token: 'synthetic-azure-openai-rotated-access-token',
          refresh_token: 'synthetic-azure-openai-rotated-refresh-token',
          token_type: 'Bearer', expires_in: 3600,
          scope: 'openid profile email https://cognitiveservices.azure.com/.default',
        }) }
      }
      assert.ok(form.get('code_verifier'))
      assert.equal(form.get('client_secret'), 'synthetic-oauth-client-secret')
      const authorizationUrl = new URL(started.data.authorizationUrl)
      const now = Math.floor(Date.now() / 1000)
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'provider-fixture-key' })).toString('base64url')
      const claims = Buffer.from(JSON.stringify({
        iss: metadata.issuer, aud: 'client-id', sub: 'provider-subject-azure-openai',
        exp: now + 3600, iat: now, nonce: authorizationUrl.searchParams.get('nonce'),
        email: 'provider-user@example.test', name: 'Azure Personal',
      })).toString('base64url')
      const input = header + '.' + claims
      const idToken = input + '.' + sign('RSA-SHA256', Buffer.from(input), privateKey).toString('base64url')
      return { ok: true, status: 200, json: async () => ({
        access_token: 'synthetic-azure-openai-access-token',
        refresh_token: 'synthetic-azure-openai-refresh-token',
        id_token: idToken, token_type: 'Bearer', expires_in: 3600,
        scope: 'openid profile email https://cognitiveservices.azure.com/.default',
      }) }
    }
    if (target.endsWith('/openai/v1/models') && options.method === 'GET') return { ok: true, status: 200, json: async () => ({ data: [{ id: 'deployment-one' }] }) }
    throw new Error('Unexpected auth fixture request: ' + target)
  }
  const f = await fixture(t, {
    providerAuthFetch,
    providerAuthResolveHost: async () => [{ address: '20.190.155.130', family: 4 }],
  })
  await f.login()
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_RESOURCE_PROBE_URL = 'https://test-resource.openai.azure.com/openai/v1/models'
  process.env.AETHERIS_OAUTH_AZURE_OPENAI_RESOURCE_HOSTS = 'test-resource.openai.azure.com'
  started = await f.request('POST', '/api/providers/azure-openai/oauth/start', { accountId: 'personal', label: 'Personal' })
  assert.equal(started.status, 201, JSON.stringify(started.data))
  const authUrl = new URL(started.data.authorizationUrl)
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(started.data.connectionId, 'azure-openai-personal')

  const bindingCookie = started.headers.get('set-cookie')?.split(';')[0]
  assert.match(bindingCookie ?? '', /^aetheris_oauth_binding=[A-Za-z0-9_-]+$/)
  const callback = await f.request('GET', '/api/provider-auth/callback?code=synthetic-auth-code&state=' + encodeURIComponent(authUrl.searchParams.get('state')), undefined, { cookie: `${f.cookie}; ${bindingCookie}`, redirect: 'manual' })
  assert.equal(callback.status, 303, JSON.stringify(callback.data))
  assert.match(callback.headers.get('location') ?? '', /^https:\/\/aetheris\.example\.test\//)
  assert.equal(callback.headers.get('set-cookie')?.includes('Max-Age=0'), true)
  const privateAuth = f.app.store.oauthCredentials('azure-openai-personal')
  assert.equal(privateAuth.accessToken, 'synthetic-azure-openai-access-token')
  assert.equal(privateAuth.refreshToken, 'synthetic-azure-openai-refresh-token')
  assert.equal(privateAuth.clientSecret, 'synthetic-oauth-client-secret')
  assert.equal(f.app.store.config('azure-openai-personal').authType, 'oauth2_oidc')
  assert.equal(f.app.store.config('azure-openai-personal').apiKey, 'synthetic-azure-openai-access-token')

  const exposed = JSON.stringify((await f.request('GET', '/api/providers')).data)
  for (const secret of ['synthetic-azure-openai-access-token', 'synthetic-azure-openai-refresh-token', 'synthetic-oauth-client-secret']) {
    assert.equal(exposed.includes(secret), false)
  }

  const probe = await f.request('POST', '/api/providers/azure-openai-personal/auth/test', {})
  assert.equal(probe.status, 200, JSON.stringify(probe.data))
  assert.equal(probe.data.inferenceExecuted, false)
  assert.equal(probe.data.qualified, true)
  assert.ok(probe.data.results.some((item) => item.probe === 'resource' && item.authenticated))

  const shareGrant = {
    accountId: 'personal',
    identityIssuer: metadata.issuer,
    subject: 'provider-subject-azure-openai',
    audience: 'https://cognitiveservices.azure.com',
    scopes: ['openid', 'profile'],
  }
  const allowedShare = await f.request('POST', '/api/providers/azure-openai-personal/auth/share-check', { grant: shareGrant })
  assert.equal(allowedShare.status, 200, JSON.stringify(allowedShare.data))
  assert.equal(allowedShare.data.allowed, true)
  const deniedShare = await f.request('POST', '/api/providers/azure-openai-personal/auth/share-check', {
    grant: { ...shareGrant, subject: 'different-provider-subject' },
  })
  assert.equal(deniedShare.status, 200, JSON.stringify(deniedShare.data))
  assert.equal(deniedShare.data.allowed, false)

  const savedAccount = f.app.store.connections.find((entry) => entry.id === 'azure-openai-personal')
  f.app.store.saveConnection('azure-openai-personal', { oauth: { ...savedAccount.oauth, expiresAt: Date.now() - 1000 } })
  const refreshedConfig = await f.app.providerConfig('azure-openai-personal')
  assert.equal(refreshedConfig.apiKey, 'synthetic-azure-openai-rotated-access-token')
  const rotatedAuth = f.app.store.oauthCredentials('azure-openai-personal')
  assert.equal(rotatedAuth.refreshToken, 'synthetic-azure-openai-rotated-refresh-token')
  assert.ok(rotatedAuth.expiresAt > Date.now())

  const callsBeforeQualification = f.calls.length
  const readOnlyQualification = await f.request('POST', '/api/providers/azure-openai-personal/qualify', {})
  assert.equal(readOnlyQualification.status, 200, JSON.stringify(readOnlyQualification.data))
  assert.equal(readOnlyQualification.data.modelCatalogue.passed, true)
  assert.equal(readOnlyQualification.data.inference.executed, false)
  assert.equal(f.calls.slice(callsBeforeQualification).some((call) => call.path === '/openai/v1/chat/completions'), false)

  const noConsent = await f.request('POST', '/api/providers/azure-openai-personal/qualify', { runInference: true })
  assert.equal(noConsent.status, 403)
  assert.equal(noConsent.data.error, 'provider_charge_consent_required')

  const liveQualification = await f.request('POST', '/api/providers/azure-openai-personal/qualify', {
    runInference: true, confirmProviderCharges: true, model: 'model-a',
  })
  assert.equal(liveQualification.status, 200, JSON.stringify(liveQualification.data))
  assert.equal(liveQualification.data.inference.executed, true)
  assert.equal(liveQualification.data.inference.passed, true)
  assert.ok(f.calls.some((call) => call.path === '/openai/v1/chat/completions'))
  const chargeableCalls = f.calls.filter((call) => call.path === '/openai/v1/chat/completions').length
  const rateLimited = await f.request('POST', '/api/providers/azure-openai-personal/qualify', {
    runInference: true, confirmProviderCharges: true, model: 'model-a',
  })
  assert.equal(rateLimited.status, 429)
  assert.equal(rateLimited.data.error, 'provider_qualification_rate_limited')
  assert.equal(f.calls.filter((call) => call.path === '/openai/v1/chat/completions').length, chargeableCalls)

  const removed = await f.request('DELETE', '/api/providers/azure-openai-personal', {})
  assert.equal(removed.status, 200, JSON.stringify(removed.data))
  assert.deepEqual(removed.data.revocation, { supported: false, revoked: false, reason: 'no_vendor_revocation_endpoint' })
  assert.equal(f.app.store.connections.some((connection) => connection.id === 'azure-openai-personal'), false)
  assert.ok(fetchCalls.some((call) => call.url.endsWith('/token') && call.method === 'POST'))
})

test('ComfyUI is an optional keyless catalogue connection while unknown ids still refuse', async (t) => {
  const f = await fixture(t)
  assert.equal((await f.request('GET', '/api/providers/comfyui/hardware')).status, 401, 'hardware inspection requires sign-in')
  await f.login()
  const saved = await f.request('PUT', '/api/providers/comfyui', { baseUrl: f.gatewayUrl })
  assert.equal(saved.status, 200, JSON.stringify(saved.data))
  assert.equal(saved.data.keyRequired, false)
  assert.equal(saved.data.keyConfigured, false)
  assert.equal(saved.data.connections.find((connection) => connection.id === 'comfyui').wire, 'comfyui_images')
  assert.equal(f.app.store.config('comfyui').apiKey, null)
  // Configuration only saves the user's endpoint. No model discovery or generation happens until
  // the user presses Test or starts an image job.
  assert.equal(f.calls.length, 0)

  const hardware = await f.request('GET', '/api/providers/comfyui/hardware')
  assert.equal(hardware.status, 200)
  assert.equal(hardware.data.source, 'comfyui_system_stats')
  assert.deepEqual(hardware.data.devices, [{ index: 0, name: 'fixture GPU', backend: 'cuda', vramTotalBytes: 8, vramFreeBytes: 4 }])
  assert.equal(f.calls.at(-1).path, '/system_stats')
  assert.equal(f.calls.at(-1).authorization, undefined, 'ComfyUI hardware inspection sends no credential')
  assert.equal('system' in hardware.data, false, 'private OS and argv fields are not returned')

  const unknown = await f.request('PUT', '/api/providers/not-a-real-provider', { baseUrl: 'https://example.test', apiKey: 'x' })
  assert.equal(unknown.status, 400)
  assert.equal(unknown.data.error, 'invalid_runtime')
})

test('a named custom OpenAI-compatible endpoint is a first-class connection', async (t) => {
  const f = await fixture(t)
  await f.login()
  const saved = await f.request('PUT', '/api/providers/custom-work', { baseUrl: `${f.gatewayUrl}/v1`, apiKey: 'synthetic-custom-secret' })
  assert.equal(saved.status, 200)
  assert.equal(saved.data.active, 'custom-work')
  assert.equal(saved.data.name, 'Custom OpenAI-compatible endpoint')
  // Its models can be probed like any other connection, and the probe uses this endpoint.
  const tested = await f.request('POST', '/api/providers/custom-work/test', {})
  assert.equal(tested.status, 200)
  assert.deepEqual(tested.data.models, ['model-a', 'model-b'])
  assert.ok(f.calls.some((call) => call.path === '/v1/models' && call.authorization === 'Bearer synthetic-custom-secret'))
})

test('testing one connection does not write another connection\'s model list', async (t) => {
  const f = await fixture(t)
  await f.login()
  await f.request('PUT', '/api/providers/openai', { baseUrl: `${f.gatewayUrl}/v1`, apiKey: 'synthetic-gateway-secret' })
  await f.request('PUT', '/api/providers/ollama', { baseUrl: `${f.gatewayUrl}/v1` })
  // Both have empty model lists; probe only the active one.
  await f.request('POST', '/api/providers/ollama/test', {})
  const records = f.app.store.public().connections
  assert.deepEqual(records.find((c) => c.id === 'ollama').models, ['model-a', 'model-b'])
  assert.deepEqual(records.find((c) => c.id === 'openai').models, [], 'the other connection must be untouched')
})

test('the public shape never contains a sealed credential, with any number of connections', async (t) => {
  const f = await fixture(t)
  await f.login()
  await f.request('PUT', '/api/providers/openai', { baseUrl: `${f.gatewayUrl}/v1`, apiKey: 'synthetic-gateway-secret' })
  await f.request('PUT', '/api/providers/openrouter', { baseUrl: `${f.gatewayUrl}/v1`, apiKey: 'synthetic-second-secret' })
  const text = JSON.stringify((await f.request('GET', '/api/providers')).data)
  for (const secret of ['synthetic-gateway-secret', 'synthetic-second-secret', '"iv"', '"tag"', '"data"']) {
    assert.ok(!text.includes(secret), `the public shape leaked ${secret}`)
  }
  assert.ok(text.includes('keyConfigured'))
})
