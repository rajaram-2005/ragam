/**
 * The refinement layer: header, empty states and the shared rhythm.
 *
 * These are structural claims about the rendered markup rather than about
 * appearance, because appearance is not assertable without a browser — but
 * "the header describes the area", "every empty state offers a way forward" and
 * "the stylesheet still carries the accessibility rules" all are.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rolldown } from 'rolldown'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(HERE, '..', 'src')
const read = (path) => readFileSync(resolve(SRC, path), 'utf8')

async function load() {
  const out = resolve(HERE, '.refinement-build')
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const entry = resolve(out, 'entry.jsx')
  writeFileSync(entry, [
    "export { EmptyState, Panel } from '../../src/components/ui.jsx'",
    "export { Shell, areaSubtitle } from '../../src/components/Shell.jsx'",
  ].join('\n'))
  const bundle = await rolldown({ input: entry, jsx: 'react-jsx' })
  await bundle.write({ file: resolve(out, 'components.mjs'), format: 'esm' })
  return import(`${resolve(out, 'components.mjs')}?t=${Date.now()}`)
}
const c = await load()
const html = (element) => renderToStaticMarkup(element)

test('the header describes the area using the product contract, not invented copy', () => {
  assert.equal(c.areaSubtitle('chat'), 'online models · knowledge · history')
  assert.equal(c.areaSubtitle('image'), 'generation · validation')
  assert.equal(c.areaSubtitle('video'), 'generation · provenance')
  assert.equal(c.areaSubtitle('plugins'), 'manifests · permissions')
  assert.equal(c.areaSubtitle('mcp'), 'servers · tools · gates')
  assert.equal(c.areaSubtitle('nonsense'), '', 'an unknown area gets nothing rather than a guess')
})

test('the header carries one search entry point, and only one', () => {
  const shell = read('components/Shell.jsx')
  assert.match(shell, /className="topbar-search"/)
  assert.match(shell, /aria-label="Search commands"/)
  assert.doesNotMatch(shell, /className="palette-trigger"/,
    'the sidebar duplicate is gone: one visible way in, in the header')
})

test('every area empty state has a glyph and can offer the next step', () => {
  const markup = html(React.createElement(c.EmptyState,
    { title: 'No images yet', icon: '▣', action: React.createElement('button', { type: 'button' }, 'Open settings') },
    React.createElement('span', null, 'Add a connection to begin.')))
  assert.match(markup, /class="empty-state"/)
  assert.match(markup, /empty-state-icon/)
  assert.match(markup, /▣/)
  assert.match(markup, /empty-state-detail/)
  assert.match(markup, /empty-state-action/)
  assert.match(markup, /Open settings/, 'an empty state should offer the way forward')

  const plain = html(React.createElement(c.EmptyState, { title: 'Nothing yet' }))
  assert.match(plain, /◈/, 'a default glyph, so no empty state is bare')
  assert.doesNotMatch(plain, /empty-state-action/, 'no action slot is rendered when there is no action')
})

test('the media and plugin areas use the shared empty state with their own glyph', () => {
  for (const [file, glyph] of [['areas/ImageArea.jsx', '▣'], ['areas/VideoArea.jsx', '▶'], ['areas/PluginsArea.jsx', '⬡'], ['areas/McpArea.jsx', '⇄']]) {
    const source = read(file)
    assert.ok(source.includes(`icon="${glyph}"`), `${file} should use its own glyph in empty states`)
  }
})

test('panels keep one heading and an optional eyebrow', () => {
  const markup = html(React.createElement(c.Panel, { eyebrow: 'Connectors', title: 'MCP servers' },
    React.createElement('p', null, 'Body')))
  assert.match(markup, /panel-eyebrow/)
  assert.match(markup, />Connectors</)
  assert.match(markup, /<h2>MCP servers<\/h2>/)
  const bare = html(React.createElement(c.Panel, null, React.createElement('p', null, 'Body')))
  assert.doesNotMatch(bare, /panel-header/, 'no empty header bar when there is no title or action')
})

test('the refinement layer keeps the accessibility rules intact', () => {
  const css = readFileSync(resolve(SRC, 'styles.css'), 'utf8')
  assert.match(css, /:focus-visible/)
  assert.match(css, /outline: var\(--focus-ring\)/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
  assert.match(css, /@media \(max-width: \d+px\)/)
  assert.match(css, /\.empty-state \{[^}]*text-align: center/)
  assert.match(css, /\.topbar-search \{[^}]*cursor: pointer/)
  assert.match(css, /\.topbar-title p:empty \{ display: none; \}/, 'an absent subtitle must not leave a gap')
})
