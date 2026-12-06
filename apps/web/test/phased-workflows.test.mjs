import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { rolldown } from 'rolldown'
import { parseDraftPaise, formatDraftInr } from '../src/billing-input.js'
import { ingestDocument } from '../src/documents.js'
import { createLocalSpeech, localSpeechVoices } from '../src/local-speech.js'

const web = fileURLToPath(new URL('..', import.meta.url))
const out = resolve(web, 'node_modules/.cache/ragam-phases')
mkdirSync(out, { recursive: true })
writeFileSync(resolve(out, 'entry.jsx'), `export { default as ImageArea } from '${resolve(web, 'src/areas/ImageArea.jsx')}'; export { default as VideoArea } from '${resolve(web, 'src/areas/VideoArea.jsx')}'; export { default as LocalReadAloud } from '${resolve(web, 'src/components/LocalReadAloud.jsx')}'; export { MemoryPanel } from '${resolve(web, 'src/components/ContextPanels.jsx')}'; export { default as ChatToolRunner } from '${resolve(web, 'src/components/ChatToolRunner.jsx')}'; export { default as BillingSettings } from '${resolve(web, 'src/components/BillingSettings.jsx')}'; export { default as DocumentsPanel } from '${resolve(web, 'src/components/DocumentsPanel.jsx')}';`)
const bundle = await rolldown({ input: resolve(out, 'entry.jsx'), external: ['react', 'react-dom'], onwarn() {}, plugins: [{ name: 'isolate-visual-editors', load(id) { if (/\/(Viewport3D|LayersPanel|Timeline)\.jsx$/.test(id)) return 'function Editor(){return null}; export const LayersPanel=Editor; export const Timeline=Editor; export const Viewport3D=Editor;' } }] })
const { output } = await bundle.generate({ format: 'esm', inlineDynamicImports: true })
writeFileSync(resolve(out, 'components.mjs'), "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);\n" + output[0].code)
await bundle.close()
const components = await import(pathToFileURL(resolve(out, 'components.mjs')).href)
const textOf = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join(' ') : (node?.children ?? []).map(textOf).join(' ')

async function mount(t, name, props, respond = () => ({})) {
  const original = globalThis.fetch, calls = []
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init })
    return new Response(JSON.stringify(await respond(path, init)), { headers: { 'content-type': 'application/json' } })
  }
  let renderer
  await act(async () => { renderer = TestRenderer.create(React.createElement(components[name], props)) })
  t.after(async () => { await act(async () => renderer.unmount()); globalThis.fetch = original })
  return { renderer, calls, update: next => act(async () => renderer.update(React.createElement(components[name], next))) }
}
const imageProps = { provider: { revision: 2, connections: [{ id: 'image-peer', modality: 'image', configured: true, label: 'Image peer', models: ['exact-image'] }] }, readiness: { media: { image: { connectionId: 'image-peer', models: ['klyvaron-lite-image'] } } } }

test('Image requires an exact model and renewed approval for each request, with no route fallback', async t => {
  const f = await mount(t, 'ImageArea', imageProps, path => path === '/api/image/generate' ? { id: 'fixture-job', state: 'failed' } : { jobs: [] })
  const model = () => f.renderer.root.findByProps({ 'aria-label': 'Model' })
  const prompt = () => f.renderer.root.findAllByType('textarea')[0]
  const approval = () => f.renderer.root.findAllByType('input').find(node => node.props.type === 'checkbox')
  const generate = () => f.renderer.root.findAllByType('button').find(node => textOf(node) === 'Generate image')
  assert.equal(model().props.value, '')
  await act(async () => model().props.onChange({ target: { value: 'exact-image' } }))
  await act(async () => prompt().props.onChange({ target: { value: 'a tree', selectionStart: 6 } }))
  await act(async () => approval().props.onChange({ target: { checked: true } }))
  await act(async () => prompt().props.onChange({ target: { value: 'a house', selectionStart: 7 } }))
  assert.equal(approval().props.checked, false)
  await act(async () => generate().props.onClick())
  assert.equal(f.calls.filter(call => call.path === '/api/image/generate').length, 0)
  await act(async () => approval().props.onChange({ target: { checked: true } }))
  await act(async () => { const click = generate().props.onClick; await Promise.all([click(), click()]) })
  const sent = f.calls.filter(call => call.path === '/api/image/generate')
  assert.equal(sent.length, 1)
  assert.equal(JSON.parse(sent[0].init.body).authorization.providerRevision, 2)
  assert.equal(approval().props.checked, false)
  await f.update({ ...imageProps, provider: { revision: 3, connections: [] }, readiness: { media: { image: { connectionId: 'klyvaron-native', models: ['klyvaron-lite-image'] } } } })
  assert.match(textOf(f.renderer.toJSON()), /No image provider is configured/)
  assert.equal(f.renderer.root.findByProps({ 'aria-label': 'Image generation route' }).props.value, 'image-peer')
  assert.equal(f.renderer.root.findAllByProps({ 'aria-label': 'Model' }).length, 0)
})


test('Video binds storyboard approval to edits and refuses disappeared routes', async t => {
  const props = { provider: { revision: 3, connections: [{ id: 'video-peer', modality: 'video', configured: true, label: 'Video peer', models: ['exact-video'] }] }, readiness: { media: { video: { connectionId: 'video-peer', models: ['klyvaron-lite-video'] } } } }
  const f = await mount(t, 'VideoArea', props, path => path === '/api/video/generate' ? { id: 'fixture-video', state: 'failed' } : { jobs: [] })
  const model = () => f.renderer.root.findByProps({ 'aria-label': 'Model' })
  const approval = () => f.renderer.root.findAllByType('input').find(node => node.props.type === 'checkbox')
  assert.equal(model().props.value, '')
  await act(async () => model().props.onChange({ target: { value: 'exact-video' } }))
  await act(async () => f.renderer.root.findByProps({ 'aria-label': 'Prompt' }).props.onChange({ target: { value: 'coast', selectionStart: 5 } }))
  await act(async () => approval().props.onChange({ target: { checked: true } }))
  const shot = f.renderer.root.findAllByType('input').find(node => node.props.placeholder === 'Describe this shot…')
  await act(async () => shot.props.onChange({ target: { value: 'changed storyboard' } }))
  assert.equal(approval().props.checked, false)
  await act(async () => approval().props.onChange({ target: { checked: true } }))
  const button = f.renderer.root.findAllByType('button').find(node => textOf(node) === 'Generate video')
  await act(async () => { await Promise.all([button.props.onClick(), button.props.onClick()]) })
  assert.equal(f.calls.filter(call => call.path === '/api/video/generate').length, 1)
  assert.equal(approval().props.checked, false)
  await f.update({ ...props, provider: { revision: 4, connections: [] }, readiness: { media: { video: { connectionId: 'klyvaron-native', models: ['klyvaron-lite-video'] } } } })
  assert.match(textOf(f.renderer.toJSON()), /No video provider is configured/)
  assert.equal(f.renderer.root.findByProps({ 'aria-label': 'Video generation route' }).props.value, 'video-peer')
})


test('local read-aloud refuses remote, missing and oversized requests without default fallback', () => {
  const local = { localService: true, voiceURI: 'local-1', name: 'Local', lang: 'ta-IN' }
  const remote = { localService: false, voiceURI: 'remote-1', name: 'Remote', lang: 'en' }
  let voices = [local, remote], played = [], cancelled = 0
  const synth = { getVoices: () => voices, speak: utterance => played.push(utterance), cancel: () => cancelled++ }
  const engine = createLocalSpeech(synth, class { constructor(text) { this.text = text } })
  assert.deepEqual(localSpeechVoices(voices), [local])
  assert.throws(() => engine.start('hello', 'remote-1'), /missing or ambiguous/)
  assert.throws(() => engine.start('x'.repeat(12001), 'local-1'), /at most/)
  engine.start('வணக்கம்', 'local-1')
  assert.equal(played[0].voice, local)
  assert.equal(played[0].lang, 'ta-IN')
  assert.throws(() => engine.start('duplicate', 'local-1'), /already active/)
  engine.stop(); assert.equal(cancelled, 1)
  voices = [remote]
  assert.throws(() => engine.start('hello', 'local-1'), /missing or ambiguous/)
  assert.equal(played.length, 1)
})

test('mounted local read-aloud is explicit, stops on text changes and cleans up on unmount', async t => {
  const oldSynth = globalThis.speechSynthesis, oldUtterance = globalThis.SpeechSynthesisUtterance
  const played = []; let cancelled = 0
  globalThis.speechSynthesis = { getVoices: () => [{ localService: true, voiceURI: 'local', name: 'Local', lang: 'en' }], speak: utterance => played.push(utterance), cancel: () => cancelled++, addEventListener() {}, removeEventListener() {} }
  globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } }
  t.after(() => { globalThis.speechSynthesis = oldSynth; globalThis.SpeechSynthesisUtterance = oldUtterance })
  const f = await mount(t, 'LocalReadAloud', { text: 'reply' })
  assert.equal(played.length, 0)
  const select = () => f.renderer.root.findByProps({ 'aria-label': 'Local read-aloud voice' })
  await act(async () => select().props.onChange({ target: { value: 'local' } }))
  await act(async () => f.renderer.root.findAllByType('button').find(node => textOf(node) === 'Read this reply aloud').props.onClick())
  assert.equal(played[0].text, 'reply')
  await f.update({ text: 'changed reply' })
  assert.equal(cancelled, 1)
  assert.equal(played.length, 1)
})


test('document ingestion works with web bytes when the Node Buffer global is absent', () => {
  const old = globalThis.Buffer
  try {
    globalThis.Buffer = undefined
    const bytes = new TextEncoder().encode('# Heading\nReference text')
    const doc = ingestDocument({ buffer: bytes.buffer, filename: 'brief.md' })
    assert.equal(doc.support, 'full')
    assert.match(doc.text, /Reference text/)
    assert.equal(bytes[0], 35, 'input bytes remain unmodified')
  } finally { globalThis.Buffer = old }
})

test('Memory wipe requires fresh explicit confirmation and blocks duplicate mutations', async t => {
  const f = await mount(t, 'MemoryPanel', {}, () => ({ memories: [{ id: 'm1', text: 'fixture memory', kind: 'fact', dataClass: 'internal' }], candidates: [], deletedMemories: 1 }))
  const wipe = () => f.renderer.root.findAllByType('button').find(node => textOf(node).trim() === 'Delete everything')
  assert.equal(wipe().props.disabled, true)
  await act(async () => wipe().props.onClick())
  assert.equal(f.calls.filter(call => call.init?.method === 'DELETE').length, 0)
  const confirmation = f.renderer.root.findAllByType('label').find(node => textOf(node).includes('deletes all local memories')).findByType('input')
  await act(async () => confirmation.props.onChange({ target: { checked: true } }))
  await act(async () => { const click = wipe().props.onClick; await Promise.all([click(), click()]) })
  assert.equal(f.calls.filter(call => call.init?.method === 'DELETE').length, 1)
  assert.equal(wipe().props.disabled, true)
})


test('MCP gate is bound to reviewed arguments and a tool runs only once with correct provenance', async t => {
  let added = ''
  const f = await mount(t, 'ChatToolRunner', { onAddResult: value => { added = value } }, path => path.startsWith('/api/mcp/tools') ? { tools: [{ serverId: 'fixture-peer', name: 'lookup', risk: 'external', inputSchema: { type: 'object' } }] } : path === '/api/mcp/preflight' ? { allowed: true } : { text: 'untrusted fixture result' })
  const button = label => f.renderer.root.findAllByType('button').find(node => textOf(node) === label)
  const approve = () => f.renderer.root.findAllByType('label').find(node => textOf(node).includes('I approve sending')).findByType('input')
  assert.equal(button('Run tool').props.disabled, true)
  await act(async () => approve().props.onChange({ target: { checked: true } }))
  await act(async () => button('Check permission gate').props.onClick())
  await act(async () => f.renderer.root.findByType('textarea').props.onChange({ target: { value: '{"query":"changed"}' } }))
  assert.equal(button('Run tool').props.disabled, true)
  assert.equal(approve().props.checked, false)
  await act(async () => approve().props.onChange({ target: { checked: true } }))
  await act(async () => button('Check permission gate').props.onClick())
  await act(async () => { const click = button('Run tool').props.onClick; await Promise.all([click(), click()]) })
  assert.equal(f.calls.filter(call => call.path === '/api/mcp/call').length, 1)
  assert.equal(added, '')
  await act(async () => button('Add result to chat draft').props.onClick())
  assert.match(added, /fixture-peer \/ lookup/)
  assert.match(added, /untrusted data/)
  assert.equal(button('Run tool').props.disabled, true)
})


test('billing inputs preserve exact integer paise and never treat blank values as zero', () => {
  for (const value of ['', ' ', '0.1', '-1', '1e2', '100000001', 'NaN', 'Infinity', '01']) assert.throws(() => parseDraftPaise(value))
  assert.equal(parseDraftPaise('0'), 0)
  assert.equal(parseDraftPaise('100000000'), 100000000)
  assert.equal(formatDraftInr('123456789012345678901'), 'INR 1234567890123456789.01')
  assert.equal(formatDraftInr('0.5'), 'INR amount unavailable')
})

test('billing refuses missing prices and duplicate saves while remaining non-payable', async t => {
  const config = { revision: 3, rates: [], customers: [] }
  const f = await mount(t, 'BillingSettings', { account: { id: 'local-owner', role: 'owner' }, connections: [{ id: 'peer', models: ['exact'] }] }, path => path.includes('/billing/config') ? config : path.includes('/billing/provider-costs') ? { events: 0, unknownCostEvents: 0, reportedCosts: [] } : path.includes('/billing/statement') ? { totalPaise: '0', events: 0, unratedEvents: 0, items: [], creditLimitPaise: null } : {})
  const labels = () => f.renderer.root.findAllByType('label')
  const field = label => labels().find(node => textOf(node).includes(label))
  await act(async () => field('Saved provider connection').findByType('select').props.onChange({ target: { value: 'peer' } }))
  await act(async () => field('Exact discovered model').findByType('select').props.onChange({ target: { value: 'exact' } }))
  const form = () => f.renderer.root.findAllByType('form').find(node => node.findAllByType('select').length === 2)
  await act(async () => form().props.onSubmit({ preventDefault() {} }))
  assert.equal(f.calls.filter(call => call.init?.method === 'PUT').length, 0)
  await act(async () => field('Input paise per million').findByType('input').props.onChange({ target: { value: '100' } }))
  await act(async () => field('Output paise per million').findByType('input').props.onChange({ target: { value: '200' } }))
  await act(async () => { const submit = form().props.onSubmit; submit({ preventDefault() {} }); submit({ preventDefault() {} }); await new Promise(resolve => setImmediate(resolve)) })
  const writes = f.calls.filter(call => call.init?.method === 'PUT')
  assert.equal(writes.length, 1)
  assert.equal(JSON.parse(writes[0].init.body).expectedRevision, 3)
  assert.match(textOf(f.renderer.toJSON()), /non-payable drafts/)
  assert.equal(f.renderer.root.findAllByType('a').filter(node => /wa.me/.test(node.props.href)).length, 0)
})


test('Image cancellation is explicit, idempotent in flight and never shows partial artifacts', async t => {
  const f = await mount(t, 'ImageArea', imageProps, path => path === '/api/image/jobs' ? { jobs: [{ id: 'pending-job', state: 'running' }] } : path === '/api/image/jobs/pending-job' ? { id: 'pending-job', state: 'cancelled' } : {})
  const button = f.renderer.root.findAllByType('button').find(node => textOf(node) === 'Cancel image job')
  await act(async () => { await Promise.all([button.props.onClick(), button.props.onClick()]) })
  assert.equal(f.calls.filter(call => call.path === '/api/media/jobs/pending-job/cancel').length, 1)
  assert.equal(f.calls.filter(call => call.path === '/api/image/generate').length, 0)
  assert.equal(f.renderer.root.findAllByType('img').length, 0)
  assert.match(textOf(f.renderer.toJSON()), /not a refund guarantee/)
})

test('Documents bounds files before reading and keeps same-name uploads distinct without transfers', async t => {
  const oldReader = globalThis.FileReader
  let reads = 0, published = []
  globalThis.FileReader = class {
    readAsArrayBuffer(file) { reads++; this.result = new TextEncoder().encode(file.text).buffer; queueMicrotask(() => this.onload()) }
    abort() { this.onabort?.() }
  }
  t.after(() => { globalThis.FileReader = oldReader })
  const f = await mount(t, 'DocumentsPanel', { docs: [], onDocsChange: docs => { published = docs } })
  const input = () => f.renderer.root.findByType('input')
  await act(async () => { input().props.onChange({ target: { files: [{ name: 'too-big.txt', size: 11 * 1024 * 1024 }], value: 'x' } }); await new Promise(resolve => setImmediate(resolve)) })
  assert.equal(reads, 0)
  assert.match(textOf(f.renderer.toJSON()), /No files were read/)
  const files = [{ name: 'same.txt', size: 3, type: 'text/plain', text: 'one' }, { name: 'same.txt', size: 3, type: 'text/plain', text: 'two' }]
  await act(async () => { input().props.onChange({ target: { files, value: 'x' } }); await new Promise(resolve => setImmediate(resolve)) })
  assert.equal(published.length, 2)
  assert.notEqual(published[0].id, published[1].id)
  assert.deepEqual(published.map(doc => doc.text), ['one', 'two'])
  assert.equal(f.calls.length, 0, 'local ingestion must not transfer files or start a provider job')
})
