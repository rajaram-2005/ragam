import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { chatFailureAdvice, chatReviewMatches } from '../src/chat-workflow.js'

const web = fileURLToPath(new URL('..', import.meta.url))
const out = resolve(web, 'node_modules/.cache/ragam-chat-workflow')
mkdirSync(out, { recursive: true })
const bundle = await rolldown({ input: resolve(web, 'src/areas/ChatArea.jsx'), external: ['react', 'react-dom'], onwarn() {} })
const { output } = await bundle.generate({ format: 'esm', inlineDynamicImports: true })
writeFileSync(resolve(out, 'chat.mjs'), "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);\n" + output[0].code)
await bundle.close()
const { default: ChatArea } = await import(pathToFileURL(resolve(out, 'chat.mjs')).href)

const provider = { kind: 'openai', name: 'Fixture provider', baseUrl: 'https://provider.example.test/v1', revision: 4, configured: true, selectedModel: 'exact-model', models: ['exact-model'], chatInputKinds: [] }
const event = () => ({ preventDefault() {} })
const textOf = node => typeof node === 'string' ? node : (node?.children ?? []).map(textOf).join(' ')

async function fixture(t, respond) {
  const oldFetch = globalThis.fetch
  const oldWindow = globalThis.window
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  const calls = []
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init })
    if (path === '/api/chat/stream') return respond(init)
    const payload = init?.method === 'POST' && path === '/api/history/sessions' ? { id: 'fixture-session' }
      : { id: 'fixture-session', styles: [], preference: {}, documents: [], sessions: [], skills: [], tools: [], memories: [], candidates: [] }
    return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } })
  }
  let renderer
  const props = { provider, readiness: { localRuntime: true }, account: { role: 'owner' } }
  await act(async () => { renderer = TestRenderer.create(React.createElement(ChatArea, props)) })
  t.after(async () => {
    await act(async () => renderer.unmount())
    globalThis.fetch = oldFetch; globalThis.window = oldWindow
  })
  const input = () => renderer.root.findByProps({ 'aria-label': 'Message your selected model' })
  const review = () => renderer.root.findByProps({ 'aria-label': 'Review this Chat transfer' }).findByType('input')
  const send = () => renderer.root.findAllByType('button').find(node => textOf(node) === 'Send')
  const form = () => renderer.root.findAllByType('form').find(node => node.findAllByProps({ 'aria-label': 'Message your selected model' }).length)
  return { renderer, input, review, send, form, calls, props }
}

test('Chat approvals bind every reviewed field without storing or transmitting tokens', () => {
  const review = { provider: 'a', revision: 1, model: 'm', prompt: 'draft', attachments: [], messages: [], useMemory: false }
  assert.equal(chatReviewMatches(null, review), false)
  assert.equal(chatReviewMatches({ ...review }, review), true)
  for (const [key, value] of Object.entries(review)) {
    const changed = { ...review, [key]: typeof value === 'string' ? value + 'changed' : typeof value === 'number' ? value + 1 : typeof value === 'boolean' ? !value : [] }
    assert.equal(chatReviewMatches(review, changed), false, key)
  }
  assert.equal(chatReviewMatches({ ...review, extra: true }, review), false)
})

test('Chat recovery is bounded, preserves drafts and never echoes vendor error data', () => {
  for (const code of ['provider_changed', 'model_unavailable', 'credential_expired', 'quota_exceeded', 'rate_limit', 'stream_invalid', 'unknown']) {
    const advice = chatFailureAdvice({ code, message: 'PRIVATE_VENDOR_PAYLOAD' })
    assert.match(advice.message, /draft.*partial output.*retained/)
    assert.match(advice.recovery, /No automatic retry or fallback/)
    assert.doesNotMatch(JSON.stringify(advice), /PRIVATE_VENDOR_PAYLOAD/)
  }
  assert.match(chatFailureAdvice(null, { stopped: true }).recovery, /processed or billed/)
  assert.match(chatFailureAdvice(new TypeError('PRIVATE')).recovery, /incomplete or unreadable/)
})

test('mounted Chat requires fresh approval and sends only once; IME Enter never submits', async t => {
  const f = await fixture(t, () => new Response('event: done\ndata: {"text":"complete","modelId":"exact-model"}\n\n', { headers: { 'content-type': 'text/event-stream' } }))
  await act(async () => f.input().props.onChange({ target: { value: 'first draft' } }))
  assert.equal(f.send().props.disabled, true)
  await act(async () => f.form().props.onSubmit(event()))
  assert.equal(f.calls.filter(call => call.path === '/api/chat/stream').length, 0)
  await act(async () => f.review().props.onChange({ target: { checked: true } }))
  assert.equal(Boolean(f.send().props.disabled), false)
  await act(async () => f.input().props.onChange({ target: { value: 'edited draft' } }))
  assert.equal(f.review().props.checked, false)
  await act(async () => f.input().props.onChange({ target: { value: 'first draft' } }))
  assert.equal(f.review().props.checked, false, 'reverting an edit must not revive consumed consent')
  await act(async () => f.input().props.onChange({ target: { value: 'edited draft' } }))
  await act(async () => f.review().props.onChange({ target: { checked: true } }))
  await act(async () => f.input().props.onKeyDown({ ...event(), key: 'Enter', nativeEvent: { isComposing: true } }))
  assert.equal(f.calls.filter(call => call.path === '/api/chat/stream').length, 0)
  await act(async () => { const handler = f.form().props.onSubmit; await Promise.all([handler(event()), handler(event())]) })
  const requests = f.calls.filter(call => call.path === '/api/chat/stream')
  assert.equal(requests.length, 1)
  const body = JSON.parse(requests[0].init.body)
  assert.equal(body.messages.at(-1).content, 'edited draft')
  assert.equal(body.model, 'exact-model')
  assert.equal(body.authorization.providerRevision, 4)
  assert.equal(f.input().props.value, '')
  assert.equal(f.review().props.checked, false)
  assert.match(textOf(f.renderer.toJSON()), /Response completed/)
})

test('mounted Chat invalidates approval when provider revision or context changes', async t => {
  const f = await fixture(t, () => { assert.fail('reviewing must not invoke a provider') })
  await act(async () => f.input().props.onChange({ target: { value: 'draft' } }))
  await act(async () => f.review().props.onChange({ target: { checked: true } }))
  let releaseFile, pendingRead
  const delayedFile = { name: 'slow-reference.txt', size: 24, text: () => new Promise(resolve => { releaseFile = resolve }) }
  const attach = () => f.renderer.root.findByProps({ 'aria-label': 'Attach files to this message' })
  await act(async () => { pendingRead = attach().props.onChange({ target: { files: [delayedFile], value: 'slow-reference.txt' } }) })
  assert.equal(f.review().props.checked, false, 'selecting a file invalidates approval before asynchronous extraction')
  assert.equal(f.send().props.disabled, true, 'a request cannot silently omit a file still being read')
  await act(async () => f.review().props.onChange({ target: { checked: true } }))
  await act(async () => f.form().props.onSubmit(event()))
  assert.equal(f.calls.filter(call => call.path === '/api/chat/stream').length, 0)
  const reset = f.renderer.root.findAllByType('button').find(node => textOf(node) === 'New conversation')
  await act(async () => reset.props.onClick())
  await act(async () => { releaseFile('late reference contents'); await pendingRead })
  assert.equal(f.renderer.root.findAllByProps({ 'aria-label': 'Attached files' }).length, 0, 'late file reads must not resurrect in a new conversation')
  await act(async () => f.input().props.onChange({ target: { value: 'draft' } }))
  await act(async () => f.review().props.onChange({ target: { checked: true } }))
  await act(async () => f.renderer.update(React.createElement(ChatArea, { ...f.props, provider: { ...provider, revision: 5 } })))
  assert.equal(f.review().props.checked, false)
  await act(async () => f.review().props.onChange({ target: { checked: true } }))
  const knowledge = f.renderer.root.findAllByType('label').find(node => textOf(node).includes('Send matching file excerpts'))
  await act(async () => knowledge.findByType('input').props.onChange({ target: { checked: true } }))
  assert.equal(f.review().props.checked, false)
  assert.equal(f.calls.filter(call => call.path === '/api/chat/stream').length, 0)
})

test('mounted Chat stop retains partial output and draft; restoring never resends', async t => {
  let bodyController
  const f = await fixture(t, () => new Response(new ReadableStream({ start(c) { bodyController = c; c.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"partial fixture"}\n\n')) } }), { headers: { 'content-type': 'text/event-stream' } }))
  await act(async () => f.input().props.onChange({ target: { value: 'keep my draft' } }))
  await act(async () => f.review().props.onChange({ target: { checked: true } }))
  let pending
  await act(async () => { pending = f.form().props.onSubmit(event()); await new Promise(resolve => setImmediate(resolve)) })
  assert.ok(bodyController)
  assert.match(textOf(f.renderer.toJSON()), /partial fixture/)
  const stop = f.renderer.root.findAllByType('button').find(node => textOf(node) === 'Stop generation')
  await act(async () => { stop.props.onClick(); await pending })
  assert.equal(f.input().props.value, 'keep my draft')
  assert.equal(f.review().props.checked, false)
  assert.match(textOf(f.renderer.toJSON()), /processed or billed/)
  const restore = f.renderer.root.findAllByType('button').find(node => textOf(node) === 'Restore draft')
  await act(async () => restore.props.onClick())
  assert.match(textOf(f.renderer.toJSON()), /partial fixture/)
  assert.equal(f.calls.filter(call => call.path === '/api/chat/stream').length, 1)
  assert.equal(f.review().props.checked, false)
})

test('mounted Chat interrupted responses retain drafts and require reviewed manual resubmission', async t => {
  let requests = 0
  const f = await fixture(t, () => new Response(++requests === 1
    ? 'event: delta\ndata: {"text":"incomplete fixture"}\n\n'
    : 'event: done\ndata: {"text":"completed fixture","modelId":"exact-model"}\n\n', { headers: { 'content-type': 'text/event-stream' } }))
  await act(async () => f.input().props.onChange({ target: { value: 'retain draft' } }))
  await act(async () => f.review().props.onChange({ target: { checked: true } }))
  await act(async () => f.form().props.onSubmit(event()))
  assert.equal(f.input().props.value, 'retain draft')
  assert.equal(f.review().props.checked, false)
  assert.match(textOf(f.renderer.toJSON()), /incomplete fixture/)
  assert.match(textOf(f.renderer.toJSON()), /No automatic retry or fallback/)
  assert.equal(requests, 1)
  await act(async () => f.review().props.onChange({ target: { checked: true } }))
  await act(async () => f.form().props.onSubmit(event()))
  assert.equal(requests, 2)
  const sent = JSON.parse(f.calls.filter(call => call.path === '/api/chat/stream')[1].init.body)
  assert.deepEqual(sent.messages, [{ role: 'user', content: 'retain draft' }], 'failed and partial turns must not become provider context')
  assert.match(textOf(f.renderer.toJSON()), /incomplete fixture/)
  assert.match(textOf(f.renderer.toJSON()), /completed fixture/)
  assert.equal(f.input().props.value, '')
})
