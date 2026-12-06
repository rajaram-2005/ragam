import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  parsePrompt,
  serializePrompt,
  findMentionTrigger,
  insertMention,
  removeMentionAt,
  buildSuggestionSet,
  filterSuggestions,
  flatSuggestions,
  moveSelection,
  firstMatchIndex,
} from '../mentions.js'
import { Button } from './ui.jsx'

// The reusable, context-aware prompt composer.
//
// One composer serves RAGAM, Image Studio, Video Studio and the document
// workspace. It owns the prompt as structured segments (text + @ mention
// tokens), so a mention stays a distinct object that can be validated and
// removed rather than collapsing into free text. The @ autocomplete is
// keyboard-navigable and searchable, and the suggestion set is supplied by
// the workspace — irrelevant categories are never shown.
//
// A mention selects a context or capability. It does not grant permission and
// does not execute an action; the caller validates access at execution time.

/** Debounce a fast-changing value (the autocomplete query). */
function useDebounced(value, delay = 120) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(id)
  }, [value, delay])
  return debounced
}

export default function PromptComposer({
  workspace = 'chat',
  context = {},
  value = '',
  onChange,
  onGenerate,
  models = [],
  model,
  onModelChange,
  onAttachFiles,
  history = [],
  onHistorySelect,
  placeholder = 'Describe what to create…',
  generateLabel = 'Generate',
  busy = false,
  maxLength = 4000,
}) {
  // The suggestion catalogue for this workspace. Built once from the
  // supplied context; only available items appear.
  const categories = useMemo(() => buildSuggestionSet(context), [context])
  const allMentions = useMemo(() => flatSuggestions(categories), [categories])

  const [segments, setSegments] = useState(() => parsePrompt(value, allMentions))
  const [open, setOpen] = useState(false)
  const [index, setIndex] = useState(-1)
  const textareaRef = useRef(null)
  const fileInputRef = useRef(null)

  // Re-sync when an external value changes (e.g. history selection).
  useEffect(() => {
    setSegments(parsePrompt(value, allMentions))
  }, [value, allMentions])

  const text = serializePrompt(segments)

  const trigger = useMemo(() => {
    const caret = textareaRef.current?.selectionStart ?? text.length
    return findMentionTrigger(text, caret)
  }, [text])

  const query = trigger?.query ?? ''
  const debouncedQuery = useDebounced(query)
  const filtered = useMemo(
    () => (trigger ? filterSuggestions(categories, debouncedQuery) : []),
    [trigger, categories, debouncedQuery],
  )
  const flat = useMemo(() => flatSuggestions(filtered), [filtered])

  // Keep the selection index valid as the filtered list changes.
  useEffect(() => {
    if (!open) return
    setIndex((current) => {
      if (current >= flat.length) return flat.length - 1
      if (flat.length && current < 0) return firstMatchIndex(filtered, debouncedQuery)
      return current
    })
  }, [flat, open, filtered, debouncedQuery])

  const commit = useCallback((next) => {
    setSegments(next)
    onChange?.(serializePrompt(next))
  }, [onChange])

  const handleChange = (event) => {
    const nextText = event.target.value
    const caret = event.target.selectionStart
    // Re-parse with the full mention catalogue so recognised @labels stay
    // structured tokens through normal typing.
    const next = parsePrompt(nextText, allMentions)
    setSegments(next)
    onChange?.(nextText)
    // Re-evaluate the trigger at the caret.
    const t = findMentionTrigger(nextText, caret)
    if (t) {
      setOpen(true)
      setIndex(firstMatchIndex(filterCategories(nextText, t.query, categories), t.query))
    } else {
      setOpen(false)
      setIndex(-1)
    }
  }

  const selectMention = (mention) => {
    const caret = textareaRef.current?.selectionStart ?? text.length
    const t = findMentionTrigger(text, caret)
    const next = insertMention(segments, mention, t)
    commit(next)
    setOpen(false)
    setIndex(-1)
    // Move the caret just past the inserted mention.
    const caretText = serializePrompt(next)
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        const pos = t ? t.start + mention.label.length + 1 : caretText.length
        el.focus()
        el.setSelectionRange(pos, pos)
      }
    })
  }

  const onKeyDown = (event) => {
    if (open && flat.length) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setIndex((current) => moveSelection(current, flat.length, 'ArrowDown'))
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setIndex((current) => moveSelection(current, flat.length, 'ArrowUp'))
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        if (index >= 0 && index < flat.length) selectMention(flat[index])
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        setIndex(-1)
        return
      }
    }
    // Backspace removes a mention that ends at the caret.
    if (event.key === 'Backspace' && !open) {
      const caret = textareaRef.current?.selectionStart ?? 0
      const { segments: next, removed } = removeMentionAt(segments, caret)
      if (removed) {
        event.preventDefault()
        commit(next)
      }
    }
  }

  const handleDrop = (event) => {
    event.preventDefault()
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (files.length) onAttachFiles?.(files)
  }

  const handlePaste = (event) => {
    const files = Array.from(event.clipboardData?.files ?? [])
    if (files.length) {
      event.preventDefault()
      onAttachFiles?.(files)
    }
  }

  const insertHistory = (entry) => {
    const next = parsePrompt(entry, allMentions)
    setSegments(next)
    onChange?.(entry)
    onHistorySelect?.(entry)
  }

  const mentions = segments.filter((segment) => segment.type === 'mention')
  const overLimit = text.length > maxLength

  return (
    <div className={`prompt-composer${open && flat.length ? ' menu-open' : ''}`}>
      {history.length > 0 && !text ? (
        <div className="prompt-history" role="listbox" aria-label="Recent prompts">
          {history.slice(0, 6).map((entry, i) => (
            <button key={i} type="button" className="prompt-history-item" onClick={() => insertHistory(entry)}>
              {entry}
            </button>
          ))}
        </div>
      ) : null}

      {mentions.length > 0 ? (
        <div className="prompt-mentions" aria-label="Active mentions">
          {mentions.map((mention, i) => (
            <span key={`${mention.id}-${i}`} className="prompt-mention-chip" data-category={mention.category} title={mention.description || mention.label}>
              @{mention.label}
            </span>
          ))}
        </div>
      ) : null}

      <textarea
        ref={textareaRef}
        className="prompt-textarea"
        value={text}
        placeholder={placeholder}
        rows={3}
        maxLength={maxLength}
        onChange={handleChange}
        onKeyDown={onKeyDown}
        onDrop={handleDrop}
        onDragOver={(event) => event.preventDefault()}
        onPaste={handlePaste}
        aria-label="Prompt"
      />

      <div className="prompt-toolbar">
        <div className="prompt-tools">
          <button
            type="button"
            className="prompt-tool"
            onClick={() => fileInputRef.current?.click()}
            title="Attach files"
            aria-label="Attach files"
          >
            <span aria-hidden="true">◴</span> Attach
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="prompt-file-input"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? [])
              if (files.length) onAttachFiles?.(files)
              event.target.value = ''
            }}
            aria-hidden="true"
            tabIndex={-1}
          />
          {models.length ? (
            <select
              className="prompt-model"
              value={model ?? ''}
              onChange={(event) => onModelChange?.(event.target.value)}
              aria-label="Model"
            >
              <option value="" disabled>Choose an exact model</option>
              {models.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          ) : null}
        </div>
        <div className="prompt-meta">
          {text.length ? <span className={`prompt-count${overLimit ? ' over' : ''}`}>{text.length}/{maxLength}</span> : null}
          {text ? (
            <button type="button" className="prompt-tool" onClick={() => { setSegments(parsePrompt('', allMentions)); onChange?.('') }}>
              Clear
            </button>
          ) : null}
          <Button type="submit" variant="primary" disabled={busy || !text.trim() || overLimit} onClick={() => onGenerate?.(serializePrompt(segments), segments)}>
            {busy ? 'Working…' : generateLabel}
          </Button>
        </div>
      </div>

      {open && flat.length ? (
        <ul className="mention-menu" role="listbox" aria-label="Mention suggestions">
          {filtered.map((category) => (
            <li key={category.id} className="mention-group" role="presentation">
              <span className="mention-group-label">{category.label}</span>
              {category.items.map((item) => {
                const flatIndex = flat.indexOf(item)
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={index === flatIndex}
                    className={`mention-item${index === flatIndex ? ' active' : ''}`}
                    onMouseDown={(event) => { event.preventDefault(); selectMention(item) }}
                    onMouseEnter={() => setIndex(flatIndex)}
                  >
                    <span className="mention-item-label">@{item.label}</span>
                    {item.description ? <span className="mention-item-desc">{item.description}</span> : null}
                  </button>
                )
              })}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** Local filter helper for the initial index on input (keeps test surface small). */
function filterCategories(text, query, categories) {
  return filterSuggestions(categories, query)
}
