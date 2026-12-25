/**
 * The interface says less.
 *
 * A previous pass hid long explanations behind toggles. That was not what was
 * wanted: the wording itself had to go. This file locks in the outcome, so the
 * prose cannot creep back in.
 *
 * It asserts three things:
 *   1. no user-visible sentence in the app is longer than a single short line,
 *   2. the specific paragraphs that were removed have not returned, and
 *   3. the short guarantees that replaced them are still stated, because
 *      "remove the wordings" must not become "stop telling the truth".
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(HERE, '..', 'src')

function jsxFiles(dir = SRC, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) jsxFiles(full, found)
    else if (entry.name.endsWith('.jsx')) found.push(full)
  }
  return found
}

const read = (path) => readFileSync(resolve(SRC, path), 'utf8')

/** JSX text nodes only, and not the ones that are really code between tags. */
const CODE = /(===|!==|=>|\bconst\b|\breturn\b|\bfunction\b|\)\s*:|\?\s*\w+\s*:|\.\w+\()/

function copyBlocks() {
  const blocks = []
  for (const file of jsxFiles()) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/>([^<>{}]+)</g)) {
      const text = match[1].replace(/\s+/g, ' ').trim()
      if (text && !CODE.test(text)) blocks.push({ file: file.slice(SRC.length + 1), text })
    }
  }
  return blocks
}

test('no sentence in the interface is longer than one short line', () => {
  const LIMIT = 90
  const tooLong = copyBlocks().filter((block) => block.text.length > LIMIT)
  assert.deepEqual(
    tooLong.map((block) => `${block.file}: ${block.text.slice(0, 60)}…`),
    [],
    `every visible sentence must stay under ${LIMIT} characters; these are walls of text again`,
  )
})

test('the interface carries far less prose than it used to', () => {
  const prose = copyBlocks().filter((block) => block.text.length > 40)
  const total = prose.reduce((sum, block) => sum + block.text.length, 0)
  // Measured at 43 blocks / 2,173 characters after the removal pass, down from
  // 108 blocks / 11,485 characters. The ceiling leaves room for new labels but
  // not for another paragraph.
  assert.ok(prose.length <= 60, `expected at most 60 short lines of copy, found ${prose.length}`)
  assert.ok(total <= 3200, `expected at most 3200 characters of copy, found ${total}`)
})

test('the paragraphs that were deleted have not come back', () => {
  const gone = [
    'Klyvaron’s built-in engine uses deterministic parsing',
    'Connect cloud APIs (OpenAI/ChatGPT, Anthropic/Claude, Google Gemini and others)',
    'is not a live check or a guarantee of quality, reliability, capability, or price',
    'Ragam does not install local services or model weights',
    'Model-list metadata is not inference verification',
    'These limits control resource use, not reasoning quality',
    'Playback only, using voices this browser reports as local',
    'User-authorized information can be added to account-local knowledge',
    'Lite, Pro and Max are resource profiles of one shared, model-independent processing engine',
    'The tray is temporary and clears when you leave this Studio',
    'MCP tools run only after you review arguments, pass the permission gate',
    'The index holds no chunk matching that query',
    'A proposal is not a memory. It is not searched',
    'Connect a local runtime or an OpenAI-compatible endpoint to add your first source',
    'The app and saved workspace run in your personal installation on this computer',
    'Connection tests contact the provider you select; check its pricing first',
    'Opening a portal never connects a provider. Catalogue evidence is fixture-tested',
    'Validation of a video container does not guarantee browser codec support',
    'Project names, custom titles and pins stay in this browser. They do not contain conversation turns',
    'Generate an image to create the first job. A job that fails stays visible',
  ]
  const everything = jsxFiles().map((file) => readFileSync(file, 'utf8')).join('\n')
  for (const paragraph of gone) {
    assert.ok(!everything.includes(paragraph), `this paragraph was removed on purpose: "${paragraph.slice(0, 60)}…"`)
  }
})

test('the disclosure primitives are gone from the app', () => {
  for (const file of jsxFiles()) {
    const source = readFileSync(file, 'utf8')
    if (file.endsWith('ui.jsx')) continue
    assert.doesNotMatch(source, /<Disclosure\b/, `${file} still renders a Disclosure`)
    assert.doesNotMatch(source, /<Note\b/, `${file} still renders a Note`)
  }
  const ui = read('components/ui.jsx')
  assert.doesNotMatch(ui, /export function Disclosure/)
  assert.doesNotMatch(ui, /export function Note/)
})

test('removing the wording did not remove the guarantees', () => {
  // Each of these is a claim the product must still make, in one short line.
  const guarantees = [
    ['areas/ChatArea.jsx', 'No capability evidence for this model.'],
    ['areas/ChatArea.jsx', 'No automatic fallback'],
    ['areas/ImageArea.jsx', 'No simulated output, no local fallback.'],
    ['areas/VideoArea.jsx', 'No simulated output, no local fallback.'],
    ['areas/ImageArea.jsx', 'may bill'],
    ['areas/VideoArea.jsx', 'may bill'],
    ['areas/PluginsArea.jsx', 'No plugin code runs locally.'],
    ['areas/PluginsArea.jsx', 'Remote code is never installed.'],
    ['components/ProviderSettings.jsx', 'Chat, Image and Video use separate provider connections.'],
    ['components/ProviderSettings.jsx', 'No automatic fallback.'],
    ['components/ProviderSettings.jsx', 'Only the owner account can change this.'],
    ['components/ProviderSettings.jsx', 'Never paste tokens into Chat.'],
    ['components/ProviderConnectionCenter.jsx', 'Saving does not test the endpoint.'],
    ['components/ProviderConnectionCenter.jsx', 'Only the installation owner can manage credentials.'],
    ['components/ContextPanels.jsx', 'Nothing is remembered automatically.'],
    ['components/ContextPanels.jsx', 'Not used until you approve it.'],
    ['components/DocumentsPanel.jsx', 'Uploading is not permission to send.'],
    ['components/UserTrainingPanel.jsx', 'Memory is never used to train weights.'],
    ['components/ChatRequestReview.jsx', 'I approve this request, including possible charges.'],
    ['components/GettingStarted.jsx', 'Your workspace is local. A cloud model is separate, and billable.'],
    ['components/GettingStarted.jsx', 'Nothing here is sent or billed automatically.'],
    ['components/LocalReadAloud.jsx', 'Local voices only.'],
    ['components/KlyvaronTiers.jsx', 'model used: no · weights used: no · network used: no'],
    ['components/Shell.jsx', 'no automatic fallback'],
  ]
  for (const [file, phrase] of guarantees) {
    assert.ok(read(file).includes(phrase), `${file} must still state "${phrase}"`)
  }
})

test('the five-area product surface is unchanged', async () => {
  const { AREAS, AREA_IDS } = await import('../src/areas.js')
  assert.deepEqual(AREA_IDS, ['chat', 'image', 'video', 'plugins', 'mcp'])
  assert.deepEqual(AREAS.map((area) => area.label), ['Chat', 'Image', 'Video', 'Plugins', 'MCP'])
})
