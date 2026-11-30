import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  DEFAULT_THEME_MODE,
  DEFAULT_ACCENT_ID,
  readThemeMode,
  writeThemeMode,
  readAccent,
  writeAccent,
  resolveTheme,
  systemPrefersDark,
  applyTheme,
  isThemeMode,
} from '../theme.js'

// The theme context carries the user's *preference* (system/light/dark) and
// the chosen accent, and exposes setters. The resolved theme (light/dark) is
// derived here and pushed to the document root; components read the resolved
// value only when they need to branch on it.

const ThemeContext = createContext(null)

// A no-op fallback so chrome components (the top-bar appearance control) render
// correctly when a Shell is mounted in isolation — for example in the render
// tests — without a ThemeProvider above them. In the real app App wraps
// everything in <ThemeProvider>, so this fallback is never the active path.
const FALLBACK = {
  mode: 'system', accent: 'mint', resolved: 'dark', systemDark: true,
  changeMode: () => {}, changeAccent: () => {},
}

export function useTheme() {
  const value = useContext(ThemeContext)
  return value ?? FALLBACK
}

export function ThemeProvider({ children }) {
  const [mode, setMode] = useState(() => readThemeMode())
  const [accent, setAccent] = useState(() => readAccent())
  const [systemDark, setSystemDark] = useState(() => systemPrefersDark())

  // Apply the resolved theme + accent whenever anything changes.
  const resolved = resolveTheme(mode, systemDark)
  useEffect(() => {
    applyTheme(resolved, accent)
  }, [resolved, accent])

  // Track the OS preference so 'system' mode stays live.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (event) => setSystemDark(event.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  const changeMode = useCallback((next) => {
    if (!isThemeMode(next)) return
    setMode(next)
    writeThemeMode(next)
  }, [])

  const changeAccent = useCallback((next) => {
    if (!next) return
    setAccent(next)
    writeAccent(next)
  }, [])

  const value = useMemo(
    () => ({ mode, accent, resolved, systemDark, changeMode, changeAccent }),
    [mode, accent, resolved, systemDark, changeMode, changeAccent],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export { DEFAULT_THEME_MODE, DEFAULT_ACCENT_ID }
