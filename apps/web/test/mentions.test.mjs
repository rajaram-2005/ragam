// @ mention system tests — the pure logic of parsing, triggers, insertion,
// removal, suggestion building/filtering and keyboard navigation.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MENTION_CATEGORIES,
  CATEGORY_LABELS,
  parsePrompt,
  serializePrompt,
  mentionsOf,
  hasMentionKind,
  findMentionTrigger,
  insertMention,
  removeMentionAt,
  buildSuggestionSet,
  filterSuggestions,
  flatSuggestions,
  moveSelection,
  firstMatchIndex,
} from '../src/mentions.js'

const KNOWN = [
  { id: 'image', label: 'Image', category: 'workspaces', kind: 'workspace' },
  { id: 'video', label: 'Video', category: 'workspaces', kind: 'workspace' },
  { id: 'klyvaron-lite', label: 'Klyvaron-Lite', category: 'models', kind: 'model' },
  { id: 'files', label: 'Files', category: 'tools', kind: 'tool' },
]

// --- categories ------------------------------------------------------------

test('the five mention categories are defined with labels', () => {
  assert.deepEqual([...MENTION_CATEGORIES], ['workspaces', 'models', 'tools', 'resources', 'services'])
  for (const id of MENTION_CATEGORIES) {
    assert.ok(CATEGORY_LABELS[id], `${id} needs a label`)
  }
})

// --- parse / serialize -----------------------------------------------------

test('parsePrompt splits text into a single text segment', () => {
  assert.deepEqual(parsePrompt('a plain prompt'), [{ type: 'text', value: 'a plain prompt' }])
})

test('parsePrompt recognises known @labels as mention tokens', () => {
  const segments = parsePrompt('use @Image to make @Klyvaron-Lite', KNOWN)
  assert.equal(segments.length, 4)
  assert.deepEqual(segments[0], { type: 'text', value: 'use ' })
  assert.equal(segments[1].type, 'mention')
  assert.equal(segments[1].label, 'Image')
  assert.equal(segments[2].type, 'text')
  assert.equal(segments[3].type, 'mention')
  assert.equal(segments[3].label, 'Klyvaron-Lite')
})

test('parsePrompt keeps unknown @text as plain text, never a mention', () => {
  const segments = parsePrompt('email me @someone', KNOWN)
  assert.equal(segments.length, 1)
  assert.equal(segments[0].type, 'text')
  assert.equal(segments[0].value, 'email me @someone')
})

test('serializePrompt round-trips mentions back to @label', () => {
  const segments = parsePrompt('see @Image and @Files', KNOWN)
  assert.equal(serializePrompt(segments), 'see @Image and @Files')
})

test('mentionsOf and hasMentionKind extract mention tokens', () => {
  const segments = parsePrompt('@Image then @Klyvaron-Lite', KNOWN)
  assert.equal(mentionsOf(segments).length, 2)
  assert.ok(hasMentionKind(segments, 'workspace'))
  assert.ok(hasMentionKind(segments, 'model'))
  assert.ok(!hasMentionKind(segments, 'tool'))
})

// --- trigger detection -----------------------------------------------------

test('findMentionTrigger activates on @ followed by a query', () => {
  const trigger = findMentionTrigger('hello @Ima', 10)
  assert.ok(trigger)
  assert.equal(trigger.query, 'Ima')
  assert.equal(trigger.start, 6)
  assert.equal(trigger.end, 10)
})

test('findMentionTrigger stops the query at whitespace', () => {
  const trigger = findMentionTrigger('hello @Image x', 12)
  // The query is 'Image'; the space ends it.
  assert.equal(trigger.query, 'Image')
})

test('findMentionTrigger is null when no @ is being typed', () => {
  assert.equal(findMentionTrigger('just text', 5), null)
  assert.equal(findMentionTrigger('text @', 5), null, 'a bare @ with no query is not a trigger')
  assert.equal(findMentionTrigger('a @ b', 4), null, '@ followed by a space is not a trigger')
})

test('findMentionTrigger handles a trigger at the very start', () => {
  const trigger = findMentionTrigger('@Kly', 4)
  assert.equal(trigger.start, 0)
  assert.equal(trigger.query, 'Kly')
})

// --- insertion -------------------------------------------------------------

test('insertMention replaces an active trigger with a mention token', () => {
  const segments = [{ type: 'text', value: 'make an ' }]
  const trigger = { query: 'Ima', start: 8, end: 12 }
  // Build a text segment covering the trigger region first.
  const full = [{ type: 'text', value: 'make an @Ima' }]
  const result = insertMention(full, { id: 'image', label: 'Image', category: 'workspaces', kind: 'workspace' }, trigger)
  assert.equal(serializePrompt(result), 'make an @Image')
  assert.equal(result[1].type, 'mention')
  assert.equal(result[1].label, 'Image')
})

test('insertMention appends a mention when there is no trigger', () => {
  const segments = [{ type: 'text', value: 'draw a cat' }]
  const result = insertMention(segments, { id: 'image', label: 'Image', category: 'workspaces', kind: 'workspace' }, null)
  assert.equal(serializePrompt(result), 'draw a cat@Image')
})

test('insertMention preserves text after the trigger', () => {
  const full = [{ type: 'text', value: 'use @Ima now' }]
  const trigger = { query: 'Ima', start: 4, end: 8 }
  const result = insertMention(full, { id: 'image', label: 'Image', category: 'workspaces', kind: 'workspace' }, trigger)
  assert.equal(serializePrompt(result), 'use @Image now')
})

// --- removal ---------------------------------------------------------------

test('removeMentionAt removes a mention that ends at the caret', () => {
  const segments = parsePrompt('see @Image end', KNOWN)
  // The mention '@Image' starts at offset 4 and is 6 chars long, ending at 10.
  const { segments: next, removed } = removeMentionAt(segments, 10)
  assert.ok(removed)
  assert.equal(serializePrompt(next), 'see  end')
})

test('removeMentionAt is a no-op when no mention ends at the caret', () => {
  const segments = parsePrompt('plain text', KNOWN)
  const { removed } = removeMentionAt(segments, 5)
  assert.equal(removed, false)
})

// --- suggestion catalogue --------------------------------------------------

test('buildSuggestionSet groups supplied items and drops empty categories', () => {
  const set = buildSuggestionSet({
    workspaces: [{ id: 'image', label: 'Image' }],
    models: [{ id: 'klyvaron-lite', label: 'Klyvaron-Lite' }],
    services: [],
  })
  assert.deepEqual(set.map((c) => c.id), ['workspaces', 'models'])
  assert.equal(set[0].items[0].label, 'Image')
})

test('buildSuggestionSet never invents a category with no items', () => {
  const set = buildSuggestionSet({})
  assert.equal(set.length, 0)
})

test('filterSuggestions matches label and description, case-insensitively', () => {
  const set = buildSuggestionSet({
    models: [
      { id: 'klyvaron-lite', label: 'Klyvaron-Lite' },
      { id: 'klyvaron-pro', label: 'Klyvaron-Pro', description: 'higher resolution' },
    ],
  })
  assert.equal(flatSuggestions(filterSuggestions(set, 'lite')).length, 1)
  assert.equal(flatSuggestions(filterSuggestions(set, 'RESOLUTION')).length, 1)
  assert.equal(flatSuggestions(filterSuggestions(set, '')).length, 2)
  assert.equal(flatSuggestions(filterSuggestions(set, 'zzz')).length, 0)
})

// --- keyboard navigation --------------------------------------------------

test('moveSelection wraps and clamps within the list', () => {
  assert.equal(moveSelection(-1, 3, 'ArrowDown'), 0)
  assert.equal(moveSelection(0, 3, 'ArrowDown'), 1)
  assert.equal(moveSelection(2, 3, 'ArrowDown'), 2)
  assert.equal(moveSelection(2, 3, 'ArrowUp'), 1)
  assert.equal(moveSelection(0, 3, 'ArrowUp'), 0)
  assert.equal(moveSelection(2, 3, 'Home'), 0)
  assert.equal(moveSelection(0, 3, 'End'), 2)
  assert.equal(moveSelection(-1, 0, 'ArrowDown'), -1)
})

test('firstMatchIndex prefers an exact then prefix match', () => {
  const set = buildSuggestionSet({
    models: [
      { id: 'a', label: 'Klyvaron-Lite' },
      { id: 'b', label: 'Klyvaron-Pro' },
    ],
  })
  assert.equal(firstMatchIndex(set, 'Klyvaron-Lite'), 0)
  assert.equal(firstMatchIndex(set, 'Klyvaron'), 0)
  assert.equal(firstMatchIndex(set, 'nope'), -1)
})
