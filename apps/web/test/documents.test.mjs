// Universal document ingestion tests — detection, honest support levels,
// real parsers, and metadata extraction.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  FORMAT_CATALOGUE,
  FORMAT_CATEGORIES,
  formatEntry,
  parsedFormatIds,
  detectFormat,
  ingestDocument,
  extractImageDimensions,
  previewDocument,
  isReferenceable,
} from '../src/documents.js'

// --- catalogue -------------------------------------------------------------

test('the catalogue covers every category the directive names', () => {
  const categories = new Set(FORMAT_CATALOGUE.map((entry) => entry.category))
  for (const required of FORMAT_CATEGORIES) {
    assert.ok(categories.has(required), `${required} category must exist in the catalogue`)
  }
})

test('every catalogue entry has an honest support level and capabilities', () => {
  for (const entry of FORMAT_CATALOGUE) {
    assert.ok(['full', 'metadata', 'unsupported'].includes(entry.support), `${entry.id} has invalid support ${entry.support}`)
    assert.ok(entry.label && entry.mime && entry.category)
    assert.ok(Array.isArray(entry.capabilities))
    if (entry.support === 'full') assert.ok(entry.capabilities.includes('text'), `${entry.id} full support must extract text`)
    if (entry.support === 'unsupported') assert.equal(entry.capabilities.length, 0)
  }
})

test('the binary office formats are marked unsupported, not faked', () => {
  for (const id of ['docx', 'xlsx', 'pptx', 'doc', 'odt', 'ods', 'odp', 'fbx', 'usd', 'usdz']) {
    assert.equal(formatEntry(id).support, 'unsupported', `${id} must not claim support`)
  }
})

test('parsedFormatIds returns only the formats with a real parser', () => {
  const parsed = parsedFormatIds()
  assert.ok(parsed.includes('json'))
  assert.ok(parsed.includes('csv'))
  assert.ok(parsed.includes('md'))
  assert.ok(!parsed.includes('docx'))
  assert.ok(!parsed.includes('xlsx'))
})

// --- detection -------------------------------------------------------------

test('detectFormat identifies a PNG by its signature', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  const detected = detectFormat(png, 'ignored.bin')
  assert.equal(detected.id, 'png')
  assert.equal(detected.detectedBy, 'signature')
})

test('detectFormat identifies a JPEG by its signature', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])
  assert.equal(detectFormat(jpeg, 'x').id, 'jpeg')
})

test('detectFormat identifies a PDF by its signature', () => {
  const pdf = Buffer.from('%PDF-1.4 something')
  assert.equal(detectFormat(pdf, 'x').id, 'pdf')
})

test('detectFormat maps a PK zip container to the office format by extension', () => {
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])
  assert.equal(detectFormat(zip, 'report.docx').id, 'docx')
  assert.equal(detectFormat(zip, 'data.xlsx').id, 'xlsx')
  assert.equal(detectFormat(zip, 'slides.pptx').id, 'pptx')
})

test('detectFormat identifies an MP4 by its ftyp box', () => {
  const mp4 = Buffer.alloc(16)
  mp4.write('ftypisom', 4)
  assert.equal(detectFormat(mp4, 'x').id, 'mp4')
})

test('detectFormat falls back to the extension for text formats', () => {
  assert.equal(detectFormat(Buffer.from('hello'), 'notes.md').id, 'md')
  assert.equal(detectFormat(Buffer.from('{}'), 'data.json').id, 'json')
  assert.equal(detectFormat(Buffer.from('a,b'), 'table.csv').id, 'csv')
})

test('detectFormat treats unrecognised bytes as unknown', () => {
  const random = Buffer.from([0x00, 0x01, 0x02, 0x03, 0xff, 0xfe])
  assert.equal(detectFormat(random, 'blob.bin').id, 'unknown')
})

// --- ingestion: real parsers ----------------------------------------------

test('ingestDocument parses JSON into text and a structure', () => {
  const doc = ingestDocument({ buffer: Buffer.from('{"name":"ragam","tags":["a","b"]}'), filename: 'ragam.json' })
  assert.equal(doc.format, 'json')
  assert.equal(doc.support, 'full')
  assert.equal(doc.text, '{"name":"ragam","tags":["a","b"]}')
  assert.equal(doc.structure.type, 'object')
  assert.deepEqual(doc.structure.keys, ['name', 'tags'])
  assert.ok(isReferenceable(doc))
})

test('ingestDocument parses CSV into a table', () => {
  const doc = ingestDocument({ buffer: Buffer.from('name,age\nAda,36\nGrace,45'), filename: 'people.csv' })
  assert.equal(doc.format, 'csv')
  assert.equal(doc.tables.length, 1)
  assert.deepEqual(doc.tables[0].columns, ['name', 'age'])
  assert.equal(doc.tables[0].rows.length, 2)
  assert.equal(doc.structure.rowCount, 2)
})

test('ingestDocument parses TSV and respects quotes in CSV', () => {
  const tsv = ingestDocument({ buffer: Buffer.from('a\tb\n1\t2'), filename: 'x.tsv' })
  assert.deepEqual(tsv.tables[0].columns, ['a', 'b'])
  const quoted = ingestDocument({ buffer: Buffer.from('a,b\n"x,1",2'), filename: 'q.csv' })
  assert.equal(quoted.tables[0].rows[0][0], 'x,1')
})

test('ingestDocument extracts headings from Markdown', () => {
  const doc = ingestDocument({ buffer: Buffer.from('# Title\n\n## Section\n\nbody'), filename: 'doc.md' })
  assert.deepEqual(doc.headings, ['Title', 'Section'])
})

test('ingestDocument extracts text and headings from HTML', () => {
  const doc = ingestDocument({ buffer: Buffer.from('<html><h1>Hi</h1><p>Text</p><script>bad()</script></html>'), filename: 'page.html' })
  assert.deepEqual(doc.headings, ['Hi'])
  assert.match(doc.text, /Text/)
  assert.doesNotMatch(doc.text, /bad\(\)/, 'script contents are stripped')
})

test('ingestDocument parses XML into tags and text', () => {
  const doc = ingestDocument({ buffer: Buffer.from('<root><item>one</item><item>two</item></root>'), filename: 'd.xml' })
  assert.ok(doc.structure.tags.includes('root'))
  assert.ok(doc.structure.tags.includes('item'))
  assert.match(doc.text, /one/)
})

test('ingestDocument parses OBJ into vertex/face counts', () => {
  const obj = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\no Cube'
  const doc = ingestDocument({ buffer: Buffer.from(obj), filename: 'cube.obj' })
  assert.equal(doc.structure.vertices, 3)
  assert.equal(doc.structure.faces, 1)
  assert.equal(doc.structure.objects, 1)
})

test('ingestDocument parses INI into sections', () => {
  const doc = ingestDocument({ buffer: Buffer.from('[server]\nhost=localhost\nport=8080\n[db]\nname=ragam'), filename: 'conf.ini' })
  assert.deepEqual(doc.headings.sort(), ['db', 'server'])
  assert.equal(doc.structure.sections.server.host, 'localhost')
})

test('ingestDocument parses plain text and code files as text', () => {
  for (const [name, id] of [['a.txt', 'txt'], ['a.py', 'py'], ['a.sql', 'sql'], ['a.log', 'log'], ['a.js', 'js']]) {
    const doc = ingestDocument({ buffer: Buffer.from('some content here'), filename: name })
    assert.equal(doc.format, id)
    assert.equal(doc.text, 'some content here')
    assert.ok(isReferenceable(doc))
  }
})

test('ingestDocument parses YAML and TOML as structured text', () => {
  const yaml = ingestDocument({ buffer: Buffer.from('name: ragam\nversion: 1'), filename: 'x.yaml' })
  assert.equal(yaml.format, 'yaml')
  assert.ok(yaml.structure.keys.includes('name'))
  const toml = ingestDocument({ buffer: Buffer.from('[package]\nname = "ragam"'), filename: 'x.toml' })
  assert.equal(toml.format, 'toml')
})

// --- ingestion: metadata and honest refusal --------------------------------

test('ingestDocument extracts image dimensions for PNG', () => {
  const png = Buffer.alloc(24)
  png.writeUInt32BE(800, 16)
  png.writeUInt32BE(600, 20)
  png[0] = 0x89; png[1] = 0x50; png[2] = 0x4e; png[3] = 0x47
  const doc = ingestDocument({ buffer: png, filename: 'pic.png' })
  assert.equal(doc.support, 'metadata')
  assert.deepEqual(doc.dimensions, { width: 800, height: 600 })
  assert.equal(doc.text, null)
})

test('ingestDocument extracts JPEG dimensions', () => {
  // A minimal valid JPEG: SOI, APP0 (length 4), SOF0 with height/width.
  const jpeg = Buffer.from([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, // APP0, length 4
    0xff, 0xc0, 0x00, 0x11, 0x08, // SOF0, length 17, precision 8
    0x00, 0x18, // height 24
    0x00, 0x20, // width 32
    0x03,
  ])
  const doc = ingestDocument({ buffer: jpeg, filename: 'pic.jpg' })
  assert.equal(doc.dimensions.width, 0x20)
  assert.equal(doc.dimensions.height, 0x18)
})

test('ingestDocument refuses an unsupported format with a clear warning', () => {
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])
  const doc = ingestDocument({ buffer: zip, filename: 'report.docx' })
  assert.equal(doc.support, 'unsupported')
  assert.equal(doc.text, null)
  assert.ok(doc.warnings[0].includes('No parser'))
  assert.equal(doc.originalPreserved, true)
})

test('ingestDocument preserves the original filename and never mutates source', () => {
  const buffer = Buffer.from('{"a":1}')
  const doc = ingestDocument({ buffer, filename: 'keep-name.json' })
  assert.equal(doc.filename, 'keep-name.json')
  assert.equal(doc.id, 'keep-name.json')
  assert.equal(doc.originalPreserved, true)
})

// --- helpers ---------------------------------------------------------------

test('extractImageDimensions returns null for non-images', () => {
  assert.equal(extractImageDimensions(Buffer.from('hello'), 'txt'), null)
})

test('previewDocument returns a truncated text preview', () => {
  const doc = ingestDocument({ buffer: Buffer.from('x'.repeat(500)), filename: 'big.txt' })
  const preview = previewDocument(doc, 100)
  assert.equal(preview.length, 101, '100 chars plus the ellipsis')
  assert.ok(preview.endsWith('…'))
})

test('previewDocument returns null when there is no text', () => {
  const doc = ingestDocument({ buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]), filename: 'p.png' })
  assert.equal(previewDocument(doc), null)
})

test('isReferenceable is false for metadata-only documents', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  const doc = ingestDocument({ buffer: png, filename: 'p.png' })
  assert.equal(isReferenceable(doc), false)
})
