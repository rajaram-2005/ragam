import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { rolldown } from 'rolldown'

const web = fileURLToPath(new URL('..', import.meta.url))
const out = resolve(web, 'node_modules/.cache/ragam-phases')
mkdirSync(out, { recursive: true })
writeFileSync(resolve(out, 'entry.jsx'), `export { default as ImageArea } from '${resolve(web, 'src/areas/ImageArea.jsx')}'; export { default as VideoArea } from '${resolve(web, 'src/areas/VideoArea.jsx')}';`)
const bundle = await rolldown({ input: resolve(out, 'entry.jsx'), external: ['react', 'react-dom'], onwarn() {}, plugins: [{ name: 'isolate-visual-editors', load(id) { if (/\/(Viewport3D|LayersPanel|Timeline)\.jsx$/.test(id)) return 'export default function Editor(){return null}; export const LayersPanel=Editor; export const Timeline=Editor;' } }] })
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
  await f.update({ ...imageProps, provider: { revision: 3, connections: [] } })
  assert.match(textOf(f.renderer.toJSON()), /No image provider is configured/)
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
  await f.update({ ...props, provider: { revision: 4, connections: [] } })
  assert.match(textOf(f.renderer.toJSON()), /No video provider is configured/)
})
