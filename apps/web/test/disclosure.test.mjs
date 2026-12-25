/**
 * Progressive disclosure: the UI is quiet by default, but nothing was deleted.
 *
 * The product surface used to print every caveat, permission note and provider
 * explanation in full, all at once. This file locks in the trade that replaced
 * it: secondary wording moved inside collapsed `<details>` (or behind a `Note`
 * toggle), so the sentence is still in the DOM for tests, screen readers and
 * anyone who opens it — it is simply no longer shouting on first paint.
 *
 * Two invariants are asserted together in every case, because either one alone
 * would be a way to cheat:
 *   1. the surface is collapsed by default, and
 *   2. the full wording is still rendered inside it.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { rolldown } from 'rolldown'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const WEB = resolve(HERE, '..')
const SRC = resolve(WEB, 'src')
const OUT_DIR = resolve(HERE, '.disclosure-build')

const read = (path) => readFileSync(resolve(SRC, path), 'utf8')

async function load() {
  rmSync(OUT_DIR, { recursive: true, force: true })
  mkdirSync(OUT_DIR, { recursive: true })
  const entry = resolve(OUT_DIR, 'entry.jsx')
  writeFileSync(entry, [
    "export { default as KlyvaronTiers } from '../../src/components/KlyvaronTiers.jsx'",
    "export { default as GettingStarted } from '../../src/components/GettingStarted.jsx'",
    "export { default as UserTrainingPanel } from '../../src/components/UserTrainingPanel.jsx'",
    "export * as ui from '../../src/components/ui.jsx'",
  ].join('\n'))
  const bundle = await rolldown({ input: entry, jsx: 'react-jsx' })
  await bundle.write({ file: resolve(OUT_DIR, 'components.mjs'), format: 'esm' })
  return import(`${resolve(OUT_DIR, 'components.mjs')}?t=${Date.now()}`)
}

const components = await load()
const { Disclosure, Note, Hint } = components.ui
const html = (element) => renderToStaticMarkup(element)

/** Count `<details …>` tags that carry no `open` attribute — i.e. collapsed. */
function collapsedDetails(markup) {
  return (markup.match(/<details(?![^>]*\bopen\b)/g) ?? []).length
}
function openDetails(markup) {
  return (markup.match(/<details[^>]*\bopen\b/g) ?? []).length
}

test('Disclosure renders its children but stays closed on first paint', () => {
  const markup = html(React.createElement(Disclosure, { label: 'Why?' },
    React.createElement('p', null, 'The full explanation lives here.')))
  assert.match(markup, /<details class="disclosure"/)
  assert.equal(openDetails(markup), 0, 'a Disclosure must not render open by default')
  assert.match(markup, /The full explanation lives here\./, 'the hidden wording must still be in the DOM')
  assert.match(markup, /Why\?/)
})

test('Disclosure opens on request without changing its wording', () => {
  const markup = html(React.createElement(Disclosure, { label: 'Why?', defaultOpen: true },
    React.createElement('p', null, 'The full explanation lives here.')))
  assert.match(markup, /<details class="disclosure" open/)
  assert.match(markup, /The full explanation lives here\./)
})

test('Note shows one calm line and folds the full sentence away', () => {
  const markup = html(React.createElement(Note, { terse: 'Nothing is sent yet.', detail: 'Nothing is sent until you press Send, and then it goes to the selected provider.' }))
  assert.match(markup, /<span class="note-line">Nothing is sent yet\.<\/span>/)
  assert.equal(openDetails(markup), 0)
  assert.match(markup, /Nothing is sent until you press Send/, 'the complete sentence stays in the DOM')
  assert.match(markup, /<details class="note-more">/)
})

test('Note without detail is a plain line, with no empty toggle', () => {
  const markup = html(React.createElement(Note, { terse: 'Local only.' }))
  assert.match(markup, /<p class="note">/)
  assert.doesNotMatch(markup, /note-more/, 'no toggle is offered when there is nothing to expand')
})

test('Hint renders a small helper line', () => {
  assert.match(html(React.createElement(Hint, null, 'Optional')), /<p class="hint-line">Optional<\/p>/)
})

test('Klyvaron tiers are hidden until asked for, and keep every explanation', () => {
  const source = read('components/KlyvaronTiers.jsx')
  assert.match(source, /<details className="klyvaron-tiers context-section"/)
  assert.doesNotMatch(source, /<details className="klyvaron-tiers context-section" open/,
    'the tier table must not be open on first paint')
  // The three explanations that used to be printed under the table.
  assert.match(source, /These limits control resource use, not reasoning quality/)
  assert.match(source, /extraction, ranking, retrieval and arithmetic/)
  assert.match(source, /User information is added to knowledge or persistent memory only through the corresponding explicit save\/remember action/)
  assert.match(source, /How this works/)
})

test('Klyvaron tier cells are terse but the column names stay explicit', () => {
  const source = read('components/KlyvaronTiers.jsx')
  for (const column of ['Context capacity', 'Processing depth', 'Memory budget', 'Task orchestration', 'Resource class']) {
    assert.ok(source.includes(column), `the "${column}" column heading must stay readable`)
  }
  assert.match(source, /chars/)
  assert.match(source, /items/)
})

test('the chat sidebar hides its optional tools behind one drawer', () => {
  const chat = read('areas/ChatArea.jsx')
  assert.match(chat, /<details className="context-section workspace-tools"><summary>Tools &amp; context<\/summary>/)
  // Everything that used to be a top-level panel is still there, one level down.
  for (const panel of ['<HistoryPanel', '<KnowledgePanel', '<MemoryPanel', '<SkillsPanel', '<ChatToolRunner', '<OwnerDevicesPanel']) {
    assert.ok(chat.includes(panel), `${panel} must still be rendered, not removed`)
  }
  for (const summary of ['Conversation history', 'Optional files &amp; knowledge', 'Optional approved memory', 'Reviewed procedure (optional)']) {
    assert.ok(chat.includes(summary), `"${summary}" must remain reachable`)
  }
})

test('provider settings keep their guarantees behind a toggle', () => {
  const settings = read('components/ProviderSettings.jsx')
  assert.match(settings, /Chat, Image and Video use separate provider connections/)
  assert.match(settings, /Only the owner account/)
  assert.match(settings, /Ollama, llama\.cpp and ComfyUI/)
  assert.match(settings, /<Disclosure label="How connections work">/)
})

test('the connection centre shows three short steps instead of a paragraph list', () => {
  const centre = read('components/ProviderConnectionCenter.jsx')
  assert.match(centre, /<ol className="cc-steps">/)
  assert.match(centre, /Set up Chat, one step at a time/)
  assert.match(centre, /encrypted on Core/)
  assert.match(centre, /Saving does not test the endpoint/)
})

test('the first-run guide is terse but still states where things run', () => {
  const markup = html(React.createElement(components.GettingStarted, {
    providerReady: false, modelReady: false, onSettings: () => {}, onUseExample: () => {}, onDismiss: () => {},
  }))
  assert.match(markup, /Your workspace is local\. A cloud model is separate, and billable\./)
  assert.match(markup, /The app and saved workspace run in your personal installation on this computer\./,
    'the full explanation must survive inside the folded note')
  assert.match(markup, /Nothing here is sent or billed automatically\./)
  assert.match(markup, /Connection tests contact the provider you select/, 'the caveat is folded, not deleted')
  assert.equal(openDetails(markup), 0, 'no explanation is expanded on first paint')
  assert.ok(collapsedDetails(markup) >= 2, 'the long copy is folded behind toggles')
})

test('the model-training panel folds its explanation and keeps both facts', () => {
  const markup = html(React.createElement(components.UserTrainingPanel))
  assert.match(markup, /Profiles, not trained models\./)
  assert.match(markup, /They do not require separate models, weight downloads or training jobs\./)
  assert.match(markup, /It is not used to train model weights\./)
  assert.equal(openDetails(markup), 0)
})

test('the five-area product surface is untouched by the disclosure pass', async () => {
  const { AREAS, AREA_IDS } = await import('../src/areas.js')
  assert.deepEqual(AREA_IDS, ['chat', 'image', 'video', 'plugins', 'mcp'])
  assert.deepEqual(AREAS.map((area) => area.label), ['Chat', 'Image', 'Video', 'Plugins', 'MCP'])
})

test('the stylesheet styles every new primitive', () => {
  const css = readFileSync(resolve(SRC, 'styles.css'), 'utf8')
  for (const selector of ['.disclosure', '.note-line', '.note-more', '.hint-line', '.cc-steps', '.sidebar-more', '.sr-only']) {
    assert.ok(css.includes(selector), `${selector} needs a rule, or the primitive renders unstyled`)
  }
  // The accessibility rules the existing suite requires must survive the restyle.
  assert.match(css, /:focus-visible/)
  assert.match(css, /outline: var\(--focus-ring\)/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
})
