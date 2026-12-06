// Universal API rollout, Chat cohort 1. Real app HTTP + real gateway + isolated
// provider HTTP peers. No vendor traffic, credentials, paid calls or live claims.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OnlineApp } from '../src/online/app.mjs'
import { PROVIDERS } from '../src/providers/catalog.mjs'
import { wireFor } from '../src/providers/wires/index.mjs'

// Independent expected contracts: never derive these paths from the adapter under test.
const COHORT = [
  ['openai', '/v1'], ['ollama', '/v1'], ['llamacpp', '/v1'],
  ['baidu-qianfan', '/v2'], ['alibaba-model-studio', ''], ['openrouter', '/api/v1'],
  ['mistral', '/v1'], ['deepseek', ''], ['cerebras', '/v1'], ['deepinfra', '/v1/openai'],
  ['minimax', '/v1'], ['siliconflow', '/v1'], ['moonshot', '/v1'], ['sarvam', '/v2'],
  ['groq', '/openai/v1'], ['together', '/v1'], ['fireworks', ''], ['xai', '/v1'],
  ['perplexity', ''], ['novita', '/openai/v1'], ['sambanova', '/v1'],
  ['huggingface', '/v1'], ['vllm', '/v1'], ['localai', '/v1'],
]
const SPECIALIZED = ['anthropic', 'gemini', 'cohere', 'azure-openai', 'vertex', 'bedrock']
const model = 'fixture-chat-model'
const answer = 'Universal fixture answer.'
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)))
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) })

test('universal Chat cohort covers exactly the 24 non-specialized Chat catalogue providers', () => {
  const expected = PROVIDERS.filter(p => (wireFor(p.wire).modality ?? 'chat') === 'chat' && !SPECIALIZED.includes(p.id)).map(p => p.id).sort()
  assert.deepEqual(COHORT.map(([id]) => id).sort(), expected)
})

for (const [id, basePath] of COHORT) {
  test(`universal HTTP: ${id} discovery, consent, completion, stream, scope and failure isolation`, async t => {
    const calls = [], dir = mkdtempSync(join(tmpdir(), 'ragam-universal-provider-'))
    let failInference = false
    const modelsPath = id === 'alibaba-model-studio' ? '/api/v1/models?page_no=1&page_size=100'
      : id === 'fireworks' ? '/v1/accounts/acct_fixture/models?pageSize=200'
        : id === 'xai' ? `${basePath}/language-models`
          : id === 'perplexity' ? '/v1/models'
            : `${basePath}/models${id === 'deepinfra' ? '?filter=with_meta&sort_by=maf' : id === 'siliconflow' ? '?sub_type=chat' : ''}`
    const chatPath = id === 'alibaba-model-studio' ? '/compatible-mode/v1/chat/completions'
      : id === 'fireworks' ? '/inference/v1/chat/completions'
        : id === 'xai' ? `${basePath}/responses`
          : id === 'perplexity' ? '/router/v1/chat/completions' : `${basePath}/chat/completions`
    const peer = createServer(async (req, res) => {
      const chunks = []; for await (const chunk of req) chunks.push(chunk)
      const raw = Buffer.concat(chunks).toString('utf8'), body = raw ? JSON.parse(raw) : null
      calls.push({ path: req.url, headers: req.headers, body })
      const json = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
      if (req.method === 'GET' && id === 'openrouter' && req.url === `${basePath}/key`) return json({ data: { usage: 0, limit: 10 } })
      if (req.method === 'GET' && req.url === modelsPath) {
        const row = { id: model, name: model, type: 'chat', status: 'active', metadata: { tags: ['chat'] }, input_modalities: ['text'], output_modalities: ['text'] }
        if (id === 'alibaba-model-studio') return json({ output: { total: 1, models: [{ model, inference_metadata: { request_modality: ['Text'], response_modality: ['Text'] } }] } })
        return json(id === 'together' ? [row] : id === 'fireworks' || id === 'xai' ? { models: [row] } : { data: [row] })
      }
      if (req.method !== 'POST' || req.url !== chatPath) return json({ error: { code: 'unexpected_fixture_path' } }, 404)
      if (failInference) return json({ error: { code: 'insufficient_quota', message: 'private vendor body must not escape' } }, 429)
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const frame = data => res.write(`data: ${JSON.stringify(data)}\n\n`)
        if (id === 'xai') {
          frame({ type: 'response.output_text.delta', delta: answer })
          frame({ type: 'response.completed', response: { model, usage: { input_tokens: 2, output_tokens: 3 } } })
        } else {
          frame({ model, choices: [{ delta: { content: answer } }] })
          frame({ model, choices: [], usage: { prompt_tokens: 2, completion_tokens: 3 } })
          res.write('data: [DONE]\n\n')
        }
        return res.end()
      }
      return json(id === 'xai' ? { model, output_text: answer, usage: { input_tokens: 2, output_tokens: 3 } }
        : { model, choices: [{ message: { role: 'assistant', content: answer } }], usage: { prompt_tokens: 2, completion_tokens: 3 } })
    })
    const peerUrl = await listen(peer)
    const app = new OnlineApp({ dataDir: dir, localSingleUser: true, trustedOrigins: [peerUrl], timeoutMs: 2000 })
    const server = app.server(), baseUrl = await listen(server)
    t.after(async () => { await close(server); await close(peer); app.close(); rmSync(dir, { recursive: true, force: true }) })
    const key = app.apiKeys.issue({ scopes: ['universal'], accountId: app.localAccountId }).secret
    const limited = app.apiKeys.issue({ scopes: ['model.read'], accountId: app.localAccountId }).secret
    const request = async (method, path, body, token = null) => {
      const response = await fetch(baseUrl + path, { method, headers: { 'x-aetheris-request': '1', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
      const raw = await response.text(); let data
      try { data = JSON.parse(raw) } catch { data = raw }
      return { status: response.status, data }
    }
    const saved = await request('PUT', `/api/providers/${id}`, { baseUrl: peerUrl + basePath, apiKey: 'synthetic-universal-fixture', ...(id === 'fireworks' ? { options: { accountId: 'acct_fixture' } } : {}) })
    assert.equal(saved.status, 200, JSON.stringify(saved.data))
    assert.equal(calls.length, 0, 'saving never makes an implicit provider call')
    const tested = await request('POST', `/api/providers/${id}/test`, {})
    assert.equal(tested.status, 200, JSON.stringify(tested.data))
    assert.deepEqual(tested.data.models, [model])
    assert.equal(calls.at(-1).path, modelsPath)
    assert.equal((await request('PUT', '/api/models/selection', { model })).status, 200)
    const revision = (await request('GET', '/api/providers')).data.revision
    const input = { prompt: 'Say hello.', model, localOnly: false, authorization: { confirmed: true, providerRevision: revision } }
    for (const prefix of ['/api/v1', '/api/aetheris/v1']) {
      input.authorization.providerRevision = (await request('GET', '/api/providers')).data.revision
      const detail = await request('GET', `${prefix}/providers/${id}`, null, key)
      assert.equal(detail.status, 200)
      assert.equal(detail.data.connection.model, model)
      const before = calls.length
      assert.equal((await request('POST', `${prefix}/chat`, input, limited)).status, 403)
      assert.equal((await request('POST', `${prefix}/chat`, { ...input, authorization: { confirmed: false } }, key)).status >= 400, true)
      assert.equal(calls.length, before, 'denied scope/consent must not contact a provider')
      const reply = await request('POST', `${prefix}/chat`, input, key)
      assert.equal(reply.status, 200, JSON.stringify(reply.data))
      assert.equal(reply.data.text, answer)
      assert.equal(reply.data.providerModel, model)
      assert.equal(calls.at(-1).path, chatPath)
      assert.equal(calls.at(-1).body.model, model)
      assert.equal(calls.at(-1).headers[id === 'sarvam' ? 'api-subscription-key' : 'authorization'], id === 'sarvam' ? 'synthetic-universal-fixture' : 'Bearer synthetic-universal-fixture')
      input.authorization.providerRevision = (await request('GET', '/api/providers')).data.revision
      const stream = await request('POST', `${prefix}/chat/stream`, input, key)
      assert.equal(stream.status, 200, JSON.stringify(stream.data))
      assert.match(stream.data, /Universal fixture answer/)
      assert.match(stream.data, /event: done/)
      assert.equal(calls.at(-1).body.stream, true)
      assert.equal(JSON.stringify(detail.data).includes('synthetic-universal-fixture'), false)
    }
    input.authorization.providerRevision = (await request('GET', '/api/providers')).data.revision
    failInference = true
    const before = calls.length
    const failed = await request('POST', '/api/v1/chat', input, key)
    assert.equal(failed.status, 502, JSON.stringify(failed.data))
    assert.equal(failed.data.error, 'provider_quota_exhausted')
    assert.equal(JSON.stringify(failed.data).includes('private vendor body'), false)
    assert.equal(calls.length, before + 1, 'no retry or cross-provider/model fallback after quota failure')
  })
}
