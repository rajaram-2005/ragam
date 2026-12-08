// Accessibility & responsiveness invariants (directive §12).
//
// These lock in the accessibility contract the new UI must honour: the
// design system CSS provides focus indicators and honours reduced-motion,
// the interactive components expose ARIA roles/labels, and the responsive
// layout degrades. Rendered via the same rolldown SSR harness as
// render.test.mjs so the assertions run against real markup.

import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { rolldown } from 'rolldown'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const WEB = resolve(HERE, '..')
const CACHE = resolve(WEB, 'node_modules/.cache')
const generated = new Set()
after(() => { for (const path of generated) rmSync(path, { recursive: true, force: true }) })

async function loadComponents() {
  mkdirSync(CACHE, { recursive: true })
  const OUT_DIR = mkdtempSync(resolve(CACHE, 'ragam-a11y-'))
  generated.add(OUT_DIR)
  const OUT_FILE = resolve(OUT_DIR, 'components.mjs')
  const entry = resolve(OUT_DIR, 'entry.jsx')
  writeFileSync(entry, [
    `export { default as ImageArea } from ${JSON.stringify(resolve(WEB, 'src/areas/ImageArea.jsx'))}`,
    `export { default as VideoArea } from ${JSON.stringify(resolve(WEB, 'src/areas/VideoArea.jsx'))}`,
    `export { Viewport3D } from ${JSON.stringify(resolve(WEB, 'src/components/Viewport3D.jsx'))}`,
    `export { Timeline } from ${JSON.stringify(resolve(WEB, 'src/components/Timeline.jsx'))}`,
    `export { default as DocumentsPanel } from ${JSON.stringify(resolve(WEB, 'src/components/DocumentsPanel.jsx'))}`,
    `export { default as PromptComposer } from ${JSON.stringify(resolve(WEB, 'src/components/PromptComposer.jsx'))}`,
  ].join('\n'))
  const bundle = await rolldown({
    input: entry,
    external: ['react', 'react-dom', 'react-dom/server'],
    resolve: { extensions: ['.jsx', '.js', '.mjs'] },
    onwarn() {},
  })
  const { output } = await bundle.generate({ format: 'esm', inlineDynamicImports: true })
  const shim = [
    "import { createRequire as __a11yCreateRequire } from 'node:module';",
    'const require = __a11yCreateRequire(import.meta.url);',
    '',
  ].join('\n')
  writeFileSync(OUT_FILE, shim + output[0].code)
  await bundle.close()
  return import(pathToFileURL(OUT_FILE).href)
}

const render = (element) => renderToStaticMarkup(element)

test('the design system provides visible focus indicators', () => {
  const css = readFileSync(resolve(WEB, 'src/styles.css'), 'utf8')
  assert.match(css, /:focus-visible/, 'focus-visible outlines must be defined')
  assert.match(css, /outline:\s*var\(--focus-ring\)/, 'focus ring must use the focus token')
  assert.match(css, /outline-offset:/, 'focus ring must have an offset')
})

test('the design system honours reduced-motion', () => {
  const css = readFileSync(resolve(WEB, 'src/styles.css'), 'utf8')
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, 'a reduced-motion media query must exist')
})

test('the design system has a responsive breakpoint for narrow layouts', () => {
  const css = readFileSync(resolve(WEB, 'src/styles.css'), 'utf8')
  assert.match(css, /@media\s*\(max-width:\s*\d+px\)/, 'a max-width media query must exist')
})

test('the 3D viewport canvas exposes an accessible label', async () => {
  const { Viewport3D } = await loadComponents()
  const markup = render(React.createElement(Viewport3D, {
    scene: [{ id: 'o1', name: 'Cube', transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, geometry: { vertices: [] }, visible: true, locked: false }],
    onSceneChange: () => {},
    mode: 'move',
    onModeChange: () => {},
  }))
  assert.match(markup, /<canvas[^>]*aria-label=/, 'the canvas must have an aria-label')
})

test('the viewport transform tools are grouped and labelled', async () => {
  const { Viewport3D } = await loadComponents()
  const markup = render(React.createElement(Viewport3D, {
    scene: [{ id: 'o1', name: 'Cube', transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, geometry: { vertices: [] }, visible: true, locked: false }],
    onSceneChange: () => {},
    mode: 'move',
    onModeChange: () => {},
  }))
  assert.match(markup, /role="group"/, 'tool groups must have a role')
  assert.match(markup, /aria-pressed=/, 'tool buttons must expose pressed state')
})

test('the timeline controls expose grouped, labelled controls', async () => {
  const { Timeline } = await loadComponents()
  const { createDefaultTimeline } = await import('../src/timeline.js')
  const markup = render(React.createElement(Timeline, {
    timeline: createDefaultTimeline(),
    onTimelineChange: () => {},
    shots: [],
  }))
  assert.match(markup, /role="group"/, 'timeline control groups must have a role')
  assert.match(markup, /aria-label=/, 'timeline controls must be labelled')
})

test('the prompt composer exposes a labelled generate action', async () => {
  const { PromptComposer } = await loadComponents()
  const markup = render(React.createElement(PromptComposer, {
    workspace: 'image',
    context: { workspaces: [], models: [], tools: [], resources: [], services: [] },
    value: 'a cat',
    onChange: () => {},
    onGenerate: () => {},
    models: ['m1'],
    model: 'm1',
    onModelChange: () => {},
    history: [],
    generateLabel: 'Generate',
  }))
  assert.match(markup, /<button/i, 'the composer must render a generate button')
  assert.match(markup, /Generate/, 'the generate button must be labelled')
})

test('the areas render without unlabelled interactive elements', async () => {
  const { ImageArea, VideoArea } = await loadComponents()
  const ready = {
    status: 'degraded',
    policy: 'strict_offline',
    offlineEnforced: true,
    hardware: { cpuCount: 2, ramGb: 3.85, ramFreeGb: 3.43, vramGb: 0, gpuDetected: false },
    models: { total: 0, ready: 0 },
    capabilities: { chat: false, embeddings: false, imageGeneration: false, videoGeneration: false, knowledge: true, plugins: false, mcp: false },
    providers: { ollama: { configured: true, safe: { provider: 'ollama' } } },
    warnings: [],
    notReady: [],
  }
  const imageMarkup = render(React.createElement(ImageArea, { readiness: ready, refreshReadiness: () => {}, onSettings: () => {} }))
  const videoMarkup = render(React.createElement(VideoArea, { readiness: ready, refreshReadiness: () => {}, onSettings: () => {} }))
  // Buttons without text content must carry an aria-label or title.
  const unlabelled = (markup) => /<button(?![^>]*(aria-label|title|>[^<]*<\/button>))/i.test(markup)
  assert.doesNotMatch(imageMarkup, /<button(?![^>]*(aria-label|title|>[^<]*<\/button>))/i, 'Image area has unlabelled buttons')
  assert.doesNotMatch(videoMarkup, /<button(?![^>]*(aria-label|title|>[^<]*<\/button>))/i, 'Video area has unlabelled buttons')
})


