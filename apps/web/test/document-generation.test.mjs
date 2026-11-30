// Document-aware generation tests (§8) — references, honest attachment, request building.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_REFERENCE_CHARS,
  buildReference,
  buildReferences,
  buildGenerationRequest,
  referencedDocumentIds,
} from '../src/document-generation.js'
import { ingestDocument } from '../src/documents.js'

// A referenceable text document fixture.
function textDoc(overrides = {}) {
  return {
    id: 'doc-1',
    filename: 'notes.txt',
    format: 'txt',
    label: 'Plain text',
    category: 'text',
    support: 'full',
    text: 'The product is a premium studio for creative work.',
    tables: [],
    headings: [],
    originalPreserved: true,
    ...overrides,
  }
}

test('buildReference attaches a referenceable full-support document', () => {
  const doc = textDoc()
  const ref = buildReference(doc)
  assert.equal(ref.id, 'doc-1')
  assert.equal(ref.filename, 'notes.txt')
  assert.equal(ref.attachedChars, doc.text.length)
  assert.equal(ref.extractedChars, doc.text.length)
  assert.equal(ref.truncated, false)
  assert.equal(ref.content, doc.text)
})

test('buildReference refuses an unsupported format — never fakes context', () => {
  const doc = textDoc({ format: 'docx', support: 'unsupported', label: 'Word document', text: '' })
  assert.equal(buildReference(doc), null)
})

test('buildReference refuses a metadata-only document with no extractable text', () => {
  const doc = textDoc({ support: 'metadata', text: '' })
  assert.equal(buildReference(doc), null)
})

test('buildReference refuses a document that is not referenceable', () => {
  const doc = textDoc({ text: '' })
  assert.equal(buildReference(doc), null)
})

test('buildReference truncates long content and records the cap', () => {
  const long = 'x'.repeat(MAX_REFERENCE_CHARS + 500)
  const doc = textDoc({ text: long })
  const ref = buildReference(doc)
  assert.equal(ref.truncated, true)
  assert.equal(ref.attachedChars, MAX_REFERENCE_CHARS)
  assert.equal(ref.content.length, MAX_REFERENCE_CHARS)
})

test('buildReference surfaces extracted structure counts', () => {
  const doc = textDoc({
    text: '# Title\n\nh1',
    headings: [{ level: 1, text: 'Title' }],
    tables: [{ headers: ['a'], rows: [['1']] }],
  })
  const ref = buildReference(doc)
  assert.equal(ref.headingCount, 1)
  assert.equal(ref.tableCount, 1)
  assert.equal(ref.hasTables, true)
})

test('buildReferences attaches only the referenced, referenceable documents', () => {
  const docs = [
    textDoc({ id: 'a', filename: 'a.txt' }),
    textDoc({ id: 'b', filename: 'b.txt' }),
    textDoc({ id: 'c', filename: 'c.docx', format: 'docx', support: 'unsupported', text: '' }),
  ]
  const { references, skipped } = buildReferences(docs, ['a', 'c'])
  assert.equal(references.length, 1)
  assert.equal(references[0].id, 'a')
  // c was referenced but unsupported → skipped with an honest reason.
  assert.equal(skipped.length, 1)
  assert.equal(skipped[0].id, 'c')
  assert.match(skipped[0].reason, /cannot be parsed/)
})

test('buildReferences ignores documents the user did not reference', () => {
  const docs = [textDoc({ id: 'a' }), textDoc({ id: 'b' })]
  const { references } = buildReferences(docs, ['a'])
  assert.equal(references.length, 1)
  assert.equal(references[0].id, 'a')
})

test('buildReferences accepts a Set of ids', () => {
  const docs = [textDoc({ id: 'a' }), textDoc({ id: 'b' })]
  const { references } = buildReferences(docs, new Set(['b']))
  assert.equal(references.length, 1)
  assert.equal(references[0].id, 'b')
})

test('buildGenerationRequest merges prompt, base fields and a reference report', () => {
  const docs = [textDoc({ id: 'a', filename: 'a.txt' })]
  const request = buildGenerationRequest({
    prompt: 'make a scene of this',
    docs,
    referencedIds: ['a'],
    base: { model: 'klyvaron-pro-image', size: '1024x1024' },
  })
  assert.equal(request.prompt, 'make a scene of this')
  assert.equal(request.model, 'klyvaron-pro-image')
  assert.equal(request.size, '1024x1024')
  assert.equal(request.references.length, 1)
  assert.equal(request._referenceReport.count, 1)
  assert.equal(request._referenceReport.attachedChars, docs[0].text.length)
  assert.deepEqual(request._referenceReport.truncated, [])
})

test('buildGenerationRequest reports skipped and truncated references truthfully', () => {
  const docs = [
    textDoc({ id: 'ok', filename: 'ok.txt', text: 'y'.repeat(MAX_REFERENCE_CHARS + 10) }),
    textDoc({ id: 'bad', filename: 'bad.docx', format: 'docx', support: 'unsupported', text: '' }),
  ]
  const request = buildGenerationRequest({ prompt: 'go', docs, referencedIds: ['ok', 'bad'] })
  assert.equal(request._referenceReport.count, 1)
  assert.deepEqual(request._referenceReport.truncated, ['ok.txt'])
  assert.equal(request._referenceReport.skipped.length, 1)
  assert.equal(request._referenceReport.skipped[0].id, 'bad')
})

test('referencedDocumentIds extracts document ids from @ resource mention segments', () => {
  const docs = [textDoc({ id: 'doc-1' }), textDoc({ id: 'doc-2' })]
  const segments = [
    { type: 'text', value: 'make ' },
    { type: 'mention', id: 'doc-1', label: 'notes.txt', category: 'resources' },
    { type: 'text', value: ' and ' },
    { type: 'mention', id: 'doc-2', label: 'other.txt', category: 'resources' },
  ]
  const ids = referencedDocumentIds(segments, docs)
  assert.deepEqual([...ids].sort(), ['doc-1', 'doc-2'])
})

test('referencedDocumentIds ignores non-document mention categories', () => {
  const docs = [textDoc({ id: 'doc-1' })]
  const segments = [
    { type: 'mention', id: 'image', label: 'Image', category: 'workspaces' },
    { type: 'mention', id: 'render', label: 'Render', category: 'tools' },
    { type: 'mention', id: 'doc-1', label: 'notes.txt', category: 'resources' },
  ]
  const ids = referencedDocumentIds(segments, docs)
  assert.deepEqual([...ids], ['doc-1'])
})

test('referencedDocumentIds ignores mentions of documents that are not referenceable', () => {
  const docs = [textDoc({ id: 'doc-1', text: '' })]
  const segments = [{ type: 'mention', id: 'doc-1', label: 'notes.txt', category: 'resources' }]
  assert.equal(referencedDocumentIds(segments, docs).size, 0)
})

test('a real ingested text document flows end-to-end into a reference', () => {
  const doc = ingestDocument({ buffer: new TextEncoder().encode('Hello world content.'), filename: 'hello.txt' })
  assert.equal(doc.support, 'full')
  const ref = buildReference(doc)
  assert.ok(ref)
  assert.equal(ref.filename, 'hello.txt')
  assert.match(ref.content, /Hello world content/)
})
