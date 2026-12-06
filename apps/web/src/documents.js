// Universal document ingestion — pure logic.
//
// This is the ingestion layer of the universal document workflow (directive
// §7). It identifies files by CONTENT SIGNATURE first and filename second,
// classifies each format honestly, and runs a real parser where one exists.
//
// The honesty rule is enforced structurally: every format in the catalogue
// carries a `support` level —
//   'full'        a real parser runs and extracts text/structure
//   'metadata'    only metadata (size, type, dimensions) is extracted
//   'unsupported' no parser; ingestion refuses with a clear reason
// A format is never claimed as supported beyond what its parser does. Binary
// office formats (DOCX/XLSX/PPTX), scanned/OCR, and proprietary 3D/audio/
// video containers are marked honestly; PDF text extraction is provided by
// the web layer's pdfjs adapter and is wired in separately.

// Native web byte handling: Buffer is not a browser global.
const bytesOf = value => {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  return new TextEncoder().encode(value ?? '')
}
const decode = (bytes, encoding = 'utf-8') => new TextDecoder(encoding).decode(bytes)

// --- format catalogue ------------------------------------------------------

/** The category of a document format. */
export const FORMAT_CATEGORIES = Object.freeze([
  'text', 'spreadsheet', 'presentation', 'image', 'audio', 'video', '3d', 'code',
])

/**
 * The target compatibility catalogue. Each entry declares what the engine
 * actually does with the format. `support` is the honest capability level;
 * `capabilities` lists what the parser extracts when support is 'full'.
 */
export const FORMAT_CATALOGUE = Object.freeze([
  // Text and documents
  { id: 'txt', label: 'Plain text', category: 'text', extensions: ['txt'], mime: 'text/plain', support: 'full', capabilities: ['text'] },
  { id: 'md', label: 'Markdown', category: 'text', extensions: ['md', 'markdown'], mime: 'text/markdown', support: 'full', capabilities: ['text', 'headings'] },
  { id: 'rtf', label: 'Rich Text', category: 'text', extensions: ['rtf'], mime: 'application/rtf', support: 'metadata', capabilities: [] },
  { id: 'pdf', label: 'PDF', category: 'text', extensions: ['pdf'], mime: 'application/pdf', support: 'metadata', capabilities: [] },
  { id: 'doc', label: 'Word (legacy)', category: 'text', extensions: ['doc'], mime: 'application/msword', support: 'unsupported', capabilities: [] },
  { id: 'docx', label: 'Word', category: 'text', extensions: ['docx'], mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', support: 'unsupported', capabilities: [] },
  { id: 'odt', label: 'OpenDocument Text', category: 'text', extensions: ['odt'], mime: 'application/vnd.oasis.opendocument.text', support: 'unsupported', capabilities: [] },
  { id: 'html', label: 'HTML', category: 'text', extensions: ['html', 'htm'], mime: 'text/html', support: 'full', capabilities: ['text', 'headings'] },
  { id: 'xml', label: 'XML', category: 'text', extensions: ['xml'], mime: 'application/xml', support: 'full', capabilities: ['text', 'structure'] },
  { id: 'json', label: 'JSON', category: 'text', extensions: ['json'], mime: 'application/json', support: 'full', capabilities: ['text', 'structure'] },
  { id: 'csv', label: 'CSV', category: 'spreadsheet', extensions: ['csv'], mime: 'text/csv', support: 'full', capabilities: ['text', 'tables'] },
  // Spreadsheets
  { id: 'xls', label: 'Excel (legacy)', category: 'spreadsheet', extensions: ['xls'], mime: 'application/vnd.ms-excel', support: 'unsupported', capabilities: [] },
  { id: 'xlsx', label: 'Excel', category: 'spreadsheet', extensions: ['xlsx', 'xlsm'], mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', support: 'unsupported', capabilities: [] },
  { id: 'ods', label: 'OpenDocument Spreadsheet', category: 'spreadsheet', extensions: ['ods'], mime: 'application/vnd.oasis.opendocument.spreadsheet', support: 'unsupported', capabilities: [] },
  { id: 'tsv', label: 'TSV', category: 'spreadsheet', extensions: ['tsv'], mime: 'text/tab-separated-values', support: 'full', capabilities: ['text', 'tables'] },
  // Presentations
  { id: 'ppt', label: 'PowerPoint (legacy)', category: 'presentation', extensions: ['ppt'], mime: 'application/vnd.ms-powerpoint', support: 'unsupported', capabilities: [] },
  { id: 'pptx', label: 'PowerPoint', category: 'presentation', extensions: ['pptx'], mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', support: 'unsupported', capabilities: [] },
  { id: 'odp', label: 'OpenDocument Presentation', category: 'presentation', extensions: ['odp'], mime: 'application/vnd.oasis.opendocument.presentation', support: 'unsupported', capabilities: [] },
  // Images
  { id: 'png', label: 'PNG', category: 'image', extensions: ['png'], mime: 'image/png', support: 'metadata', capabilities: ['dimensions'] },
  { id: 'jpeg', label: 'JPEG', category: 'image', extensions: ['jpg', 'jpeg'], mime: 'image/jpeg', support: 'metadata', capabilities: ['dimensions'] },
  { id: 'webp', label: 'WebP', category: 'image', extensions: ['webp'], mime: 'image/webp', support: 'metadata', capabilities: ['dimensions'] },
  { id: 'gif', label: 'GIF', category: 'image', extensions: ['gif'], mime: 'image/gif', support: 'metadata', capabilities: ['dimensions'] },
  { id: 'bmp', label: 'BMP', category: 'image', extensions: ['bmp'], mime: 'image/bmp', support: 'metadata', capabilities: ['dimensions'] },
  { id: 'tiff', label: 'TIFF', category: 'image', extensions: ['tif', 'tiff'], mime: 'image/tiff', support: 'metadata', capabilities: [] },
  { id: 'svg', label: 'SVG', category: 'image', extensions: ['svg'], mime: 'image/svg+xml', support: 'full', capabilities: ['text', 'structure'] },
  { id: 'heic', label: 'HEIC', category: 'image', extensions: ['heic', 'heif'], mime: 'image/heic', support: 'unsupported', capabilities: [] },
  // Audio
  { id: 'wav', label: 'WAV', category: 'audio', extensions: ['wav'], mime: 'audio/wav', support: 'metadata', capabilities: [] },
  { id: 'mp3', label: 'MP3', category: 'audio', extensions: ['mp3'], mime: 'audio/mpeg', support: 'metadata', capabilities: [] },
  { id: 'aac', label: 'AAC', category: 'audio', extensions: ['aac'], mime: 'audio/aac', support: 'metadata', capabilities: [] },
  { id: 'm4a', label: 'M4A', category: 'audio', extensions: ['m4a'], mime: 'audio/mp4', support: 'metadata', capabilities: [] },
  { id: 'flac', label: 'FLAC', category: 'audio', extensions: ['flac'], mime: 'audio/flac', support: 'metadata', capabilities: [] },
  { id: 'ogg', label: 'OGG', category: 'audio', extensions: ['ogg'], mime: 'audio/ogg', support: 'metadata', capabilities: [] },
  // Video
  { id: 'mp4', label: 'MP4', category: 'video', extensions: ['mp4'], mime: 'video/mp4', support: 'metadata', capabilities: [] },
  { id: 'mov', label: 'QuickTime', category: 'video', extensions: ['mov'], mime: 'video/quicktime', support: 'metadata', capabilities: [] },
  { id: 'mkv', label: 'Matroska', category: 'video', extensions: ['mkv'], mime: 'video/x-matroska', support: 'metadata', capabilities: [] },
  { id: 'webm', label: 'WebM', category: 'video', extensions: ['webm'], mime: 'video/webm', support: 'metadata', capabilities: [] },
  { id: 'avi', label: 'AVI', category: 'video', extensions: ['avi'], mime: 'video/x-msvideo', support: 'metadata', capabilities: [] },
  // 3D and design
  { id: 'glb', label: 'GLB', category: '3d', extensions: ['glb'], mime: 'model/gltf-binary', support: 'metadata', capabilities: [] },
  { id: 'gltf', label: 'glTF', category: '3d', extensions: ['gltf'], mime: 'model/gltf+json', support: 'full', capabilities: ['text', 'structure'] },
  { id: 'obj', label: 'OBJ', category: '3d', extensions: ['obj'], mime: 'text/plain', support: 'full', capabilities: ['text', 'structure'] },
  { id: 'stl', label: 'STL', category: '3d', extensions: ['stl'], mime: 'model/stl', support: 'metadata', capabilities: [] },
  { id: 'ply', label: 'PLY', category: '3d', extensions: ['ply'], mime: 'model/ply', support: 'metadata', capabilities: [] },
  { id: 'fbx', label: 'FBX', category: '3d', extensions: ['fbx'], mime: 'application/octet-stream', support: 'unsupported', capabilities: [] },
  { id: 'usd', label: 'USD', category: '3d', extensions: ['usd'], mime: 'application/octet-stream', support: 'unsupported', capabilities: [] },
  { id: 'usdz', label: 'USDZ', category: '3d', extensions: ['usdz'], mime: 'application/octet-stream', support: 'unsupported', capabilities: [] },
  { id: 'dxf', label: 'DXF', category: '3d', extensions: ['dxf'], mime: 'image/vnd.dxf', support: 'metadata', capabilities: [] },
  // Code and engineering
  { id: 'js', label: 'JavaScript', category: 'code', extensions: ['js'], mime: 'text/javascript', support: 'full', capabilities: ['text'] },
  { id: 'ts', label: 'TypeScript', category: 'code', extensions: ['ts'], mime: 'text/typescript', support: 'full', capabilities: ['text'] },
  { id: 'py', label: 'Python', category: 'code', extensions: ['py'], mime: 'text/x-python', support: 'full', capabilities: ['text'] },
  { id: 'c', label: 'C', category: 'code', extensions: ['c'], mime: 'text/x-c', support: 'full', capabilities: ['text'] },
  { id: 'cpp', label: 'C++', category: 'code', extensions: ['cpp', 'cc', 'hpp'], mime: 'text/x-c++', support: 'full', capabilities: ['text'] },
  { id: 'java', label: 'Java', category: 'code', extensions: ['java'], mime: 'text/x-java', support: 'full', capabilities: ['text'] },
  { id: 'rs', label: 'Rust', category: 'code', extensions: ['rs'], mime: 'text/rust', support: 'full', capabilities: ['text'] },
  { id: 'm', label: 'MATLAB/ObjC', category: 'code', extensions: ['m'], mime: 'text/x-matlab', support: 'full', capabilities: ['text'] },
  { id: 'ipynb', label: 'Jupyter Notebook', category: 'code', extensions: ['ipynb'], mime: 'application/json', support: 'full', capabilities: ['text', 'structure'] },
  { id: 'yaml', label: 'YAML', category: 'code', extensions: ['yaml', 'yml'], mime: 'application/yaml', support: 'full', capabilities: ['text', 'structure'] },
  { id: 'toml', label: 'TOML', category: 'code', extensions: ['toml'], mime: 'application/toml', support: 'full', capabilities: ['text', 'structure'] },
  { id: 'sql', label: 'SQL', category: 'code', extensions: ['sql'], mime: 'application/sql', support: 'full', capabilities: ['text'] },
  { id: 'log', label: 'Log', category: 'code', extensions: ['log'], mime: 'text/plain', support: 'full', capabilities: ['text'] },
  { id: 'ini', label: 'INI', category: 'code', extensions: ['ini', 'cfg', 'conf'], mime: 'text/plain', support: 'full', capabilities: ['text', 'structure'] },
])

/** Look up a catalogue entry by id. */
export function formatEntry(id) {
  return FORMAT_CATALOGUE.find((entry) => entry.id === id) ?? null
}

/** The list of format ids that have a real ('full') parser. */
export function parsedFormatIds() {
  return FORMAT_CATALOGUE.filter((entry) => entry.support === 'full').map((entry) => entry.id)
}

// --- content-signature detection -------------------------------------------

/** Magic-byte signatures. Each entry: [offset, bytes] -> format id. */
const SIGNATURES = [
  { id: 'png', at: 0, bytes: [0x89, 0x50, 0x4e, 0x47] },
  { id: 'jpeg', at: 0, bytes: [0xff, 0xd8, 0xff] },
  { id: 'gif', at: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  { id: 'webp', at: 0, bytes: [0x52, 0x49, 0x46, 0x46] }, // RIFF....WEBP checked below
  { id: 'bmp', at: 0, bytes: [0x42, 0x4d] },
  { id: 'pdf', at: 0, bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { id: 'zip', at: 0, bytes: [0x50, 0x4b, 0x03, 0x04] }, // PK.. (docx/xlsx/pptx/odt)
  { id: 'mp4', at: 4, bytes: [0x66, 0x74, 0x79, 0x70] }, // ....ftyp
  { id: 'webm', at: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3] },
  { id: 'mkv', at: 0, bytes: [0x1a, 0x45, 0xdf, 0xa3] },
  { id: 'ogg', at: 0, bytes: [0x4f, 0x67, 0x67, 0x53] }, // OggS
  { id: 'flac', at: 0, bytes: [0x66, 0x4c, 0x61, 0x43] }, // fLaC
  { id: 'wav', at: 0, bytes: [0x52, 0x49, 0x46, 0x46] }, // RIFF....WAVE
  { id: 'aac', at: 0, bytes: [0xff, 0xf1] },
  { id: 'm4a', at: 4, bytes: [0x66, 0x74, 0x79, 0x70] },
  { id: 'glb', at: 0, bytes: [0x67, 0x6c, 0x54, 0x46] }, // glTF
  { id: 'usdz', at: 4, bytes: [0x75, 0x73, 0x64, 0x7a] }, // usdz
]

/** Detect a format from the buffer's magic bytes, then the filename. */
export function detectFormat(buffer, filename = '') {
  const buf = bytesOf(buffer)
  const ext = (filename.split('.').pop() ?? '').toLowerCase()

  // Content signature first.
  for (const sig of SIGNATURES) {
    if (buf.length > sig.at + sig.bytes.length) {
      const match = sig.bytes.every((byte, i) => buf[sig.at + i] === byte)
      if (!match) continue
      // Disambiguate containers that share a signature.
      if (sig.id === 'webp' && decode(buf.slice(8, 12), 'ascii') !== 'WEBP') continue
      if (sig.id === 'wav' && decode(buf.slice(8, 12), 'ascii') !== 'WAVE') continue
      if (sig.id === 'zip') {
        // PK.. is a container: map by extension to the office format.
        return resolveZipContainer(ext)
      }
      if (sig.id === 'mp4' || sig.id === 'm4a') {
        const brand = decode(buf.slice(8, 12), 'ascii')
        if (sig.id === 'm4a' && /^(M4A|mp42|mp41|isom)/i.test(brand)) return { ...formatEntry('m4a'), detectedBy: 'signature' }
        if (sig.id === 'mp4') return { ...formatEntry('mp4'), detectedBy: 'signature' }
      }
      const entry = formatEntry(sig.id)
      if (entry) return { ...entry, detectedBy: 'signature' }
    }
  }

  // Fall back to the filename extension.
  const byExt = FORMAT_CATALOGUE.find((entry) => entry.extensions.includes(ext))
  if (byExt) return { ...byExt, detectedBy: 'extension' }

  // Default: treat as plain text if it looks like text, else unknown.
  const looksText = buf.length > 0 && buf.slice(0, 1024).every((byte) => byte === 0x09 || byte === 0x0a || byte === 0x0d || (byte >= 0x20 && byte < 0x7f) || byte >= 0x80)
  if (looksText) return { ...formatEntry('txt'), detectedBy: 'content' }
  return { ...formatEntry('unknown'), detectedBy: 'none', id: 'unknown', label: 'Unknown', category: 'text', mime: 'application/octet-stream', support: 'unsupported', capabilities: [] }
}

/** Map a ZIP container (docx/xlsx/pptx/odt) by extension. */
function resolveZipContainer(ext) {
  if (ext === 'docx') return { ...formatEntry('docx'), detectedBy: 'signature' }
  if (ext === 'xlsx' || ext === 'xlsm') return { ...formatEntry('xlsx'), detectedBy: 'signature' }
  if (ext === 'pptx') return { ...formatEntry('pptx'), detectedBy: 'signature' }
  if (ext === 'odt') return { ...formatEntry('odt'), detectedBy: 'signature' }
  if (ext === 'ods') return { ...formatEntry('ods'), detectedBy: 'signature' }
  if (ext === 'odp') return { ...formatEntry('odp'), detectedBy: 'signature' }
  return { ...formatEntry('zip' in FORMAT_CATALOGUE ? 'zip' : 'unknown'), detectedBy: 'signature' }
}

// --- ingestion -------------------------------------------------------------

/**
 * Ingest a document: detect its format and run the appropriate parser.
 *
 * @param {object} input
 * @param {Buffer} input.buffer the file bytes
 * @param {string} input.filename the original filename (never overwritten)
 * @returns {object} a Document model:
 *   { id, filename, format, label, category, mime, support, detectedBy,
 *     size, capabilities, text, tables, headings, structure, dimensions,
 *     warnings, originalPreserved }
 */
export function ingestDocument({ buffer, filename }) {
  const buf = bytesOf(buffer)
  const detected = detectFormat(buf, filename)
  const warnings = []

  const base = {
    id: filename || 'document',
    filename,
    format: detected.id,
    label: detected.label,
    category: detected.category,
    mime: detected.mime,
    support: detected.support,
    detectedBy: detected.detectedBy,
    size: buf.length,
    capabilities: detected.capabilities,
    originalPreserved: true, // the ingestion never mutates the source bytes
  }

  if (detected.support === 'unsupported') {
    warnings.push(`No parser is implemented for ${detected.label} (.${(filename.split('.').pop() ?? '').toLowerCase()}). The file is identified but not parsed.`)
    return { ...base, text: null, tables: [], headings: [], structure: null, dimensions: null, warnings }
  }

  if (detected.support === 'metadata') {
    const meta = extractMetadata(buf, detected.id)
    return { ...base, text: null, tables: [], headings: [], structure: null, dimensions: meta.dimensions ?? null, warnings }
  }

  // 'full' — run the real parser.
  const parsed = parseDocument(buf, detected.id)
  return { ...base, ...parsed, warnings }
}

/** Extract metadata (currently image dimensions) for metadata-only formats. */
function extractMetadata(buf, formatId) {
  const dimensions = extractImageDimensions(buf, formatId)
  return { dimensions }
}

/** Dispatch to the parser for a 'full' format. */
function parseDocument(buf, formatId) {
  const text = decode(buf)
  switch (formatId) {
    case 'json':
      return parseJson(text)
    case 'csv':
      return parseDelimited(text, ',')
    case 'tsv':
      return parseDelimited(text, '\t')
    case 'xml':
      return parseXml(text)
    case 'html':
      return parseHtml(text)
    case 'md':
      return parseMarkdown(text)
    case 'svg':
    case 'gltf':
      return parseJson(text) // both are JSON-based
    case 'obj':
      return parseObj(text)
    case 'ini':
      return parseIni(text)
    case 'ipynb':
      return parseJson(text)
    case 'yaml':
    case 'toml':
      return { text, tables: [], headings: [], structure: extractLooseStructure(text), dimensions: null }
    default:
      // All other 'full' formats (txt, code, sql, log) are plain text.
      return { text, tables: [], headings: [], structure: null, dimensions: null }
  }
}

// --- parsers ---------------------------------------------------------------

/** Parse JSON, extracting text and a structural summary. */
function parseJson(text) {
  let value
  try {
    value = JSON.parse(text)
  } catch (error) {
    return { text, tables: [], headings: [], structure: null, dimensions: null, warnings: [`Invalid JSON: ${error.message}`] }
  }
  return { text, tables: [], headings: [], structure: jsonStructure(value), dimensions: null }
}

/** A structural summary of a JSON value. */
function jsonStructure(value) {
  if (Array.isArray(value)) return { type: 'array', length: value.length, items: value.slice(0, 5).map(jsonStructure) }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value)
    return { type: 'object', keys, properties: keys.slice(0, 10).map((key) => ({ key, type: jsonType(value[key]) })) }
  }
  return { type: jsonType(value) }
}
function jsonType(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/** Parse a delimited format (CSV/TSV) into tables. */
function parseDelimited(text, delimiter) {
  const rows = splitDelimited(text, delimiter)
  const table = { columns: rows[0] ?? [], rows: rows.slice(1) }
  return { text, tables: [table], headings: table.columns, structure: { type: 'table', columns: table.columns, rowCount: table.rows.length }, dimensions: null }
}

/** Split delimited text respecting quotes. */
function splitDelimited(text, delimiter) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (inQuotes) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (char === '"') inQuotes = false
      else field += char
    } else if (char === '"') inQuotes = true
    else if (char === delimiter) { row.push(field); field = '' }
    else if (char === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (char !== '\r') field += char
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows.filter((r) => r.length && !(r.length === 1 && r[0] === ''))
}

/** A lightweight XML parse: extract text, tags, and a tree. */
function parseXml(text) {
  const tags = [...text.matchAll(/<\/?([a-zA-Z][\w:-]*)/g)].map((m) => m[1])
  const stripped = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  const uniqueTags = [...new Set(tags)]
  return { text: stripped, tables: [], headings: uniqueTags, structure: { type: 'xml', tags: uniqueTags }, dimensions: null }
}

/** HTML: extract text and headings (h1–h6). */
function parseHtml(text) {
  const headings = [...text.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi)]
    .map((m) => stripTags(m[2]).trim())
    .filter(Boolean)
  const stripped = text.replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return { text: stripped, tables: [], headings, structure: { type: 'html', headingCount: headings.length }, dimensions: null }
}

function stripTags(text) {
  return String(text).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
}

/** Markdown: extract text and headings. */
function parseMarkdown(text) {
  const headings = [...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => m[1].trim())
  return { text, tables: [], headings, structure: { type: 'markdown', headingCount: headings.length }, dimensions: null }
}

/** OBJ: extract text and a structural summary (vertex/face counts). */
function parseObj(text) {
  const lines = text.split('\n')
  let vertices = 0
  let faces = 0
  let elements = 0
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('v ')) vertices++
    else if (trimmed.startsWith('f ')) faces++
    else if (trimmed.startsWith('o ') || trimmed.startsWith('g ')) elements++
  }
  return { text, tables: [], headings: [], structure: { type: 'obj', vertices, faces, objects: elements }, dimensions: null }
}

/** INI: extract text and a key/section structure. */
function parseIni(text) {
  const sections = {}
  let current = '__root__'
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) { current = trimmed.slice(1, -1); sections[current] = {}; continue }
    const eq = trimmed.indexOf('=')
    if (eq > 0 && sections[current]) sections[current][trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim()
  }
  return { text, tables: [], headings: Object.keys(sections), structure: { type: 'ini', sections }, dimensions: null }
}

/** A loose key/value structure for YAML/TOML (text is preserved verbatim). */
function extractLooseStructure(text) {
  const keys = [...text.matchAll(/^[\s]*([A-Za-z_][\w-]*)\s*[:=]/gm)].map((m) => m[1])
  return { type: 'structured-text', keys: [...new Set(keys)] }
}

// --- image dimensions ------------------------------------------------------

/** Extract pixel dimensions from common image headers. */
export function extractImageDimensions(buf, formatId) {
  if (!(buf instanceof Uint8Array)) return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  try {
    if (formatId === 'png' && buf.length >= 24) {
      return { width: view.getUint32(16), height: view.getUint32(20) }
    }
    if (formatId === 'jpeg') {
      let offset = 2
      while (offset < buf.length) {
        if (buf[offset] !== 0xff) { offset++; continue }
        const marker = buf[offset + 1]
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) }
        }
        const length = view.getUint16(offset + 2)
        offset += 2 + length
      }
    }
    if (formatId === 'gif' && buf.length > 10) {
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
    }
    if (formatId === 'bmp' && buf.length > 22) {
      return { width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)) }
    }
    if (formatId === 'webp' && buf.length > 30) {
      const chunk = decode(buf.slice(12, 16), 'ascii')
      if (chunk === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
      if (chunk === 'VP8L') return { width: (view.getUint16(24, true) & 0x3fff) + 1, height: ((view.getUint16(24, true) >> 14) & 0x3fff) + 1 }
      if (chunk === 'VP8X') return { width: (view.getUint32(24, true) & 0xffffff) + 1, height: (view.getUint32(27, true) & 0xffffff) + 1 }
    }
  } catch {
    return null
  }
  return null
}

// --- helpers ---------------------------------------------------------------

/** A short text preview of a document (first N chars of extracted text). */
export function previewDocument(doc, max = 240) {
  if (!doc.text) return null
  const text = doc.text.replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** Whether a document can be referenced in a generation workflow (has usable text). */
export function isReferenceable(doc) {
  return Boolean(doc.text && doc.text.trim())
}
