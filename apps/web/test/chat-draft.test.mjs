import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHAT_MESSAGE_CHAR_LIMIT,
  clearChatDraft,
  computeChatBudget,
  readChatDraft,
  writeChatDraft,
} from '../src/chat-draft.js'

function storageFixture(initial = null) {
  const entries = new Map(initial ? [['ragam.chat-draft.v1', initial]] : [])
  return {
    entries,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: (key) => entries.delete(key),
  }
}

test('no draft is restored when storage is empty, blocked or holds corrupt data', () => {
  assert.equal(readChatDraft(storageFixture()), null)
  assert.equal(readChatDraft(storageFixture('{broken')), null)
  assert.equal(readChatDraft({ getItem() { throw Error('blocked') } }), null)
  assert.equal(readChatDraft(null), null)
})

test('a whitespace-only prompt is never persisted or restored as a draft', () => {
  const storage = storageFixture()
  assert.equal(writeChatDraft({ prompt: '   ', processingMode: 'klyvaron' }, storage), false)
  assert.equal(readChatDraft(storage), null)
})

test('the saved draft keeps only the local-only text and mode/option subset', () => {
  const storage = storageFixture()
  const ok = writeChatDraft({
    prompt: 'compare these two clauses',
    processingMode: 'klyvaron',
    processorTier: 'pro',
    processorTask: 'compare',
    processorAdditionalTasks: ['summarize', 'extract'],
    temperature: '0.3',
    maxTokens: '1024',
    model: 'should-not-persist',
    attachments: [{ data: 'BASE64' }],
    messages: [{ role: 'user' }],
  }, storage)
  assert.equal(ok, true)
  const draft = readChatDraft(storage)
  assert.deepEqual(draft, {
    version: 1,
    prompt: 'compare these two clauses',
    processingMode: 'klyvaron',
    processorTier: 'pro',
    processorTask: 'compare',
    processorAdditionalTasks: ['summarize', 'extract'],
    temperature: '0.3',
    maxTokens: '1024',
  })
  const serialized = [...storage.entries.values()][0]
  assert.doesNotMatch(serialized, /model|attachments|messages|data|revision/i)
})

test('clearing a draft removes it and write failures are reported without throwing', () => {
  const storage = storageFixture()
  writeChatDraft({ prompt: 'keep me' }, storage)
  assert.ok(readChatDraft(storage))
  assert.equal(clearChatDraft(storage), true)
  assert.equal(readChatDraft(storage), null)
  assert.equal(clearChatDraft({ removeItem() { throw Error('blocked') } }), false)
})

test('the empty composer budget reports zero usage and is not over limit', () => {
  const budget = computeChatBudget({ prompt: '', attachments: [] })
  assert.equal(budget.promptChars, 0)
  assert.equal(budget.fileCount, 0)
  assert.equal(budget.mediaBytes, 0)
  assert.equal(budget.over, false)
  assert.equal(budget.charLimit, CHAT_MESSAGE_CHAR_LIMIT)
})

test('text attachments count toward the character budget with wrapper overhead', () => {
  const budget = computeChatBudget({ prompt: 'hello', attachments: [{ kind: 'text', text: 'a'.repeat(500) }] })
  assert.equal(budget.promptChars, 5)
  assert.equal(budget.attachedTextChars, 500 + 64)
  assert.equal(budget.combinedChars, 5 + 500 + 64)
  assert.equal(budget.over, false)
})

test('binary media counts bytes against the media budget, not characters', () => {
  const budget = computeChatBudget({
    prompt: '',
    attachments: [{ kind: 'image', size: 2 * 1024 * 1024 }, { kind: 'audio', size: 1024 * 1024 }],
  })
  assert.equal(budget.promptChars, 0)
  assert.equal(budget.mediaBytes, 3 * 1024 * 1024)
  assert.equal(budget.fileCount, 2)
  assert.equal(budget.over, false)
})

test('the budget flags over-file, over-character and over-media states', () => {
  const tooManyFiles = computeChatBudget({
    prompt: '',
    attachments: Array.from({ length: 4 }, () => ({ kind: 'text', text: '' })),
  })
  assert.equal(tooManyFiles.filesOver, true)
  assert.equal(tooManyFiles.over, true)

  const tooManyChars = computeChatBudget({ prompt: 'x'.repeat(CHAT_MESSAGE_CHAR_LIMIT + 1), attachments: [] })
  assert.equal(tooManyChars.charOver, true)
  assert.equal(tooManyChars.over, true)

  const tooMuchMedia = computeChatBudget({
    prompt: '',
    attachments: [{ kind: 'video', size: 6 * 1024 * 1024 }],
  })
  assert.equal(tooMuchMedia.mediaOver, true)
  assert.equal(tooMuchMedia.over, true)
})
