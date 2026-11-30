// Document-aware generation (directive §8).
//
// This is the layer that turns an uploaded document into generation context.
// It is deliberately honest about the difference between:
//   - ingestion      — the document was parsed (documents.js)
//   - understanding  — the parser extracted text/tables/structure
//   - reference      — the document is attached to a generation as context
//   - generation    — the provider actually produces output
//
// A document is attached to a generation only when it is referenceable (its
// parser produced extractable text) AND the user referenced it. The module
// never claims the generation "understands" a document: it attaches the
// document's extracted content as reference conditioning and records exactly
// what was attached, so the UI can state the truth about what went in.

import { isReferenceable, previewDocument } from './documents.js'

// Cap the amount of extracted text attached to a single generation, so a very
// large document cannot bloat the request or be silently truncated without a
// note. The cap is recorded in the reference so the UI can say so.
export const MAX_REFERENCE_CHARS = 4000

/**
 * Build a reference from a parsed document.
 *
 * Returns null when the document is not referenceable — a binary format the
 * parser cannot read, a document with no extractable text, or one the user
 * did not explicitly include. References are never created for unsupported
 * formats, because attaching an unparsed file would imply the generation
 * could use it (§8: don't imply a document provides capabilities its parser
 * doesn't support).
 *
 * @param {object} doc a Document model from documents.js ingestDocument
 * @param {object} [options]
 * @param {string} [options.label] what the reference is for (e.g. 'context')
 * @returns {object|null} a reference object, or null when not attachable
 */
export function buildReference(doc, options = {}) {
  if (!doc) return null
  if (doc.support !== 'full') return null // metadata-only or unsupported documents cannot condition a generation
  if (!isReferenceable(doc)) return null
  const text = doc.text ?? ''
  const truncated = text.length > MAX_REFERENCE_CHARS
  const reference = {
    id: doc.id,
    filename: doc.filename,
    label: options.label ?? doc.label,
    category: doc.category,
    format: doc.format,
    extractedChars: text.length,
    attachedChars: Math.min(text.length, MAX_REFERENCE_CHARS),
    truncated,
    // A short, human-readable preview of what was attached.
    excerpt: previewDocument(doc).slice(0, 120),
    // The extracted content actually attached as reference conditioning.
    content: truncated ? text.slice(0, MAX_REFERENCE_CHARS) : text,
    // Structure extracted by the parser, if any — surfaced, not hidden.
    hasTables: Boolean(doc.tables && doc.tables.length),
    tableCount: doc.tables?.length ?? 0,
    headingCount: doc.headings?.length ?? 0,
  }
  return reference
}

/**
 * Build the document references for a generation request from a list of
 * documents and the set of document ids the user referenced.
 *
 * Documents not in `referencedIds` are not attached, even if referenceable:
 * a reference is an explicit act of context selection, matching how the @
 * mention system selects context rather than granting permission (§9).
 *
 * @param {Array} docs all ingested documents
 * @param {Set<string>|Array<string>} referencedIds ids the user referenced
 * @returns {{references: Array, skipped: Array}}
 */
export function buildReferences(docs, referencedIds) {
  const ids = referencedIds instanceof Set ? referencedIds : new Set(referencedIds ?? [])
  const references = []
  const skipped = []
  for (const doc of docs ?? []) {
    if (!ids.has(doc.id)) continue
    const reference = buildReference(doc)
    if (reference) {
      references.push(reference)
    } else {
      // Record why the reference could not be attached, for honest UI.
      skipped.push({
        id: doc.id,
        filename: doc.filename,
        reason: doc.support === 'unsupported'
          ? `The ${doc.format} format cannot be parsed, so its content cannot be used as generation context.`
          : 'This document has no extractable text to attach as reference.',
      })
    }
  }
  return { references, skipped }
}

/**
 * Build the full generation request body for an image or video generation,
 * merging the user's prompt with the attached document references.
 *
 * The prompt is passed through unchanged. Document content is attached in a
 * structured `references` field — separate from the prompt — so the
 * generation step and the reference conditioning are not conflated. The
 * returned object records what was attached, so the UI can report it truthfully.
 *
 * @param {object} options
 * @param {string} options.prompt the user's prompt
 * @param {Array} options.docs ingested documents
 * @param {Set<string>|Array<string>} options.referencedIds referenced document ids
 * @param {object} [options.base] base request fields (model, size, …)
 * @returns {object} request body plus a `_referenceReport` for honest UI
 */
export function buildGenerationRequest({ prompt, docs, referencedIds, base = {} }) {
  const { references, skipped } = buildReferences(docs, referencedIds)
  const totalAttached = references.reduce((sum, ref) => sum + ref.attachedChars, 0)
  return {
    ...base,
    prompt,
    references,
    _referenceReport: {
      count: references.length,
      attachedChars: totalAttached,
      truncated: references.filter((ref) => ref.truncated).map((ref) => ref.filename),
      skipped,
    },
  }
}

/**
 * Extract the document ids referenced in a prompt from @ mention segments.
 *
 * A document reference is an @mention whose id resolves to an ingested
 * document. This reads the mention segments (the @ mention system's own
 * parsed output) and returns the set of resource ids that match documents.
 *
 * @param {Array} segments mention segments from mentions.js parsePrompt
 * @param {Array} docs ingested documents
 * @returns {Set<string>} referenced document ids
 */
export function referencedDocumentIds(segments, docs) {
  const ids = new Set()
  for (const segment of segments ?? []) {
    if (segment?.type === 'mention' && segment.category === 'resources') {
      const doc = (docs ?? []).find((d) => d.id === segment.id)
      if (doc && isReferenceable(doc)) ids.add(segment.id)
    }
  }
  return ids
}
