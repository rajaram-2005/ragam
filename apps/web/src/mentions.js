// The @ mention system — pure logic.
//
// A mention is a structured token embedded in a prompt, not free text. The
// composer keeps the prompt as a list of segments (text runs and mention
// tokens); the textarea shows the serialised form (`@label`) and the
// mention stays a distinct object so it can be validated, removed, replaced
// and shown with its category.
//
// The guiding rule: a mention SELECTS a context or capability. It does not
// grant permission and does not execute an action — arbitrary text beginning
// with @ is never treated as an authorized tool call. Only items the caller
// supplies as available (installed, enabled, authorized) appear as
// suggestions, so a disconnected service is never offered as if it were usable.

// --- categories ------------------------------------------------------------

/** The suggestion categories, in display order. */
export const MENTION_CATEGORIES = Object.freeze([
  'workspaces',
  'models',
  'tools',
  'resources',
  'services',
])

/** Human labels for each category. */
export const CATEGORY_LABELS = Object.freeze({
  workspaces: 'Apps & workspaces',
  models: 'Models',
  tools: 'Tools & capabilities',
  resources: 'Documents & assets',
  services: 'Connected services',
})

// --- segment model ---------------------------------------------------------

/**
 * Parse a serialised prompt into segments. Text runs and `@label` tokens are
 * split; a `@label` that matches a known mention (supplied via `known`) is
 * kept as a mention token, otherwise it is plain text so arbitrary typing is
 * never upgraded to a mention.
 *
 * @param {string} text the prompt text
 * @param {Array} [known] known mentions [{id,label,category,kind}] to recognise
 * @returns {Array} segments
 */
export function parsePrompt(text, known = []) {
  const value = String(text ?? '')
  if (!value) return []
  const raw = []
  // Split on @, keeping the @ with the following run.
  const parts = value.split('@')
  if (parts[0]) raw.push({ type: 'text', value: parts[0] })
  for (let i = 1; i < parts.length; i++) {
    const run = parts[i]
    const match = run.match(/^([^\s@]*)/)
    const token = match ? match[1] : run
    const rest = match ? run.slice(token.length) : ''
    const knownMention = known.find((m) => m.label === token)
    if (knownMention && token) {
      raw.push({ type: 'mention', ...knownMention })
      if (rest) raw.push({ type: 'text', value: rest })
    } else {
      raw.push({ type: 'text', value: '@' + run })
    }
  }
  return mergeText(raw)
}

/** Merge consecutive text segments so a prompt is one run per mention. */
function mergeText(segments) {
  const out = []
  for (const segment of segments) {
    const last = out[out.length - 1]
    if (segment.type === 'text' && last?.type === 'text') {
      last.value += segment.value
    } else {
      out.push({ ...segment })
    }
  }
  return out
}

/**
 * Serialise segments back to prompt text. Mentions render as `@label`.
 *
 * @param {Array} segments
 * @returns {string}
 */
export function serializePrompt(segments) {
  return (segments ?? [])
    .map((segment) => (segment.type === 'mention' ? `@${segment.label}` : segment.value ?? ''))
    .join('')
}

/** All mention tokens in a segment list. */
export function mentionsOf(segments) {
  return (segments ?? []).filter((segment) => segment.type === 'mention')
}

/** Whether any mention of a given kind is present. */
export function hasMentionKind(segments, kind) {
  return mentionsOf(segments).some((mention) => mention.kind === kind)
}

// --- trigger detection -----------------------------------------------------

/**
 * Find an active @ mention trigger at the caret. A trigger is an `@` followed
 * by a contiguous non-space, non-@ run up to the caret. Returns the query
 * (text after @) and the trigger's start/end offsets, or null when no trigger
 * is active.
 *
 * @param {string} text the current prompt text
 * @param {number} caret the caret position
 * @returns {{query:string, start:number, end:number}|null}
 */
export function findMentionTrigger(text, caret) {
  const value = String(text ?? '')
  const pos = Math.max(0, Math.min(caret ?? 0, value.length))
  // Walk back over the query run (non-space, non-@).
  let end = pos
  while (end > 0 && !/\s/.test(value[end - 1]) && value[end - 1] !== '@') end -= 1
  if (end === pos && pos > 0 && /\s/.test(value[pos - 1])) return null
  if (end === 0 || value[end - 1] !== '@') return null
  const start = end - 1
  const query = value.slice(start + 1, pos)
  return { query, start, end: pos }
}

/**
 * Insert a mention token, replacing an active trigger (the `@query` span) or
 * appending at the caret when no trigger is active.
 *
 * @param {Array} segments the current segments
 * @param {object} mention the mention to insert {id,label,category,kind}
 * @param {{query:string,start:number,end:number}|null} trigger
 * @returns {Array} new segments
 */
export function insertMention(segments, mention, trigger) {
  const current = segments ?? []
  if (trigger) {
    // Replace the text span covering the trigger with the mention, preserving
    // the rest of the surrounding text segments.
    const before = sliceText(current, 0, trigger.start)
    const after = sliceText(current, trigger.end, Infinity)
    return [...before, { type: 'mention', ...mention }, ...after]
  }
  // No trigger: append the mention at the end of the prompt.
  return [...current, { type: 'mention', ...mention }]
}

/** Extract the text/segments between two offsets, reconstructing text runs. */
function sliceText(segments, from, to) {
  const out = []
  let offset = 0
  for (const segment of segments) {
    const len = segment.type === 'mention' ? segment.label.length + 1 : (segment.value ?? '').length
    const segStart = offset
    const segEnd = offset + len
    offset = segEnd
    if (segEnd <= from) continue
    if (segStart >= to) break
    if (segment.type === 'mention') {
      // Only fully-included mentions are kept; partial overlaps become text.
      if (segStart >= from && segEnd <= to) out.push({ ...segment })
      else out.push({ type: 'text', value: `@${segment.label}` })
    } else {
      const sliceStart = Math.max(from, segStart) - segStart
      const sliceEnd = Math.min(to, segEnd) - segStart
      out.push({ type: 'text', value: segment.value.slice(sliceStart, sliceEnd) })
    }
  }
  return out.filter((segment) => segment.type === 'text' ? segment.value !== '' : true)
}

/**
 * Remove the mention token that ends at the given caret (for Backspace).
 * Returns the new segments and whether a mention was removed.
 *
 * @param {Array} segments
 * @param {number} caret
 * @returns {{segments:Array, removed:boolean}}
 */
export function removeMentionAt(segments, caret) {
  const current = segments ?? []
  // Find a mention whose serialised end position equals the caret.
  let offset = 0
  for (let i = 0; i < current.length; i++) {
    const segment = current[i]
    const len = segment.type === 'mention' ? segment.label.length + 1 : (segment.value ?? '').length
    if (segment.type === 'mention' && offset + len === caret) {
      const next = current.slice()
      next.splice(i, 1)
      return { segments: next, removed: true }
    }
    offset += len
  }
  return { segments: current, removed: false }
}

// --- suggestion catalogue --------------------------------------------------

/**
 * Build the suggestion catalogue for a workspace context. The caller supplies
 * what is actually available; this function groups and normalises it. Only
 * supplied items appear — a disconnected service is never offered.
 *
 * @param {object} context
 * @param {Array} [context.workspaces] app/workspace mentions
 * @param {Array} [context.models] model mentions
 * @param {Array} [context.tools] tool/capability mentions
 * @param {Array} [context.resources] document/asset mentions
 * @param {Array} [context.services] connected-service mentions
 * @returns {Array} categories [{id,label,items}]
 */
export function buildSuggestionSet(context = {}) {
  const groups = {
    workspaces: context.workspaces ?? [],
    models: context.models ?? [],
    tools: context.tools ?? [],
    resources: context.resources ?? [],
    services: context.services ?? [],
  }
  return MENTION_CATEGORIES
    .map((id) => ({
      id,
      label: CATEGORY_LABELS[id],
      items: (groups[id] ?? []).filter(Boolean).map(normaliseMention),
    }))
    .filter((category) => category.items.length > 0)
}

/** Ensure a suggestion has the shape the composer expects. */
function normaliseMention(item) {
  return {
    id: item.id ?? item.label,
    label: item.label,
    kind: item.kind ?? item.id ?? 'item',
    category: item.category,
    description: item.description ?? '',
  }
}

/**
 * Filter a suggestion set by a query string, matching against label and
 * description, case-insensitively. An empty query returns everything.
 *
 * @param {Array} categories
 * @param {string} query
 * @returns {Array} filtered categories (empty categories dropped)
 */
export function filterSuggestions(categories, query) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return categories
  return categories
    .map((category) => ({
      ...category,
      items: category.items.filter((item) =>
        item.label.toLowerCase().includes(q) || (item.description ?? '').toLowerCase().includes(q)),
    }))
    .filter((category) => category.items.length > 0)
}

/** A flat, ordered list of all suggestions across categories (for keyboard nav). */
export function flatSuggestions(categories) {
  return (categories ?? []).flatMap((category) => category.items)
}

/**
 * Move a keyboard selection within a list of length n.
 *
 * @param {number} current the current index (-1 for none)
 * @param {number} length the number of items
 * @param {'ArrowDown'|'ArrowUp'|'Home'|'End'} key
 * @returns {number} the next index
 */
export function moveSelection(current, length, key) {
  if (length <= 0) return -1
  if (key === 'ArrowDown') return current < 0 ? 0 : Math.min(length - 1, current + 1)
  if (key === 'ArrowUp') return current <= 0 ? 0 : current - 1
  if (key === 'Home') return 0
  if (key === 'End') return length - 1
  return current
}

/**
 * Find the flat index of the first suggestion matching a query, used to
 * pre-select a strong match (exact label, then prefix).
 *
 * @param {Array} categories
 * @param {string} query
 * @returns {number} index or -1
 */
export function firstMatchIndex(categories, query) {
  const flat = flatSuggestions(categories)
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return -1
  const exact = flat.findIndex((item) => item.label.toLowerCase() === q)
  if (exact >= 0) return exact
  const prefix = flat.findIndex((item) => item.label.toLowerCase().startsWith(q))
  return prefix
}
