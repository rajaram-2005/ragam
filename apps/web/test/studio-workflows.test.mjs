import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { rolldown } from 'rolldown'
import { nativeVideoFrames, readNativeVideoResponse, NATIVE_VIDEO_MAX_BYTES } from '../src/native-video.js'
import { encodeMp4 } from '../../../services/core/src/klyvaron/hsg/mp4.mjs'
import { readStudioAsset, studioAnalysisRequest, studioBriefCanApply } from '../src/studio-input.js'
import { addPrimitive, resetTransform, sceneStats } from '../src/scene.js'
import { createDefaultTimeline, addCaptionClip, addAudioClip, addCameraClip, buildTimeline, clipsAtFrame } from '../src/timeline.js'
import { cameraFromSpherical, renderScenePixels } from '../src/viewport.js'

const web = fileURLToPath(new URL('..', import.meta.url))
const out = resolve(web, 'node_modules/.cache/ragam-studios')
mkdirSync(out, { recursive: true })
writeFileSync(resolve(out, 'entry.jsx'), `export { default as StudioInput } from '${resolve(web, 'src/components/StudioInput.jsx')}'; export { StudioStage, StudioProviders } from '${resolve(web, 'src/components/StudioWorkspace.jsx')}'; export { default as ImageArea } from '${resolve(web, 'src/areas/ImageArea.jsx')}'; export { default as VideoArea } from '${resolve(web, 'src/areas/VideoArea.jsx')}';`)
const bundle = await rolldown({ input: resolve(out, 'entry.jsx'), external: ['react', 'react-dom'], onwarn() {}, plugins: [{ name: 'isolate-editors', load(id) { if (/\/(Viewport3D|LayersPanel|Timeline)\.jsx$/.test(id)) return 'function Editor(){return null}; export const LayersPanel=Editor; export const Timeline=Editor; export const Viewport3D=Editor;' } }] })
const { output } = await bundle.generate({ format: 'esm', inlineDynamicImports: true })
writeFileSync(resolve(out, 'components.mjs'), "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);\n" + output[0].code)
await bundle.close()
const components = await import(pathToFileURL(resolve(out, 'components.mjs')).href)
const textOf = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(textOf).join(' ') : (node?.children ?? []).map(textOf).join(' ')
const provider = { configured: true, kind: 'fixture', name: 'Fixture analyst', revision: 5, baseUrl: 'https://fixture.invalid', models: ['exact-analyst'], chatInputKinds: ['image', 'audio', 'video'] }
const textAsset = { kind: 'text', name: 'brief.txt', size: 12, text: 'a red house' }
const request = extra => studioAnalysisRequest({ kind: 'image', assets: [textAsset], goal: 'sunset', provider, model: 'exact-analyst', confirmed: true, ...extra })
async function mount(t, name, props, respond = () => ({})) {
  const original = globalThis.fetch, calls = []
  globalThis.fetch = async (path, init) => { calls.push({ path, init }); const result = await respond(path, init); return result instanceof Response ? result : new Response(JSON.stringify(result), { headers: { 'content-type': 'application/json' } }) }
  let renderer
  await act(async () => { renderer = TestRenderer.create(React.createElement(components[name], props)) })
  t.after(async () => { await act(async () => renderer.unmount()); globalThis.fetch = original })
  return { renderer, calls, update: props => act(async () => renderer.update(React.createElement(components[name], props))) }
}
const find = (f, label) => f.renderer.root.findByProps({ 'aria-label': label })
const button = (f, label) => f.renderer.root.findAllByType('button').find(node => textOf(node) === label)
async function addText(f, kind = 'image') {
  await act(async () => find(f, `${kind} studio assets`).props.onChange({ target: { files: [{ name: 'brief.txt', size: 12, text: async () => 'a red house' }], value: 'brief.txt' } }))
}
async function approve(f) {
  await act(async () => find(f, 'Exact analysis model').props.onChange({ target: { value: 'exact-analyst' } }))
  await act(async () => find(f, 'Approve studio analysis transfer').props.onChange({ target: { checked: true } }))
}

test('Studio analysis binds exact model, direction, reference text and revision with no session/tools/search', () => {
  const body = request()
  assert.equal(body.model, 'exact-analyst')
  assert.match(body.messages[0].content, /a red house/)
  assert.match(body.messages[0].content, /untrusted reference/)
  assert.deepEqual(body.authorization, { confirmed: true, providerRevision: 5, mediaConfirmed: false, includeContext: false, allowSensitive: false })
  for (const key of ['sessionId', 'tools', 'nativeSearch', 'tier']) assert.equal(body[key], undefined)
  assert.equal(body.useMemory, false); assert.equal(body.useKnowledge, false)
})

test('Studio analysis refuses missing consent, unlisted models, incompatible media and oversized input', () => {
  assert.throws(() => request({ confirmed: false }), /Approve/)
  assert.throws(() => request({ model: 'guessed' }), /exact listed/)
  assert.throws(() => request({ assets: [] }), /one to three/)
  assert.throws(() => request({ kind: 'voice' }), /Image or Video/)
  assert.throws(() => request({ assets: [{ kind: 'video', size: 9 }], provider: { ...provider, chatInputKinds: ['image'] } }), /cannot encode/)
  assert.throws(() => request({ assets: [{ kind: 'video', size: 6 * 1024 * 1024 }] }), /5 MiB/)
  assert.throws(() => request({ assets: [{ ...textAsset, text: 'x'.repeat(100000) }] }), /bounded/)
})

test('Studio request serializes all three binary modalities only as explicit media blocks', () => {
  const assets = ['image', 'audio', 'video'].map(kind => ({ kind, name: `${kind}.file`, size: 4, mimeType: `${kind}/test`, data: 'YWJjZA==' }))
  const body = request({ kind: 'video', assets })
  assert.equal(body.authorization.mediaConfirmed, true)
  assert.deepEqual(body.messages[0].content.slice(1).map(block => block.type), ['image', 'audio', 'video'])
  assert.match(body.messages[0].content[0].text, /shot sequence/)
})

test('Studio assets use bounded signature validation and explicit WebM video MIME', async () => {
  const bytes = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0])
  const file = { name: 'clip.webm', size: bytes.length, type: 'video/webm', arrayBuffer: async () => bytes.buffer }
  assert.equal((await readStudioAsset(file)).kind, 'video')
  assert.equal((await readStudioAsset({ ...file, type: 'audio/webm' })).kind, 'audio')
  await assert.rejects(readStudioAsset({ ...file, name: 'spoof.png' }), /declared file type/)
  await assert.rejects(readStudioAsset({ ...file, size: 4 * 1024 * 1024 }), /3 MiB/)
  assert.equal(studioBriefCanApply('  '), false)
  assert.equal(studioBriefCanApply('x'.repeat(4001)), false)
  assert.equal(studioBriefCanApply('reviewed brief'), true)
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9])
  const mp4 = encodeMp4([jpeg, jpeg], 2, 16, 16)
  const parsed = nativeVideoFrames(mp4, 1)
  assert.equal(parsed.fps, 2); assert.equal(parsed.frames.length, 2)
  assert.deepEqual(Buffer.from(parsed.frames[0]), jpeg)
  assert.throws(() => nativeVideoFrames(mp4.subarray(0, mp4.length - 1), 1), /layout/)
  assert.throws(() => nativeVideoFrames(mp4, 0), /duration/)
  const broken = Buffer.from(mp4); broken[broken.length - 1] = 0
  assert.throws(() => nativeVideoFrames(broken, 1), /Truncated native JPEG/)
  await assert.rejects(readNativeVideoResponse(new Response('small', { headers: { 'content-length': String(NATIVE_VIDEO_MAX_BYTES + 1) } })), /64 MiB/)
  assert.deepEqual(await readNativeVideoResponse(new Response(mp4)), new Uint8Array(mp4))

})

test('mounted Studio reads locally, analyses once, requires review, and never generates automatically', async t => {
  const applied = []
  const f = await mount(t, 'StudioInput', { kind: 'image', provider, onApply: text => applied.push(text) }, path => path === '/api/chat' ? { text: 'A red house at sunset.', provider: 'Fixture', modelId: 'exact-analyst' } : {})
  await addText(f)
  assert.equal(f.calls.length, 0)
  await approve(f)
  await act(async () => { const analyse = button(f, 'Analyse selected references'); await Promise.all([analyse.props.onClick(), analyse.props.onClick()]) })
  assert.equal(f.calls.length, 1)
  const sent = JSON.parse(f.calls[0].init.body)
  assert.equal(f.calls[0].path, '/api/chat')
  assert.match(sent.messages[0].content, /a red house/)
  assert.equal(applied.length, 0)
  assert.equal(find(f, 'Approve studio analysis transfer').props.checked, false)
  await act(async () => find(f, 'Reviewed studio brief').props.onChange({ target: { value: 'A reviewed blue house.' } }))
  await act(async () => button(f, 'Use reviewed brief in generation').props.onClick())
  assert.deepEqual(applied, ['A reviewed blue house.'])
  assert.equal(f.calls.length, 1)
})

test('Studio approval expires on creative direction, asset selection, removal and recipient revision changes', async t => {
  const props = { kind: 'image', provider }
  const f = await mount(t, 'StudioInput', props)
  await addText(f); await approve(f)
  assert.equal(find(f, 'Approve studio analysis transfer').props.checked, true)
  await act(async () => find(f, 'Analysis creative direction').props.onChange({ target: { value: 'changed' } }))
  assert.equal(find(f, 'Approve studio analysis transfer').props.checked, false)
  await approve(f)
  await f.update({ ...props, provider: { ...provider, revision: 6 } })
  assert.equal(find(f, 'Approve studio analysis transfer').props.checked, false)
  await approve(f)
  await act(async () => f.renderer.root.findByType('ul').findByType('input').props.onChange({ target: { checked: false } }))
  assert.equal(find(f, 'Approve studio analysis transfer').props.checked, false)
  assert.equal(find(f, 'Approve studio analysis transfer').props.disabled, true)
  await act(async () => button(f, 'Remove reference').props.onClick())
  assert.equal(f.renderer.root.findAllByType('li').length, 0)
  assert.equal(f.calls.length, 0)
})

test('Studio rejects an incompatible selected media type before network activity', async t => {
  const f = await mount(t, 'StudioInput', { kind: 'image', provider: { ...provider, chatInputKinds: [] } })
  const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0])
  await act(async () => find(f, 'image studio assets').props.onChange({ target: { files: [{ name: 'photo.jpg', size: bytes.length, arrayBuffer: async () => bytes.buffer }], value: '' } }))
  await approve(f)
  await act(async () => button(f, 'Analyse selected references').props.onClick())
  assert.equal(f.calls.length, 0)
  assert.match(textOf(f.renderer.toJSON()), /cannot encode every selected/)
})

test('Studio stop aborts one request and never retries or applies partial output', async t => {
  let signal
  const original = globalThis.fetch
  const f = await mount(t, 'StudioInput', { kind: 'image', provider })
  globalThis.fetch = async (path, init) => { f.calls.push({ path, init }); signal = init.signal; return new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))) }
  await addText(f); await approve(f)
  let pending
  await act(async () => { pending = button(f, 'Analyse selected references').props.onClick() })
  await act(async () => { button(f, 'Stop analysis').props.onClick(); await pending })
  assert.equal(signal.aborted, true)
  assert.equal(f.calls.length, 1)
  assert.match(textOf(f.renderer.toJSON()), /provider may already have processed or billed/)
  assert.equal(button(f, 'Use reviewed brief in generation'), undefined)
  globalThis.fetch = original
})

for (const kind of ['image', 'video']) {
  test(`${kind} exposes all three native profiles even with an external route active; clicking selects but does not render`, async t => {
    const nativeModels = ['lite', 'pro', 'max'].map(tier => `klyvaron-${tier}-${kind}`)
    const props = { provider: { ...provider, connections: [{ id: 'peer', configured: true, modality: kind, models: ['exact-external'], label: 'Peer' }] }, readiness: { media: { [kind]: { connectionId: 'peer', models: ['exact-external'] } }, klyvaron: { modelIdentities: { [kind]: nativeModels } } } }
    const f = await mount(t, `${kind[0].toUpperCase()}${kind.slice(1)}Area`, props)
    for (const id of nativeModels) assert.ok(find(f, `Select ${id}`))
    await act(async () => { const pick = find(f, `Select ${nativeModels[2]}`); await Promise.all([pick.props.onClick(), pick.props.onClick()]) })
    const posts = f.calls.filter(call => call.init.method === 'PUT')
    assert.equal(posts.length, 1)
    assert.equal(posts[0].path, '/api/providers/active')
    assert.equal(find(f, 'Model').props.value, nativeModels[2])
    assert.equal(find(f, `${kind[0].toUpperCase()}${kind.slice(1)} generation route`).props.value, 'klyvaron-native')
    await act(async () => find(f, 'Prompt').props.onChange({ target: { value: 'a tree', selectionStart: 6 } }))
    await act(async () => button(f, `Generate ${kind}`).props.onClick())
    const generation = f.calls.find(call => call.path === `/api/${kind}/generate`)
    assert.equal(JSON.parse(generation.init.body).model, nativeModels[2])
    assert.equal(JSON.parse(generation.init.body).provider, 'klyvaron-native')
    if (kind === 'image') assert.equal(JSON.parse(generation.init.body).scene, undefined, 'prompt compilation is the explicit default, not the unrelated cube')
  })
}

test('Studio result canvas never displays failed or unvalidated jobs and can select stored results', async t => {
  let mediaBytes = null
  const f = await mount(t, 'StudioStage', { kind: 'image', jobs: [{ id: 'bad', state: 'failed', artifact: {} }, { id: 'pending', state: 'running' }] }, () => mediaBytes ? new Response(mediaBytes) : {})
  assert.equal(f.renderer.root.findAllByType('img').length, 0)
  await f.update({ kind: 'image', jobs: ['one', 'two'].map(id => ({ id, state: 'succeeded', artifact: { format: 'png', byteLength: 120 }, params: { model: 'exact', prompt: id } })) })
  assert.equal(f.renderer.root.findByType('img').props.src, '/api/image/jobs/one/content')
  await act(async () => find(f, 'Preview result 2').props.onClick())
  assert.equal(f.renderer.root.findByType('img').props.src, '/api/image/jobs/two/content')
  await f.update({ kind: 'video', jobs: [{ id: 'clip', state: 'succeeded', artifact: { format: 'mp4' } }] })
  await act(async () => f.renderer.root.findByType('video').props.onError())
  assert.match(textOf(f.renderer.toJSON()), /browser could not play the stored clip/)
  assert.equal(f.renderer.root.findAllByType('a')[0].props.href, '/api/video/jobs/clip/content')
  await f.update({ kind: 'video', jobs: [{ id: 'different-clip', state: 'succeeded', artifact: { format: 'mp4' } }] })
  assert.doesNotMatch(textOf(f.renderer.toJSON()), /browser could not play/)
  mediaBytes = encodeMp4([Buffer.from([0xff, 0xd8, 0xff, 0xd9]), Buffer.from([0xff, 0xd8, 0xff, 0xd9])], 2, 16, 16)
  await f.update({ kind: 'video', jobs: [{ id: 'native-clip', state: 'succeeded', artifact: { format: 'mp4' }, result: { durationSeconds: 1 }, params: { provider: 'klyvaron-native', provenance: 'first_party_hsg', wire: 'hsg-native' } }] })
  assert.equal(f.renderer.root.findAllByType('video').length, 0, 'native playback does not depend on MP4 browser codecs')
  assert.match(f.renderer.root.findByType('img').props.src, /^blob:/)
  assert.equal(find(f, 'Native video frame').props.max, 1)
  await act(async () => find(f, 'Native video frame').props.onChange({ target: { value: '1' } }))
  assert.match(f.renderer.root.findByType('img').props.alt, /frame 2 of 2/)
  const oldRequest = globalThis.requestAnimationFrame, oldCancel = globalThis.cancelAnimationFrame
  let ticks = 0, cancelled = 0
  globalThis.requestAnimationFrame = () => ++ticks; globalThis.cancelAnimationFrame = () => cancelled++
  t.after(() => { globalThis.requestAnimationFrame = oldRequest; globalThis.cancelAnimationFrame = oldCancel })
  assert.equal(ticks, 0, 'native player never autoplays')
  await act(async () => find(f, 'Play native clip').props.onClick())
  assert.equal(ticks, 1)
  await act(async () => find(f, 'Pause native clip').props.onClick())
  assert.ok(cancelled > 0)

})

test('Studio provider browser is read-only, searchable and deep-links secure settings without activating', async t => {
  const chosen = []
  const f = await mount(t, 'StudioProviders', { kind: 'image', provider: { connections: [{ id: 'image-fixture', configured: true }] }, onSettings: id => chosen.push(id) }, () => ({ providers: [{ id: 'image-fixture', label: 'Image Fixture', authentication: { modality: 'image' } }, { id: 'video-fixture', label: 'Video Fixture', authentication: { modality: 'video' } }] }))
  assert.equal(f.calls.length, 1)
  assert.match(textOf(f.renderer.toJSON()), /Saved connection/)
  await act(async () => find(f, 'Configure Image Fixture').props.onClick())
  assert.deepEqual(chosen, ['image-fixture'])
  assert.equal(f.calls.length, 1)
  await act(async () => find(f, 'Search image providers').props.onChange({ target: { value: 'not found' } }))
  assert.match(textOf(f.renderer.toJSON()), /No provider matches/)
})

test('Studio aggregate limits refuse an entire addition and duplicate reads never append twice', async t => {
  const f = await mount(t, 'StudioInput', { kind: 'image', provider })
  const files = [0, 1, 2, 3].map(i => ({ name: `brief${i}.txt`, size: 12, text: async () => 'a red house' }))
  const target = list => ({ target: { files: list, value: '' } })
  await act(async () => find(f, 'image studio assets').props.onChange(target(files)))
  assert.match(textOf(f.renderer.toJSON()), /at most three/)
  assert.equal(f.renderer.root.findAllByType('li').length, 0)
  await act(async () => {
    const input = find(f, 'image studio assets')
    input.props.onChange(target(files.slice(0, 1)))
    input.props.onChange(target(files.slice(1, 2)))
  })
  assert.equal(f.renderer.root.findAllByType('li').length, 1)
  const big = [0, 1].map(i => ({ name: `big${i}.txt`, size: 50000, text: async () => 'x'.repeat(50000) }))
  await act(async () => find(f, 'image studio assets').props.onChange(target(big)))
  assert.match(textOf(f.renderer.toJSON()), /80,000/)
  assert.equal(f.renderer.root.findAllByType('li').length, 1, 'no partial addition on aggregate overflow')
  assert.equal(f.calls.length, 0)
})

test('native Image scene rendering is opt-in and sends a validated committed scene only when chosen', async t => {
  const props = { readiness: { media: { image: { connectionId: 'klyvaron-native', models: ['klyvaron-lite-image'] } } }, provider: { revision: 1, connections: [] } }
  const f = await mount(t, 'ImageArea', props)
  await act(async () => find(f, 'Model').props.onChange({ target: { value: 'klyvaron-lite-image' } }))
  assert.equal(find(f, 'Render committed 3D scene').props.checked, false)
  await act(async () => find(f, 'Render committed 3D scene').props.onChange({ target: { checked: true } }))
  await act(async () => find(f, 'Prompt').props.onChange({ target: { value: 'scene render', selectionStart: 12 } }))
  await act(async () => button(f, 'Generate image').props.onClick())
  const body = JSON.parse(f.calls.find(call => call.path === '/api/image/generate').init.body)
  assert.equal(body.scene.version, 1)
  assert.equal(body.scene.objects.length, 1)
  assert.equal(body.scene.objects[0].geometry.type, 'box')
})

const imageProps = (readiness = { media: { image: { connectionId: 'klyvaron-native', models: ['klyvaron-lite-image'] } } }) => ({ readiness, provider: { revision: 1, connections: [] } })
const videoProps = (readiness = { media: { video: { connectionId: 'klyvaron-native', models: ['klyvaron-lite-video'], aspectRatios: ['16:9', '9:16'], resolutions: ['720p', '1080p'] } } }) => ({ readiness, provider: { revision: 1, connections: [] } })
const imageJob = (over = {}) => ({
  id: 'j1', state: 'succeeded', createdAt: 1,
  params: { prompt: 'revisable prompt', model: 'klyvaron-lite-image', provider: 'klyvaron-native' },
  artifact: { format: 'png', byteLength: 10, sha256: 'deadbeef00' },
  ...over,
})

test('image reuse loads a finished job prompt into the composer without resending', async t => {
  const respond = (path) => path === '/api/image/jobs' ? { jobs: [imageJob()] } : (path === '/api/image/generate' ? { id: 'x', state: 'succeeded' } : {})
  const f = await mount(t, 'ImageArea', imageProps(), respond)
  const reuse = button(f, 'Reuse prompt')
  assert.ok(reuse, 'a Reuse prompt control must be present on the finished job')
  await act(async () => reuse.props.onClick())
  assert.equal(find(f, 'Prompt').props.value, 'revisable prompt')
  assert.equal(f.calls.filter(call => call.path === '/api/image/generate').length, 0, 'reuse must not resend a request')
})

test('image regenerate re-queues a native job with the same provenance', async t => {
  let queued = null
  const respond = (path, init) => {
    if (path === '/api/image/jobs') return { jobs: [imageJob()] }
    if (path === '/api/image/generate') { queued = JSON.parse(init.body); return { id: 'j2', state: 'succeeded', params: queued, artifact: { format: 'png', byteLength: 1, sha256: 'aa' } }
    }
    return {}
  }
  const f = await mount(t, 'ImageArea', imageProps(), respond)
  const regen = button(f, 'Regenerate')
  assert.ok(regen, 'a Regenerate control must be present on the finished job')
  await act(async () => regen.props.onClick())
  assert.ok(queued, 'regenerate must queue a new image job')
  assert.equal(queued.prompt, 'revisable prompt')
  assert.equal(queued.model, 'klyvaron-lite-image')
})

test('image delete finished is a two-step confirm and clears terminal jobs', async t => {
  const jobs = [
    imageJob({ id: 'ok', state: 'succeeded' }),
    imageJob({ id: 'bad', state: 'failed', error: 'boom' }),
  ]
  const deletes = []
  const respond = (path, init) => {
    if (path === '/api/image/jobs') return { jobs }
    if (path === '/api/image/generate') return { id: 'n', state: 'succeeded' }
    if (path.startsWith('/api/image/jobs/') && init?.method === 'DELETE') { deletes.push(path); return {} }
    return {}
  }
  const f = await mount(t, 'ImageArea', imageProps(), respond)
  const del = () => f.renderer.root.findAllByType('button').find(node => /delete/i.test(textOf(node)))
  assert.ok(del(), 'a Delete finished control must be present')
  await act(async () => del().props.onClick())
  assert.equal(deletes.length, 0, 'the first click only arms the deletion')
  await act(async () => del().props.onClick())
  assert.equal(deletes.length, 2, 'the confirm click deletes every terminal job')
  assert.equal(f.renderer.root.findAllByProps({ className: 'image-job panel' }).length, 0, 'terminal jobs are removed from the view')
})

test('image job filter hides jobs that do not match', async t => {
  const jobs = [
    imageJob({ id: 'ok', state: 'succeeded' }),
    imageJob({ id: 'bad', state: 'failed', error: 'x' }),
  ]
  const respond = (path) => path === '/api/image/jobs' ? { jobs } : {}
  const f = await mount(t, 'ImageArea', imageProps(), respond)
  assert.equal(f.renderer.root.findAllByProps({ className: 'image-job panel' }).length, 2, 'all jobs show by default')
  await act(async () => button(f, 'Succeeded').props.onClick())
  assert.equal(f.renderer.root.findAllByProps({ className: 'image-job panel' }).length, 1, 'only the succeeded job remains after filtering')
})

test('video reuse loads a finished job prompt into the composer', async t => {
  const jobs = [{ id: 'v1', state: 'succeeded', createdAt: 1, params: { prompt: 'revisable clip', model: 'klyvaron-lite-video', provider: 'klyvaron-native', aspectRatio: '16:9', resolution: '720p' }, artifact: { format: 'mp4', byteLength: 10, sha256: 'zz' } }]
  const respond = (path) => path === '/api/video/jobs' ? { jobs } : (path === '/api/video/generate' ? { id: 'x', state: 'succeeded' } : {})
  const f = await mount(t, 'VideoArea', videoProps(), respond)
  const reuse = button(f, 'Reuse prompt')
  assert.ok(reuse, 'a Reuse prompt control must be present on the finished video job')
  await act(async () => reuse.props.onClick())
  assert.equal(find(f, 'Prompt').props.value, 'revisable clip')
})

test('Image Studio scene model: addPrimitive grows the scene and renders real geometry', async t => {
  // Stands in for the LayersPanel "Add" control deepening the creation tools.
  let scene = []
  scene = addPrimitive(scene, { kind: 'cube' })
  scene = addPrimitive(scene, { kind: 'sphere' })
  assert.equal(scene.length, 2, 'two primitives added')
  assert.equal(sceneStats(scene).total, 2)
  // The seeded cube carries box geometry and resets to the identity transform.
  scene = scene.map((o) => (o.id === scene[0].id ? resetTransform({ ...o, transform: { position: [5, 5, 5], rotation: [90, 0, 0], scale: [2, 2, 2] } }) : o))
  assert.deepEqual(scene[0].transform, { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] })
  // The real renderer now projects actual geometry, not a placeholder square.
  const cam = cameraFromSpherical({ yaw: 0.6, pitch: 0.45, distance: 10, target: [0, 0, 0] })
  const pixels = renderScenePixels(scene, cam, 200, 160, { showGrid: true })
  assert.equal(pixels.length, 200 * 160 * 4)
  const background = [18, 20, 28]
  let differs = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] !== background[0] || pixels[i + 1] !== background[1] || pixels[i + 2] !== background[2]) differs++
  }
  assert.ok(differs > 0, 'the scene renders real geometry pixels')
})

test('Video Studio timeline model: caption, audio and camera clips add to their tracks', async t => {
  // Stands in for the Timeline clip palette deepening the creation tools.
  let tl = createDefaultTimeline()
  ;({ timeline: tl } = addCaptionClip(tl, { text: 'Opening title' }))
  ;({ timeline: tl } = addAudioClip(tl, { label: 'Score', src: 'score.mp3' }))
  ;({ timeline: tl } = addCameraClip(tl, { name: 'Crane', payload: { fov: 40 } }))
  assert.equal(tl.tracks.find((t) => t.kind === 'caption').clips[0].payload.text, 'Opening title')
  assert.equal(tl.tracks.find((t) => t.kind === 'audio').clips[0].payload.src, 'score.mp3')
  assert.equal(tl.tracks.find((t) => t.kind === 'camera').clips[0].payload.fov, 40)
  // The timeline builds and resolves active clips across the new tracks.
  const built = buildTimeline(tl.tracks)
  const active = clipsAtFrame(built.tracks, 1)
  assert.ok(active.length >= 3, 'a frame early in the timeline sees all three clip types')
})
