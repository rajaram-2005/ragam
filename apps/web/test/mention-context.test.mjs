// Workspace-adaptive mention context tests.

import test from 'node:test'
import assert from 'node:assert/strict'

import { buildMentionContext, WORKSPACES, KLYVARON_TIERS } from '../src/mention-context.js'
import { buildSuggestionSet, flatSuggestions } from '../src/mentions.js'

test('Klyvaron tiers are lite, pro and max', () => {
  assert.deepEqual([...KLYVARON_TIERS], ['lite', 'pro', 'max'])
})

test('the image workspace suggests image models, not video models', () => {
  const ctx = buildMentionContext('image')
  const categories = buildSuggestionSet(ctx)
  const models = flatSuggestions(categories.filter((c) => c.id === 'models'))
  assert.equal(models.length, 3)
  assert.ok(models.every((m) => m.description.includes('image')))
  assert.ok(models.every((m) => !m.description.includes('video')))
})

test('the video workspace suggests video models and a timeline tool', () => {
  const ctx = buildMentionContext('video')
  const categories = buildSuggestionSet(ctx)
  const models = flatSuggestions(categories.filter((c) => c.id === 'models'))
  assert.equal(models.length, 3)
  assert.ok(models.every((m) => m.description.includes('video')))
  const tools = flatSuggestions(categories.filter((c) => c.id === 'tools'))
  assert.ok(tools.some((t) => t.id === 'timeline'))
})

test('chat sees the full model catalogue', () => {
  const ctx = buildMentionContext('chat')
  const categories = buildSuggestionSet(ctx)
  const models = flatSuggestions(categories.filter((c) => c.id === 'models'))
  assert.equal(models.length, 6, 'three image + three video tiers')
})

test('the image workspace excludes itself from its workspace suggestions', () => {
  const ctx = buildMentionContext('image')
  const categories = buildSuggestionSet(ctx)
  const workspaces = flatSuggestions(categories.filter((c) => c.id === 'workspaces'))
  assert.ok(workspaces.some((w) => w.id === 'video'))
  assert.ok(workspaces.some((w) => w.id === 'chat'))
  assert.ok(!workspaces.some((w) => w.id === 'image'))
})

test('plugins and MCP tools appear only when enabled', () => {
  const off = buildSuggestionSet(buildMentionContext('chat', { pluginsEnabled: false, mcpEnabled: false }))
  const on = buildSuggestionSet(buildMentionContext('chat', { pluginsEnabled: true, mcpEnabled: true }))
  const offTools = flatSuggestions(off.filter((c) => c.id === 'tools')).map((t) => t.id)
  const onTools = flatSuggestions(on.filter((c) => c.id === 'tools')).map((t) => t.id)
  assert.ok(!offTools.includes('plugins'))
  assert.ok(!offTools.includes('mcp'))
  assert.ok(onTools.includes('plugins'))
  assert.ok(onTools.includes('mcp'))
})

test('only connected services are offered as mentions', () => {
  const ctx = buildMentionContext('chat', {
    services: [
      { id: 'supabase', label: 'Supabase', connected: true },
      { id: 'vercel', label: 'Vercel', connected: false },
      { id: 'google_drive', label: 'Google Drive', connected: true },
    ],
  })
  const categories = buildSuggestionSet(ctx)
  const services = flatSuggestions(categories.filter((c) => c.id === 'services'))
  assert.deepEqual(services.map((s) => s.id).sort(), ['google_drive', 'supabase'])
  assert.ok(!services.some((s) => s.id === 'vercel'), 'a disconnected service is never offered')
})

test('files become resource mentions', () => {
  const ctx = buildMentionContext('documents', {
    files: [
      { id: 'f1', label: 'spec.pdf', description: 'Product spec' },
      { id: 'f2', label: 'story.md' },
    ],
  })
  const categories = buildSuggestionSet(ctx)
  const resources = flatSuggestions(categories.filter((c) => c.id === 'resources'))
  assert.equal(resources.length, 2)
  assert.equal(resources[0].label, 'spec.pdf')
})

test('the documents workspace adds a Documents workspace mention', () => {
  const ctx = buildMentionContext('documents')
  const categories = buildSuggestionSet(ctx)
  const workspaces = flatSuggestions(categories.filter((c) => c.id === 'workspaces'))
  assert.ok(workspaces.some((w) => w.id === 'documents'))
})

test('WORKSPACES covers image, video and chat', () => {
  assert.deepEqual(WORKSPACES.map((w) => w.id), ['image', 'video', 'chat'])
})
