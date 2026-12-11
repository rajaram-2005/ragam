import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { rolldown } from 'rolldown'

const web = fileURLToPath(new URL('..', import.meta.url)), out = resolve(web, 'node_modules/.cache/ragam-company')
mkdirSync(out, { recursive: true })
const bundle = await rolldown({ input: resolve(web, 'src/components/TeamChat.jsx'), external: ['react', 'react-dom'] })
const { output } = await bundle.generate({ format: 'esm', inlineDynamicImports: true })
writeFileSync(resolve(out, 'component.mjs'), "import {createRequire} from 'node:module'; const require=createRequire(import.meta.url);\n" + output.find(row => row.type === 'chunk').code)
await bundle.close()
const { default: TeamChat } = await import(pathToFileURL(resolve(out, 'component.mjs')).href)
const text = node => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join('') : (node?.children ?? []).map(text).join('')
const button = (root, label) => root.findAllByType('button').find(node => text(node) === label)
const field = (root, label, type) => root.findAllByType('label').find(node => text(node).startsWith(label)).findByType(type)
const submit = async form => act(async () => { form.props.onSubmit({ preventDefault() {} }); await new Promise(resolve => setImmediate(resolve)) })
const change = (node, value, checked) => act(async () => node.props.onChange({ target: { value, checked } }))
const me = { id: 'owner-id', name: 'Company owner', role: 'owner', ai: true }
const state = { historyRevision: 'history:0', name: 'Fixture company', me, channels: [{ id: 'channel-id', name: 'general', kind: 'human' }, { id: 'ai-id', name: 'shared-ai', kind: 'ai' }], members: [me], ai: { configured: true, dailyAttemptLimit: 10 } }
async function mount(t, respond, options = {}) {
  const original = globalThis.fetch, calls = []
  globalThis.fetch = async (path, init = {}) => {
    assert(path.startsWith('/api/team/'), 'browser must only call its personal Core')
    calls.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : null, headers: init.headers })
    return new Response(JSON.stringify(await respond(path, init)), { headers: { 'content-type': 'application/json' } })
  }
  let renderer
  await act(async () => { renderer = TestRenderer.create(React.createElement(TeamChat), options); await new Promise(resolve => setImmediate(resolve)) })
  t.after(async () => { await act(async () => renderer.unmount()); globalThis.fetch = original })
  return { renderer, root: renderer.root, calls }
}

test('company connect requires explicit exact-destination approval and keeps personal data out of enrolment', async t => {
  const f = await mount(t, () => ({ connected: false }))
  assert.equal(button(f.root, 'Connect to company').props.disabled, true)
  await change(field(f.root, 'Company HTTPS server', 'input'), 'https://company.example')
  await change(field(f.root, 'One-use invitation', 'input'), 'one-use-secret')
  await change(field(f.root, 'I trust this exact', 'input'), '', true)
  assert.equal(button(f.root, 'Connect to company').props.disabled, false)
  await change(field(f.root, 'Company HTTPS server', 'input'), 'https://other-company.example')
  assert.equal(button(f.root, 'Connect to company').props.disabled, true, 'destination edit invalidates approval')
  await change(field(f.root, 'I trust this exact', 'input'), '', true)
  await submit(f.root.findByType('form'))
  const connected = f.calls.find(call => call.method === 'POST')
  assert.deepEqual(connected.body, { origin: 'https://other-company.example', invitation: 'one-use-secret', confirmed: true, allowHttp: false })
  assert.equal(connected.headers['x-aetheris-request'], '1')
})

test('team UI sends human messages without AI and requires exact review plus separate AI approval', async t => {
  const review = { id: 'approval-id', digest: 'digest', prompt: 'A reviewed question', expiresAt: Date.now() + 120000, route: { provider: 'fixture', model: 'model' }, notice: 'No retry.' }
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? state : path.endsWith('/messages') ? { messages: [{ id: 1, text: '<script>untrusted</script>', kind: 'human', author: 'Colleague', at: Date.now() }] }
      : path.endsWith('/ai/review') ? review : { posted: true })
  assert(button(f.root, '# shared-ai'))
  assert(!f.calls.some(call => call.path.includes('/ai/')))
  await change(field(f.root, 'Message to #', 'textarea'), 'Hello humans')
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Send to team — no AI')))
  assert.equal(f.calls.find(call => call.method === 'POST' && call.path.endsWith('/messages')).body.text, 'Hello humans')
  assert(!f.calls.some(call => call.path.includes('/ai/')))
  await change(field(f.root, 'Your AI prompt', 'textarea'), 'A reviewed question')
  await change(f.root.findByProps({ 'aria-label': 'Include message 1 in AI context' }), '', true)
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Review exact AI request')))
  assert.deepEqual(f.calls.find(call => call.path.endsWith('/ai/review')).body, { prompt: 'A reviewed question', messageIds: [1] })
  assert(!f.calls.some(call => call.path.endsWith('/ai/execute')))
  assert.equal(f.root.findByProps({ 'aria-label': 'Approve exact AI request' }).findByType('pre').children[0], 'A reviewed question')
  await act(async () => button(f.root, 'Approve once & send to AI — charges may apply').props.onClick())
  assert.deepEqual(f.calls.find(call => call.path.endsWith('/ai/execute')).body, { approvalId: 'approval-id', digest: 'digest', approved: true })
  assert.equal(f.root.findAllByProps({ 'aria-label': 'Approve exact AI request' }).length, 0)
})

test('human-only members cannot invoke AI or administer; browser storage remains unused', async t => {
  const aiAllowed = false
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? { ...state, me: { ...me, role: 'member', ai: aiAllowed } }
      : path.endsWith('/messages') ? { messages: [] } : {})
  assert.equal(f.root.findAllByProps({ 'aria-label': 'Explicit AI request' }).length, 0)
  assert(!text(f.renderer.toJSON()).includes('Workspace owner · members'))
  const source = readFileSync(resolve(web, 'src/components/TeamChat.jsx'), 'utf8')
  assert(!source.includes('localStorage') && !source.includes('sessionStorage'))
})

test('editing prompt invalidates the displayed AI review without sending inference', async t => {
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? state : path.endsWith('/messages') ? { messages: [] }
      : { id: 'approval', digest: 'digest', prompt: 'First prompt', route: { provider: 'fixture', model: 'model' }, expiresAt: Date.now() + 120000 })
  await change(field(f.root, 'Your AI prompt', 'textarea'), 'First prompt')
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Review exact AI request')))
  assert(button(f.root, 'Approve once & send to AI — charges may apply'))
  await change(field(f.root, 'Your AI prompt', 'textarea'), 'Changed prompt')
  assert.equal(button(f.root, 'Approve once & send to AI — charges may apply'), undefined)
  assert(!f.calls.some(call => call.path.endsWith('/ai/execute')))
})

test('owner can create private channels with explicitly selected company members', async t => {
  const colleague = { id: 'colleague-id', name: 'Selected colleague', role: 'member', ai: false }
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? { ...state, members: [me, colleague] } : path.endsWith('/messages') ? { messages: [] }
      : path.endsWith('/channels') ? { id: 'private-id' } : {})
  await change(field(f.root, 'Channel name', 'input'), 'Restricted planning')
  await change(field(f.root, 'Channel visibility', 'select'), 'private')
  await change(field(f.root, 'Selected colleague', 'input'), '', true)
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Create channel')))
  const created = f.calls.find(call => call.path === '/api/team/channels' && call.method === 'POST')
  assert.deepEqual(created.body, { name: 'Restricted planning', kind: 'human', visibility: 'private', memberIds: ['colleague-id'] })
  assert(text(f.renderer.toJSON()).includes('owner always has access'))
})

test('live sync refreshes without an inference call and clears a removed private channel from the UI', async t => {
  let changed = false, release
  const privateState = { ...state, me: { ...me, role: 'member' }, syncCursor: 'live:0', channels: [{ id: 'private-id', name: 'Restricted planning', kind: 'human', visibility: 'private', acl_revision: 0 }] }
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? changed ? { ...privateState, syncCursor: 'live:1', channels: [] } : privateState
      : path.endsWith('/sync') ? new Promise(resolve => { release = resolve })
        : path.endsWith('/messages') ? { messages: [{ id: 1, text: 'Restricted content', author: 'Colleague', at: Date.now(), kind: 'human' }] } : {})
  assert(text(f.renderer.toJSON()).includes('Restricted content'))
  assert(f.calls.some(call => call.path === '/api/team/sync' && call.body.cursor === 'live:0'))
  await act(async () => { changed = true; release({ cursor: 'live:1', changed: true }); await new Promise(resolve => setImmediate(resolve)) })
  assert(!text(f.renderer.toJSON()).includes('Restricted content'))
  assert(!text(f.renderer.toJSON()).includes('Restricted planning'))
  assert(!f.calls.some(call => call.path.includes('/ai/')))
})


test('owner edits selected private-channel members using the displayed ACL revision', async t => {
  const colleague = { id: 'colleague-id', name: 'Private colleague', role: 'member', ai: false }
  const privateState = { ...state, members: [me, colleague], channels: [{ id: 'private-id', name: 'Planning', kind: 'human', visibility: 'private', acl_revision: 4 }] }
  const f = await mount(t, (path, init) => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? privateState : path.endsWith('/messages') ? { messages: [] }
      : path.endsWith('/members') && init.method === 'GET' ? { memberIds: [colleague.id], aclRevision: 4 } : { updated: true })
  assert.equal(field(f.root, 'Private colleague', 'input').props.checked, true)
  await change(field(f.root, 'Private colleague', 'input'), '', false)
  await act(async () => button(f.root, 'Save private channel members').props.onClick())
  assert.deepEqual(f.calls.find(call => call.method === 'PATCH').body, { memberIds: [], expectedRevision: 4 })
  assert(!f.calls.some(call => call.path.includes('/ai/execute')))
})

test('direct conversations are explicitly opened for a selected company member', async t => {
  const peer = { id: 'peer-id', name: 'DM colleague', role: 'member', active: true, ai: false }
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? { ...state, me: { ...me, role: 'member' }, members: [me, peer] } : path.endsWith('/direct') ? { id: 'direct-id' } : { messages: [] })
  await change(field(f.root, 'Direct message member', 'select'), peer.id)
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Open direct conversation')))
  assert.deepEqual(f.calls.find(call => call.path.endsWith('/direct')).body, { memberId: peer.id })
  assert(text(f.renderer.toJSON()).includes('company owner'))
  assert(!f.calls.some(call => call.path.includes('/ai/')))
})

test('thread replies and mentions are explicit; history requests carry the selected conversation root', async t => {
  const peer = { id: 'peer-id', name: 'Mention colleague', role: 'member', active: true }
  const root = { id: 10, root_id: null, text: 'Thread root', author: 'Colleague', kind: 'human', at: Date.now() }
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? { ...state, me: { ...me, role: 'member' }, members: [me, peer] } : path.endsWith('/messages') || path.endsWith('/history') ? { messages: [root] } : {})
  await act(async () => button(f.root, 'Open thread / reply').props.onClick())
  assert(f.calls.some(call => call.path.endsWith('/history') && call.body.rootId === 10))
  await act(async () => button(f.root, 'Open thread / reply').props.onClick())
  assert(text(f.root.findByProps({ 'aria-label': 'Channel messages' })).includes('Thread root'), 'reopening the current thread must not clear its loaded messages')
  await change(field(f.root, 'Message to #', 'textarea'), 'A thread reply')
  await act(async () => field(f.root, 'Mention members', 'select').props.onChange({ target: { selectedOptions: [{ value: peer.id }] } }))
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Send to team — no AI')))
  assert.deepEqual(f.calls.find(call => call.method === 'POST' && call.path.endsWith('/messages')).body, { text: 'A thread reply', rootId: 10, mentionIds: [peer.id] })
  assert(!f.calls.some(call => call.path.includes('/ai/')))
})

test('model and local text document context enter only the explicit AI review, not an automatic inference', async t => {
  const route = { provider: 'fixture', model: 'reviewed-model' }
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? { ...state, me: { ...me, role: 'member' }, ai: { ...state.ai, routes: [route] } } : path.endsWith('/messages') ? { messages: [] }
      : { id: 'review', digest: 'digest', prompt: 'Review this document text', route, expiresAt: Date.now() + 120000 })
  await change(field(f.root, 'Company AI model', 'select'), JSON.stringify(route))
  await act(async () => { field(f.root, 'Reviewed text documents', 'input').props.onChange({ target: { files: [{ name: 'brief.md', size: 24, text: async () => 'Reviewed document text' }], value: 'brief.md' } }); await new Promise(resolve => setImmediate(resolve)) })
  assert(!f.calls.some(call => call.path.includes('/ai/')))
  assert(text(f.renderer.toJSON()).includes('sends the selected document text and prompt to your company server'))
  assert(text(f.renderer.toJSON()).includes('Only final approval sends that reviewed request to the configured AI provider'))
  await change(field(f.root, 'Your AI prompt', 'textarea'), 'Review this')
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Review exact AI request')))
  assert.deepEqual(f.calls.find(call => call.path.endsWith('/ai/review')).body, { prompt: 'Review this', messageIds: [], route, documents: [{ name: 'brief.md', text: 'Reviewed document text' }] })
  assert(!f.calls.some(call => call.path.endsWith('/ai/execute')))
})

test('owner policy and permanent retention deletion require distinct explicit submissions', async t => {
  const policy = { revision: 3, enabled: true, dailyAiLimit: 10, workspaceDailyLimit: 100 }
  const f = await mount(t, (path, init) => path.endsWith('/connection') ? { connected: true, origin: 'https://company.example', expiresAt: Date.now() + 3600000 }
    : path.endsWith('/workspace') ? state : path.endsWith('/messages') ? { messages: [] } : path.endsWith('/policy') ? policy : path.endsWith('/audit') ? { events: [], nextBefore: null }
      : path.endsWith('/preview') ? { id: 'retention-id', digest: 'retention-digest', count: 4, cutoff: Date.now() - 86400000, expiresAt: Date.now() + 120000 }
        : { deleted: 4 })
  await change(field(f.root, 'Daily attempts across company', 'input'), '20')
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Save company AI policy')))
  assert.deepEqual(f.calls.find(call => call.method === 'PUT').body, { expectedRevision: 3, enabled: true, dailyAiLimit: 10, workspaceDailyLimit: 20 })
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Preview retention deletion')))
  assert(!f.calls.some(call => call.path.endsWith('/retention/execute')))
  await act(async () => button(f.root, 'Approve permanent message deletion').props.onClick())
  assert.deepEqual(f.calls.find(call => call.path.endsWith('/retention/execute')).body, { approvalId: 'retention-id', digest: 'retention-digest', approved: true })
})

test('messenger composer sends on Enter but preserves Shift+Enter and IME composition', async t => {
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true } : path.endsWith('/workspace') ? state : { messages: [] })
  await change(field(f.root, 'Message to #', 'textarea'), 'Keyboard message')
  const composer = field(f.root, 'Message to #', 'textarea')
  let submitted = 0, prevented = 0
  const event = { key: 'Enter', preventDefault() { prevented++ }, currentTarget: { form: { requestSubmit() { submitted++ } } } }
  composer.props.onKeyDown({ ...event, shiftKey: true })
  composer.props.onKeyDown({ ...event, nativeEvent: { isComposing: true } })
  composer.props.onKeyDown({ ...event, keyCode: 229 })
  assert.equal(submitted, 0); assert.equal(prevented, 0)
  composer.props.onKeyDown(event)
  assert.equal(submitted, 1); assert.equal(prevented, 1)
  assert(!f.calls.some(call => call.path.includes('/ai/')))
  assert(text(f.root.findByProps({ 'aria-label': 'Message character count' })).includes('16 / 4,000'))
})

test('viewer messenger keeps the composer read-only and guards synthetic form submissions', async t => {
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true } : path.endsWith('/workspace') ? { ...state, me: { ...me, role: 'viewer', ai: false } } : { messages: [] })
  assert.equal(field(f.root, 'Message to #', 'textarea').props.disabled, true)
  assert.equal(button(f.root, 'Send to team — no AI').props.disabled, true)
  assert.equal(button(f.root, 'Ask AI'), undefined)
  await change(field(f.root, 'Message to #', 'textarea'), 'Should not send')
  await submit(f.root.findAllByType('form').find(form => text(form).includes('Send to team — no AI')))
  assert(!f.calls.some(call => call.method === 'POST' && call.path.endsWith('/messages')))
  assert(text(f.renderer.toJSON()).includes('Viewer access'))
})

test('AI, mentions and people panels are deliberate; company people never imply online presence', async t => {
  const peer = { id: 'peer', name: 'Visible colleague', role: 'admin', active: true }, revoked = { id: 'gone', name: 'Revoked colleague', role: 'member', active: false }
  const rows = [{ id: 1, kind: 'human', text: 'Yesterday', author: 'Colleague', at: new Date(2026, 11, 1, 12).getTime() }, { id: 2, kind: 'human', text: 'Today', author: 'Colleague', at: new Date(2026, 11, 2, 12).getTime() }]
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true } : path.endsWith('/workspace') ? { ...state, members: [me, peer, revoked] } : { messages: rows })
  const browse = f.root.findAllByType('button').find(node => node.props['aria-controls'] === 'team-channel-sidebar')
  assert.equal(browse.props['aria-expanded'], false)
  await act(async () => browse.props.onClick())
  assert.equal(browse.props['aria-expanded'], true)
  await act(async () => button(f.root, '# general').props.onClick())
  assert.equal(browse.props['aria-expanded'], false)
  assert.equal(f.root.findByProps({ 'aria-label': 'Explicit AI request' }).props.hidden, true)
  await act(async () => button(f.root, 'Ask AI').props.onClick())
  assert.equal(f.root.findByProps({ 'aria-label': 'Explicit AI request' }).props.hidden, false)
  await act(async () => button(f.root, 'Hide AI panel').props.onClick())
  assert.equal(f.root.findByProps({ 'aria-label': 'Explicit AI request' }).props.hidden, true)
  await act(async () => button(f.root, 'Mention people').props.onClick())
  assert.equal(f.root.findByProps({ id: 'team-mention-picker' }).props.hidden, false)
  await act(async () => button(f.root, 'People · 2').props.onClick())
  const people = f.root.findByProps({ 'aria-label': 'Company people' })
  assert(text(people).includes('Visible colleague')); assert(!text(people).includes('Revoked colleague'))
  assert(text(people).includes('not online presence'))
  assert.equal(f.root.findAll(node => node.type === 'div' && node.props.className === 'team-date-divider').length, 2)
  assert(!f.calls.some(call => call.path.includes('/ai/')))
})

test('search reports empty authorized results and ignores responses after the query is edited', async t => {
  let finish, defer = false
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true } : path.endsWith('/workspace') ? state : path.endsWith('/search') ? defer ? new Promise(resolve => { finish = resolve }) : { messages: [], hasMore: false } : { messages: [] })
  await change(field(f.root, 'Search accessible company messages', 'input'), 'no match')
  await submit(f.root.findByProps({ 'aria-label': 'Search company history' }))
  assert(text(f.root.findByProps({ 'aria-label': 'Authorized search results' })).includes('No accessible messages match'))
  await act(async () => button(f.root, 'Close search').props.onClick())
  assert.equal(f.root.findAllByProps({ 'aria-label': 'Authorized search results' }).length, 0)
  defer = true
  await act(async () => { f.root.findByProps({ 'aria-label': 'Search company history' }).props.onSubmit({ preventDefault() {} }); await new Promise(resolve => setImmediate(resolve)) })
  await change(field(f.root, 'Search accessible company messages', 'input'), 'new query')
  await act(async () => { finish({ messages: [{ id: 4, text: 'Stale secret result' }], hasMore: false }); await new Promise(resolve => setImmediate(resolve)) })
  assert(!text(f.renderer.toJSON()).includes('Stale secret result'))
  assert.equal(f.root.findAllByProps({ 'aria-label': 'Authorized search results' }).length, 0)
})

test('live timeline respects reading position and offers a deliberate jump to new messages', async t => {
  const timeline = { scrollHeight: 1000, clientHeight: 300, scrollTop: 0 }
  let release, changed = false
  const row = { id: 1, kind: 'human', author: 'Colleague', at: Date.now(), text: 'First message' }
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true } : path.endsWith('/workspace') ? { ...state, syncCursor: changed ? 'live:1' : 'live:0' } : path.endsWith('/sync') ? new Promise(resolve => { release = resolve }) : { messages: changed ? [row, { ...row, id: 2, text: 'New message' }] : [row] }, { createNodeMock: element => element.props.className === 'team-messages' ? timeline : null })
  assert.equal(timeline.scrollTop, 1000, 'initial load follows the latest message')
  timeline.scrollTop = 100
  await act(async () => f.root.findByProps({ 'aria-label': 'Channel messages' }).props.onScroll({ currentTarget: timeline }))
  await act(async () => { changed = true; timeline.scrollHeight = 1200; release({ cursor: 'live:1', changed: true }); await new Promise(resolve => setImmediate(resolve)) })
  assert.equal(timeline.scrollTop, 100, 'live updates must not pull readers away from older content')
  assert(button(f.root, 'New messages · Jump to latest ↓'))
  await act(async () => button(f.root, 'New messages · Jump to latest ↓').props.onClick())
  assert.equal(timeline.scrollTop, 1200)
  assert.equal(button(f.root, 'New messages · Jump to latest ↓'), undefined)
})


test('loaded older history survives normal live updates, but retention revisions clear cached rows', async t => {
  let release, phase = 0
  const row = { id: 100, kind: 'human', author: 'Fixture', at: Date.now(), text: 'Current message' }
  const f = await mount(t, path => path.endsWith('/connection') ? { connected: true } : path.endsWith('/workspace') ? { ...state, syncCursor: `live:${phase}`, historyRevision: phase === 2 ? 'history:1' : 'history:0' } : path.endsWith('/sync') ? new Promise(resolve => { release = resolve }) : path.endsWith('/history') ? { messages: [{ ...row, id: 99, text: 'Older loaded message' }] } : { messages: phase ? [row, { ...row, id: 101, text: 'Latest live message' }] : [row] })
  await act(async () => { button(f.root, 'Load older messages').props.onClick(); await new Promise(resolve => setImmediate(resolve)) })
  assert(text(f.root.findByProps({ 'aria-label': 'Channel messages' })).includes('Older loaded message'))
  await act(async () => { phase = 1; release({ changed: true, cursor: 'live:1' }); await new Promise(resolve => setImmediate(resolve)) })
  let timeline = text(f.root.findByProps({ 'aria-label': 'Channel messages' }))
  assert(timeline.includes('Older loaded message')); assert(timeline.includes('Latest live message'))
  assert.equal(f.root.findByProps({ 'aria-label': 'Channel messages' }).findAllByType('article').length, 3, 'overlapping pages must deduplicate')
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 2100)) })
  await act(async () => { phase = 2; release({ changed: true, cursor: 'live:2' }); await new Promise(resolve => setImmediate(resolve)) })
  timeline = text(f.root.findByProps({ 'aria-label': 'Channel messages' }))
  assert(!timeline.includes('Older loaded message'), 'retention revision must remove rows not in the revalidated window')
  assert(timeline.includes('Latest live message'))
})
