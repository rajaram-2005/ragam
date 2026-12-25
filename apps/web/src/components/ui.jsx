import React, { useCallback, useEffect, useRef, useState } from 'react'
import { toneFor, formatValue, clip, shortId } from '../format.js'

export { toneFor, formatValue, clip, shortId }

// ---------------------------------------------------------------------------
// Shared UI primitives.
//
// One rule runs through all of them: nothing in the interface may claim more
// than the backend reported. Chips render a tone the server decided, banners
// print the server's own limitation strings verbatim, and ErrorNote shows the
// machine-readable code so "no model installed" is never flattened into the
// same red box as "the backend is unreachable".
// ---------------------------------------------------------------------------

export function Chip({ children, tone, title, dot = true }) {
  const resolved = tone ?? toneFor(children)
  return (
    <span className="chip" data-tone={resolved} title={title}>
      {dot ? <i className="dot" /> : null}
      {children}
    </span>
  )
}

export function Panel({ eyebrow, title, actions, footer, tight, children, className = '' }) {
  return (
    <section className={`panel ${className}`.trim()}>
      {(title || actions) && (
        <header className="panel-header">
          <div>
            {eyebrow ? <span className="panel-eyebrow">{eyebrow}</span> : null}
            {title ? <h2>{title}</h2> : null}
          </div>
          {actions ? <div className="actions">{actions}</div> : null}
        </header>
      )}
      <div className={`panel-body${tight ? ' tight' : ''}`}>{children}</div>
      {footer ? <footer className="panel-footer">{footer}</footer> : null}
    </section>
  )
}

export function Button({ children, variant = 'default', busy, disabled, className = '', ...rest }) {
  // The stylesheet selects on `.btn.primary` / `.btn.danger`, so the variant has to be a
  // class. It was being written to a `data-variant` attribute that nothing selected, which
  // meant every one of the fifteen call sites that asked for a variant silently got the
  // default button -- including the primary send button and every destructive action.
  const classes = ['btn', variant !== 'default' ? variant : '', className].filter(Boolean).join(' ')
  return (
    <button className={classes} data-variant={variant} disabled={disabled || busy} {...rest}>
      {busy ? <span className="spinner" aria-hidden="true" /> : null}
      {children}
    </button>
  )
}

/**
 * Server-supplied limitations, rendered as-is. The strings come from the core
 * service (e.g. "video generation requires an approved online provider"), so the
 * UI adds no interpretation of its own.
 */
export function Banner({ tone, title, children, items }) {
  const list = items?.filter(Boolean) ?? []
  if (!title && !children && list.length === 0) return null
  return (
    <div className="banner" data-tone={tone} role="status">
      <div className="grow">
        {title ? <strong>{title}</strong> : null}
        {children}
        {list.length > 0 && (
          <ul>
            {list.map((item, index) => (
              <li key={index}>{item}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

export function ErrorNote({ error, title = 'Request failed' }) {
  if (!error) return null
  const code = error.code ?? 'error'
  const limitation = error.limitation ?? null
  const detail = error.detail
  return (
    <Banner tone={error.unavailable ? 'warn' : 'bad'} title={title}>
      <span>{error.message}</span>
      <div className="row" style={{ marginTop: 7 }}>
        <Chip tone={error.unavailable ? 'warn' : 'bad'}>{code}</Chip>
        {error.status ? <Chip tone="info">HTTP {error.status}</Chip> : null}
        {error.route ? <Chip tone="violet" dot={false}>{error.route}</Chip> : null}
      </div>
      {limitation ? <p className="small soft" style={{ margin: '8px 0 0' }}>Limitation: {limitation}</p> : null}
      {detail ? (
        <pre className="code" style={{ marginTop: 8 }}>
          {typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2)}
        </pre>
      ) : null}
    </Banner>
  )
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      {children ? <div>{children}</div> : null}
      {action ? <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>{action}</div> : null}
    </div>
  )
}

export function Field({ label, hint, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </label>
  )
}

export function Stat({ label, value, note, small }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className={`stat-value${small ? ' small' : ''}`}>{value ?? '—'}</span>
      {note ? <span className="stat-note">{note}</span> : null}
    </div>
  )
}

export function Stats({ children }) {
  return <div className="stats">{children}</div>
}

export function Kv({ entries }) {
  const rows = Object.entries(entries ?? {}).filter(([, value]) => value !== undefined && value !== null && value !== '')
  if (rows.length === 0) return <span className="muted small">nothing reported</span>
  return (
    <dl className="kv">
      {rows.map(([key, value]) => (
        <React.Fragment key={key}>
          <dt>{key}</dt>
          <dd>{formatValue(value)}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

export function Code({ value, label }) {
  if (value === null || value === undefined) return null
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  return (
    <div className="grid" style={{ gap: 6 }}>
      {label ? <span className="panel-eyebrow">{label}</span> : null}
      <pre className="code">{text}</pre>
    </div>
  )
}

/** The eight God Core phases, in execution order. */
const PHASES = ['understand', 'plan', 'retrieve', 'route', 'execute', 'observe', 'verify', 'synthesize']

export function Lifecycle({ task }) {
  const steps = task?.steps ?? []
  // A phase can appear more than once (a bounded retry pushes a second entry), so
  // keep the last one — that is the phase's current disposition.
  const byPhase = new Map(steps.map((step) => [step.phase, step]))
  const currentIndex = Number.isInteger(task?.phaseIndex) ? task.phaseIndex : steps.length - 1
  const active = ['running', 'awaiting_approval', 'paused'].includes(task?.state)

  return (
    <div className="lifecycle">
      {PHASES.map((phase, index) => {
        const step = byPhase.get(phase)
        let state = 'idle'
        if (step) {
          if (step.status === 'failed' || step.status === 'budget_exceeded') state = 'failed'
          else if (step.status === 'complete') state = step.evidence === 'skipped' ? 'skipped' : 'passed'
          else state = 'current' // 'retrying' or an in-flight phase
        } else if (active && index === currentIndex) {
          state = 'current'
        }
        const detail = step?.detail
        return (
          <span
            key={phase}
            className="phase"
            data-state={state}
            title={[phase, step?.status ? `status: ${step.status}` : null, step?.evidence ? `evidence: ${step.evidence}` : null, typeof detail === 'string' ? detail : null]
              .filter(Boolean)
              .join(' · ')}
          >
            {phase}
            {step?.evidence && step.evidence !== 'observed' && step.evidence !== 'verified' ? (
              <span title={`evidence: ${step.evidence}`}> ·{String(step.evidence).slice(0, 4)}</span>
            ) : null}
          </span>
        )
      })}
    </div>
  )
}

export function Checks({ checks }) {
  const list = checks ?? []
  if (list.length === 0) return <span className="muted small">no verification checks were run</span>
  return (
    <div className="checks">
      {list.map((check, index) => (
        <div className="check" key={`${check.name ?? index}-${index}`} data-pass={String(Boolean(check.passed))}>
          <span className="mark">{check.passed ? '✓' : '✕'}</span>
          <span>
            <strong>{check.name ?? `check ${index + 1}`}</strong>
            {check.detail ? <span className="muted small"> — {formatValue(check.detail)}</span> : null}
          </span>
        </div>
      ))}
    </div>
  )
}

export function Progress({ value }) {
  const percent = Math.max(0, Math.min(100, Math.round((value ?? 0) * 100)))
  return (
    <div className="progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${percent}%` }} />
    </div>
  )
}

/**
 * Anything that is not real output — a preview, a canned response, a sample —
 * carries this tag in the interface itself, per the standing rule that mock data
 * must be marked and kept out of production success paths.
 */
export function FixtureTag({ children = 'development fixture' }) {
  return <span className="fixture-tag">⚠ {children}</span>
}

export function Table({ columns, rows, empty }) {
  if (!rows || rows.length === 0) return <EmptyState title={empty ?? 'Nothing here yet'} />
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key}>{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.key ?? index}>
              {columns.map((column) => (
                <td key={column.key}>{column.render ? column.render(row, index) : formatValue(row[column.key])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ---------------------------------------------------------------------------
// NEW: SearchInput — text input with a leading search icon
// ---------------------------------------------------------------------------

export function SearchInput({ value, onChange, placeholder = 'Search…', type = 'text', ...rest }) {
  return (
    <div className="search-input">
      <span className="search-icon" aria-hidden="true">⌕</span>
      <input
        className="input"
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={onChange}
        {...rest}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// NEW: SegmentedControl — mutually exclusive options
// ---------------------------------------------------------------------------

export function SegmentedControl({ options, value, onChange, label }) {
  return (
    <div>
      {label ? <span className="panel-eyebrow">{label}</span> : null}
      <div className="segmented" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={value === option.value ? 'active' : ''}
            onClick={() => onChange(option.value)}
            aria-pressed={value === option.value}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// NEW: Skeleton — loading placeholder
// ---------------------------------------------------------------------------

export function Skeleton({ lines = 3, short = false }) {
  return (
    <div className="skeleton" aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => (
        <div
          key={i}
          className={`skeleton-line ${short ? 'short' : i === lines - 1 ? 'medium' : ''}`}
          style={{ height: i === lines - 1 ? '12px' : '12px' }}
        />
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// NEW: CopyButton — copies text to clipboard, shows "Copied" feedback
// ---------------------------------------------------------------------------

export function CopyButton({ text, label = 'Copy', copiedLabel = 'Copied', ...rest }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef(null)

  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Fallback for non-secure contexts
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      try { document.execCommand('copy') } catch {}
      document.body.removeChild(ta)
    }
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1600)
  }, [text])

  return <Button onClick={copy} {...rest}>{copied ? copiedLabel : label}</Button>
}

// ---------------------------------------------------------------------------
// CollapsedText — long values (prompts, JSON, descriptions) shown truncated with
// a Show more/less toggle. The full text is always present in the DOM, so Copy
// and export keep the complete value; only the visual length changes.
// ---------------------------------------------------------------------------
export function CollapsedText({ value, limit = 300, className = '', moreLabel = 'Show more', lessLabel = 'Show less' }) {
  const [expanded, setExpanded] = useState(false)
  const text = typeof value === 'string' ? value : Array.isArray(value) ? value.join(' ') : ''
  if (!text) return null
  const long = text.length > limit
  const shown = long && !expanded ? `${text.slice(0, limit).replace(/\s+$/, '')}…` : text
  return (
    <span className={`collapsed-text ${className}`}>
      <span style={{ whiteSpace: 'pre-wrap' }}>{shown}</span>
      {long ? <button
        type="button"
        className="chat-collapse-toggle"
        aria-expanded={expanded}
        aria-label={expanded ? lessLabel : moreLabel}
        onClick={() => setExpanded((current) => !current)}
      >{expanded ? lessLabel : moreLabel}</button> : null}
    </span>
  )
}

// ---------------------------------------------------------------------------
// NEW: Tabs — accessible tab list
// ---------------------------------------------------------------------------

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          className={`tab${active === tab.id ? ' active' : ''}`}
          aria-selected={active === tab.id}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// NEW: StatusIndicator — dot with optional pulse for live states
// ---------------------------------------------------------------------------

export function StatusIndicator({ tone = 'info', pulse = false, label }) {
  return (
    <span className="status-indicator" data-tone={tone}>
      <i className={`dot${pulse ? ' pulse' : ''}`} />
      {label ? <span>{label}</span> : null}
    </span>
  )
}

// ---------------------------------------------------------------------------
// Progressive disclosure — the primitives behind the quiet interface.
//
// The product rule is that nothing may claim more than the backend reported, so
// the caveats and evidence sentences cannot simply be deleted. They do not have
// to be shouted, though. These primitives keep every word in the document (for
// screen readers, for the audit trail, and for the tests that assert on them)
// while leaving the visible surface short and calm.
//
//   <Disclosure label="Details">   collapsed by default; content stays in the DOM
//   <Note terse="…" detail="…">    one short line, the long sentence behind a toggle
//   <Hint>                         a single quiet line of supporting text
// ---------------------------------------------------------------------------

export function Disclosure({ label = 'Details', hint, defaultOpen = false, className = '', children }) {
  // `open` is only set for the default-open case: leaving it uncontrolled lets the
  // browser own the toggle afterwards, so React never snaps a section shut again.
  return (
    <details className={`disclosure ${className}`.trim()} open={defaultOpen ? true : undefined}>
      <summary>
        <span className="disclosure-label">{label}</span>
        {hint ? <span className="disclosure-hint">{hint}</span> : null}
      </summary>
      <div className="disclosure-body">{children}</div>
    </details>
  )
}

/**
 * A short, calm line of supporting text. The full sentence is not thrown away —
 * it is revealed by the "Why?" toggle, so the visible interface stays terse while
 * the complete wording remains available.
 */
export function Note({ terse, detail, label = 'Why?', tone, className = '' }) {
  if (!terse && !detail) return null
  if (!detail) return <p className={`note ${className}`.trim()} data-tone={tone}>{terse}</p>
  return (
    <div className={`note ${className}`.trim()} data-tone={tone}>
      <span className="note-line">{terse}</span>
      <details className="note-more">
        <summary>{label}</summary>
        <div className="note-detail">{typeof detail === 'string' ? <p>{detail}</p> : detail}</div>
      </details>
    </div>
  )
}

/** A single quiet line, for the rare case where a hint earns its space. */
export function Hint({ children, className = '' }) {
  if (!children) return null
  return <p className={`hint-line ${className}`.trim()}>{children}</p>
}
