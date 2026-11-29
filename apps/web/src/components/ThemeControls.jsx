import React, { useEffect, useRef, useState } from 'react'
import { useTheme } from './ThemeProvider.jsx'
import { ACCENT_PRESETS, expandAccent } from '../theme.js'

// Compact, accessible appearance control for the top bar: a three-way theme
// toggle (system / light / dark) and an accent picker. Kept deliberately
// small — appearance is chrome, not a product area, so it lives in the
// top bar rather than the sidebar.

const THEME_OPTIONS = [
  { id: 'system', label: 'System theme', glyph: '◐' },
  { id: 'light', label: 'Light', glyph: '☀' },
  { id: 'dark', label: 'Dark', glyph: '☾' },
]

export default function ThemeControls() {
  const { mode, changeMode, accent, changeAccent } = useTheme()
  const [accentOpen, setAccentOpen] = useState(false)
  const popoverRef = useRef(null)

  // Close the accent popover on outside click or Escape.
  useEffect(() => {
    if (!accentOpen) return
    const onDown = (event) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target)) setAccentOpen(false)
    }
    const onKey = (event) => { if (event.key === 'Escape') setAccentOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [accentOpen])

  const currentAccent = ACCENT_PRESETS.find((preset) => preset.id === accent) ?? ACCENT_PRESETS[0]
  const swatchStyle = { background: expandAccent(accent).base }

  return (
    <div className="theme-controls">
      <div className="theme-seg" role="group" aria-label="Theme">
        {THEME_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            className={`theme-seg-btn${mode === option.id ? ' active' : ''}`}
            onClick={() => changeMode(option.id)}
            aria-pressed={mode === option.id}
            title={option.label}
            aria-label={option.label}
          >
            <span aria-hidden="true">{option.glyph}</span>
          </button>
        ))}
      </div>
      <div className="theme-accent" ref={popoverRef}>
        <button
          type="button"
          className={`theme-accent-btn${accentOpen ? ' open' : ''}`}
          onClick={() => setAccentOpen((v) => !v)}
          aria-haspopup="true"
          aria-expanded={accentOpen}
          title={`Accent: ${currentAccent.label}`}
          aria-label={`Accent colour, currently ${currentAccent.label}`}
        >
          <span className="theme-accent-swatch" style={swatchStyle} aria-hidden="true" />
        </button>
        {accentOpen ? (
          <div className="theme-accent-popover" role="menu" aria-label="Accent colour">
            {ACCENT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                role="menuitemradio"
                aria-checked={accent === preset.id}
                className={`theme-accent-item${accent === preset.id ? ' active' : ''}`}
                onClick={() => { changeAccent(preset.id); setAccentOpen(false) }}
                title={preset.label}
              >
                <span className="theme-accent-swatch" style={{ background: preset.base }} aria-hidden="true" />
                <span>{preset.label}</span>
              </button>
            ))}
            <label className="theme-accent-custom">
              <span>Custom</span>
              <input
                type="color"
                value={/^#[0-9a-f]{6}$/i.test(accent) ? accent : currentAccent.base}
                onChange={(event) => { changeAccent(event.target.value); setAccentOpen(false) }}
                aria-label="Custom accent colour"
              />
            </label>
          </div>
        ) : null}
      </div>
    </div>
  )
}
