// The command registry behind Ctrl/Cmd+K.
//
// Kept in plain .js, with no React and no DOM, so the behaviour that matters —
// which commands exist, and how a query ranks them — is testable directly rather
// than through a rendered tree.

/**
 * Every action the palette offers, given what the workspace can currently do.
 *
 * A command whose handler is missing is simply not offered: the palette must
 * never list something that cannot be run, and a command must never claim a
 * capability the workspace does not have.
 */
export function buildCommands({
  areas = [],
  onSelect,
  onSettings,
  onProfile,
  onToggleTheme,
  onToggleSidebar,
  onShortcuts,
  industryMode = false,
  onIndustryModeChange,
  activeArea = '',
} = {}) {
  const commands = []
  const add = (command) => { if (typeof command.run === 'function') commands.push(command) }

  for (const area of areas) {
    add({
      id: `go-${area.id}`,
      group: 'Go to',
      label: area.label,
      hint: area.hint,
      keywords: [area.id, area.hint, 'open', 'go'],
      // The area already open is still listed, but marked, so the palette never
      // appears to be missing an entry the user can see in the sidebar.
      current: area.id === activeArea,
      run: onSelect ? () => onSelect(area.id) : undefined,
    })
  }

  add({ id: 'provider-settings', group: 'Workspace', label: 'Provider settings', hint: 'connect · test · choose a model',
    keywords: ['provider', 'settings', 'api', 'key', 'connection', 'model'], run: onSettings })
  add({ id: 'profile', group: 'Workspace', label: 'Name & profession', hint: 'personalise suggestions',
    keywords: ['profile', 'name', 'profession', 'role'], run: onProfile })
  add({ id: 'theme', group: 'Workspace', label: 'Change appearance', hint: 'theme · accent',
    keywords: ['theme', 'appearance', 'dark', 'light', 'colour', 'color', 'accent'], run: onToggleTheme })
  add({ id: 'sidebar', group: 'Workspace', label: 'Toggle sidebar', hint: 'show or hide navigation',
    keywords: ['sidebar', 'navigation', 'collapse', 'menu'], run: onToggleSidebar })
  add({ id: 'industry', group: 'Workspace', label: industryMode ? 'Turn Manufacturing Operations off' : 'Turn Manufacturing Operations on',
    hint: 'safety-first advisory guidance',
    keywords: ['manufacturing', 'industry', 'operations', 'safety'],
    run: onIndustryModeChange ? () => onIndustryModeChange(!industryMode) : undefined })
  add({ id: 'shortcuts', group: 'Help', label: 'Keyboard shortcuts', hint: 'what you can press',
    keywords: ['keyboard', 'shortcut', 'help', 'keys'], run: onShortcuts })

  return commands
}

/**
 * Rank commands against what was typed.
 *
 * Every whitespace-separated term must match somewhere, so "set pro" finds
 * "Provider settings". Ranking is deliberately simple and stable: a label that
 * starts with the query beats a label that merely contains it, which beats a
 * match found only in the keywords. Ties keep registry order, so the list does
 * not reshuffle unpredictably between keystrokes.
 */
export function filterCommands(commands, query) {
  const all = commands ?? []
  const trimmed = String(query ?? '').trim().toLowerCase()
  if (!trimmed) return [...all]

  const terms = trimmed.split(/\s+/).filter(Boolean)
  const scored = []
  for (const command of all) {
    const label = String(command.label ?? '').toLowerCase()
    const hint = String(command.hint ?? '').toLowerCase()
    const keywords = (command.keywords ?? []).join(' ').toLowerCase()
    const haystack = `${label} ${hint} ${keywords}`
    if (!terms.every((term) => haystack.includes(term))) continue

    let score = 0
    if (label.startsWith(trimmed)) score += 100
    else if (label.includes(trimmed)) score += 60
    else if (terms.every((term) => label.includes(term))) score += 40
    else if (hint.includes(trimmed)) score += 20
    else score += 10
    scored.push({ command, score })
  }
  // Stable: sort on score only, and Array.prototype.sort is stable in Node 22.
  scored.sort((a, b) => b.score - a.score)
  return scored.map((entry) => entry.command)
}

/** Group a filtered list for display, preserving first-seen group order. */
export function groupCommands(commands) {
  const groups = []
  for (const command of commands ?? []) {
    const name = command.group ?? 'Commands'
    let group = groups.find((entry) => entry.name === name)
    if (!group) { group = { name, commands: [] }; groups.push(group) }
    group.commands.push(command)
  }
  return groups
}

/** Flatten grouped output back into the order the arrow keys should walk. */
export function flattenCommands(groups) {
  return (groups ?? []).flatMap((group) => group.commands)
}
