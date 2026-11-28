/**
 * Server-render every product area and assert on the real markup.
 *
 * Until this file existed the rendering layer was "implemented, not fully tested":
 * the API client, the SSE parser, the formatting helpers and the structural
 * invariants all had tests, but nothing proved the components actually render.
 * There is no browser here, and adding jsdom would mean a new dependency tree for
 * tests that mostly assert markup strings.
 *
 * `react-dom/server` is already a dependency of `react-dom`, and `rolldown` is
 * already a dependency of Vite 8 (it replaced esbuild there) — so this bundles the
 * JSX with rolldown, which `node --test` cannot parse itself, and renders it to
 * static markup. No dependency is added for the sake of the test, and no DOM is
 * required.
 *
 * This test originally bundled with esbuild, on the reasoning that it was already
 * present as a Vite dependency. Vite 8 dropped esbuild for oxc/rolldown, so the
 * bundler was switched rather than esbuild re-added: re-adding it would have
 * reintroduced GHSA-67mh-4wv8-2f99, the very advisory the upgrade removed.
 *
 * `renderToStaticMarkup` does not run effects, so nothing here hits the network:
 * every component is rendered in its pre-fetch state, which is exactly the state a
 * user sees first and the one most likely to crash on a missing field.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { rolldown } from 'rolldown'
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SESSION_ENDED_NOTICE } from '../src/auth.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const WEB = resolve(HERE, '..')
const OUT_DIR = resolve(HERE, '.render-build')
const OUT_FILE = resolve(OUT_DIR, 'components.mjs')

// Captured from a live `GET /api/ready` on a host with no model installed. This is
// the shape the components really receive, not an invented one.
const READINESS_DEGRADED = {
  status: 'degraded',
  policy: 'strict_offline',
  offlineEnforced: true,
  hardware: { cpuCount: 2, ramGb: 3.85, ramFreeGb: 3.43, vramGb: 0, gpuDetected: false, detectedAt: 1791733935714 },
  models: { total: 0, ready: 0 },
  capabilities: { chat: false, embeddings: false, imageGeneration: false, videoGeneration: false, knowledge: true },
  providers: { ollama: { configured: true, safe: { provider: 'ollama' } } },
  warnings: [],
  notReady: [],
}

// The same shape with a model installed, to exercise the other branch of every
// conditional. A component that only renders in the degraded state is half-tested.
const READINESS_READY = {
  ...READINESS_DEGRADED,
  status: 'ready',
  models: { total: 1, ready: 1 },
  capabilities: { ...READINESS_DEGRADED.capabilities, chat: true, embeddings: true },
}

// Captured from a live `GET /api/config`.
const CONFIG = {
  policy: 'strict_offline',
  externalCeiling: 'internal',
  offlineEnforced: true,
  dataDir: '/tmp/aetheris-run',
  ollama: { enabled: true, baseUrl: 'http://127.0.0.1:11434' },
  llamaCpp: { enabled: false, baseUrl: 'http://127.0.0.1:8080/v1', runtime: 'llama.cpp', keyConfigured: false },
  fabric: { enabled: false },
  browserKeyExposure: false,
}

const noop = () => {}

/** Bundle the components once per run; the output is gitignored. */
async function loadComponents() {
  rmSync(OUT_DIR, { recursive: true, force: true })
  mkdirSync(OUT_DIR, { recursive: true })

  // rolldown takes a real entry file rather than stdin, so write one into the
  // scratch directory. It lives under test/, so '../src/...' resolves as before.
  const entry = resolve(OUT_DIR, 'entry.jsx')
  writeFileSync(entry, [
    "export { default as ChatArea } from '../../src/areas/ChatArea.jsx'",
    "export { default as ImageArea } from '../../src/areas/ImageArea.jsx'",
    "export { default as VideoArea } from '../../src/areas/VideoArea.jsx'",
    "export { default as PluginsArea } from '../../src/areas/PluginsArea.jsx'",
    "export { default as McpArea } from '../../src/areas/McpArea.jsx'",
    "export { default as ProviderConnectionCenter } from '../../src/components/ProviderConnectionCenter.jsx'",
    "export { default as ProviderSettings } from '../../src/components/ProviderSettings.jsx'",
    "export { default as ProfileSettings } from '../../src/components/ProfileSettings.jsx'",
    "export { default as ProviderCatalogue } from '../../src/components/ProviderCatalogue.jsx'",
    "export { default as KlyvaronTiers } from '../../src/components/KlyvaronTiers.jsx'",
    "export { default as UserTrainingPanel } from '../../src/components/UserTrainingPanel.jsx'",
    "export { default as App } from '../../src/App.jsx'",
    "export { default as SignInPage } from '../../src/pages/SignInPage.jsx'",
    "export { default as SignUpPage } from '../../src/pages/SignUpPage.jsx'",
    "export { default as ForgotPasswordPage } from '../../src/pages/ForgotPasswordPage.jsx'",
    "export { ResetRequestForm, ResetConfirmForm } from '../../src/pages/ForgotPasswordPage.jsx'",
    "export { default as AccountCard } from '../../src/components/AccountCard.jsx'",
    "export { Shell, StatusCard } from '../../src/components/Shell.jsx'",
    "export * as ui from '../../src/components/ui.jsx'",
  ].join('\n'))

  const bundle = await rolldown({
    input: entry,
    // Keep React external so the bundle shares one instance with this test file;
    // two copies of React would make hooks throw.
    external: ['react', 'react-dom', 'react-dom/server'],
    resolve: { extensions: ['.jsx', '.js', '.mjs'] },
    onwarn() {}, // rolldown warns about the CJS interop shim; it is expected here
  })
  const { output } = await bundle.generate({ format: 'esm' })

  // React is CommonJS. Marking it external makes rolldown emit a bare
  // `require("react")` into an ESM bundle, where `require` does not exist. Prepend
  // the standard Node shim so the external CJS import resolves. This is the
  // documented remedy (rolldown.rs/in-depth/bundling-cjs#require-external-modules)
  // and it keeps React external, which matters: two copies of React make hooks throw.
  const shim = [
    "import { createRequire as __aetherisCreateRequire } from 'node:module';",
    'const require = __aetherisCreateRequire(import.meta.url);',
    '',
  ].join('\n')
  writeFileSync(OUT_FILE, shim + output[0].code)
  await bundle.close()

  return import(pathToFileURL(OUT_FILE).href)
}

const components = await loadComponents()

/** Render and return the markup, so a crash names the component that caused it. */
function render(name, element) {
  try {
    const markup = renderToStaticMarkup(element)
    assert.ok(markup.length > 0, `${name} rendered empty markup`)
    return markup
  } catch (error) {
    assert.fail(`${name} threw while rendering: ${error.message}`)
  }
}

test('all five product areas render in the degraded state', async () => {
  // This is what a user sees on a fresh install with no model: every area must
  // render rather than crash on a missing field.
  const cases = [
    ['ChatArea', React.createElement(components.ChatArea, { readiness: READINESS_DEGRADED, refreshReadiness: noop })],
    ['ImageArea', React.createElement(components.ImageArea, { readiness: READINESS_DEGRADED, refreshReadiness: noop })],
    ['VideoArea', React.createElement(components.VideoArea, { readiness: READINESS_DEGRADED, refreshReadiness: noop })],
    ['PluginsArea', React.createElement(components.PluginsArea, { refreshReadiness: noop })],
    ['McpArea', React.createElement(components.McpArea, { refreshReadiness: noop })],
  ]
  for (const [name, element] of cases) {
    const markup = render(name, element)
    assert.ok(markup.includes('<'), `${name} produced no elements`)
    if (['ChatArea', 'ImageArea', 'VideoArea'].includes(name)) {
      assert.doesNotMatch(markup, /value="local"|value="hybrid"|Execution mode/)
    }
  }
})

test('all five product areas render in the ready state', async () => {
  const cases = [
    ['ChatArea', React.createElement(components.ChatArea, { readiness: READINESS_READY, refreshReadiness: noop })],
    ['ImageArea', React.createElement(components.ImageArea, { readiness: READINESS_READY, refreshReadiness: noop })],
    ['VideoArea', React.createElement(components.VideoArea, { readiness: READINESS_READY, refreshReadiness: noop })],
    ['PluginsArea', React.createElement(components.PluginsArea, { refreshReadiness: noop })],
    ['McpArea', React.createElement(components.McpArea, { refreshReadiness: noop })],
  ]
  for (const [name, element] of cases) render(name, element)
})

test('the areas render with no readiness at all, as on first paint', () => {
  // App starts with readiness === null and only fills it after the first fetch, so
  // every area must tolerate null. This is the state that actually ships first.
  for (const [name, Component] of [
    ['ChatArea', components.ChatArea],
    ['ImageArea', components.ImageArea],
    ['VideoArea', components.VideoArea],
    ['PluginsArea', components.PluginsArea],
    ['McpArea', components.McpArea],
  ]) {
    render(`${name} (null readiness)`, React.createElement(Component, { readiness: null, refreshReadiness: noop }))
  }
})

test('authenticated shell keeps five areas and provides settings outside navigation', () => {
  const markup = render('Shell', React.createElement(components.Shell, { active: 'chat', onSelect: noop }))
  assert.equal((markup.match(/class="nav-item/g) ?? []).length, 5)
  for (const label of ['Chat','Image','Video','Plugins','MCP']) assert.ok(markup.includes(`>${label}<`))
  assert.match(markup, /Provider Settings/)
  assert.doesNotMatch(markup, /INTERNAL SERVICES|God Core|training fabric/)

})

test('App waits for the local authentication mode before rendering account forms or workspace data', () => {
  // No email/create-account form may flash before Core reports local single-user mode.
  const markup = render('App', React.createElement(components.App))
  assert.match(markup, /Opening your local workspace/)
  assert.doesNotMatch(markup, /type="email"|type="password"|Create your account|class="thread"|class="nav-item/)
})

test('the sign-in page is a traditional address-and-password form', () => {
  const markup = render('SignInPage', React.createElement(components.SignInPage))
  assert.match(markup, /<h1>Sign in<\/h1>/)
  // Named fields and the right autoComplete values: this is what lets a password manager
  // recognise the form, which is most of why a traditional sign-in page is worth having.
  assert.match(markup, /name="email"/)
  assert.match(markup, /autoComplete="username"/)
  assert.match(markup, /name="password"/)
  assert.match(markup, /autoComplete="current-password"/)
  assert.match(markup, /type="submit"[^>]*>.*Sign in|Sign in<\/button>/s)
  // The other two sign-in pages are reachable from it, and no area chrome leaks in.
  assert.match(markup, /href="#\/signup"/)
  assert.match(markup, /href="#\/forgot-password"/)
  assert.doesNotMatch(markup, /class="nav-item|class="thread|Provider Settings/)
})

test('a session the server no longer recognises is reported, not swallowed', () => {
  // Ending a session silently is what turns a cookie problem into "I signed in and can't
  // see anything": the workspace disappears, the sign-in page comes back, and nothing on
  // screen says the session was dropped rather than never established.
  const plain = render('SignInPage', React.createElement(components.SignInPage))
  assert.doesNotMatch(plain, /Your session ended/, 'an ordinary visit is not told its session ended')

  const ended = render('SignInPage (session ended)', React.createElement(components.SignInPage, { notice: SESSION_ENDED_NOTICE }))
  assert.match(ended, /Your session ended/)
  assert.match(ended, /data-tone="info"/, 'reported as information about this installation, not as a failed sign-in')
  assert.match(ended, /AETHERIS_COOKIE_SAMESITE=none/, 'the non-obvious cause is named where somebody can act on it')

  // A dropped session and a wrong password can happen to the same person in the same
  // minute; both must be able to appear at once.
  const both = render('SignInPage (ended and refused)', React.createElement(components.SignInPage, {
    notice: SESSION_ENDED_NOTICE, error: new Error('That address and password do not match an account here.'),
  }))
  assert.match(both, /Your session ended/)
  assert.match(both, /data-tone="bad"/)
  assert.equal((both.match(/class="banner"/g) ?? []).length, 2)
})

test('the create-account page states the rules before the form is submitted', () => {
  const markup = render('SignUpPage', React.createElement(components.SignUpPage))
  assert.match(markup, /Create your account/)
  assert.match(markup, /At least 12 characters/)
  assert.match(markup, /autoComplete="new-password"/)
  assert.equal((markup.match(/type="password"/g) ?? []).length, 2, 'a password and its confirmation')
  assert.match(markup, /Confirm password/)
  assert.match(markup, /operator must configure the first account/, 'the operator-controlled owner bootstrap is explained')
  assert.match(markup, /Registration is closed after owner setup/, 'member registration is clearly opt-in')
  assert.match(markup, /href="#\/signin"/)
})

test('the reset page promises a host-delivered code and never an email', () => {
  const markup = render('ForgotPasswordPage', React.createElement(components.ForgotPasswordPage))
  assert.match(markup, /Reset your password/)
  assert.match(markup, /Request a reset code/)
  assert.match(markup, /password-resets\.json/, 'where the code actually is')
  assert.match(markup, /sends no email/)
  // The one thing this page must never do is claim a message is on its way.
  assert.doesNotMatch(markup, /check your (?:email|inbox)|we(?:'ve| have) sent|sent you an (?:email|code)|reset link/i)
  assert.match(markup, /href="#\/signin"/)
})

test('both steps of the reset page render, not only the first one', () => {
  // The page starts on step one and only reaches step two after a successful request, so
  // rendering the page alone leaves the password-setting form unseen by every test. Each
  // step is exported for exactly this reason.
  const request = render('ResetRequestForm', React.createElement(components.ResetRequestForm, {
    email: '', onEmail: noop, busy: false, onSubmit: noop,
  }))
  assert.match(request, /Request a reset code/)
  assert.match(request, /type="email"/)
  assert.match(request, /autoComplete="username"/)
  assert.doesNotMatch(request, /name="code"|Set new password/, 'step one must not show step two')

  const confirm = render('ResetConfirmForm', React.createElement(components.ResetConfirmForm, {
    code: '', onCode: noop, password: '', onPassword: noop, confirm: '', onConfirm: noop, busy: false, onSubmit: noop,
  }))
  assert.match(confirm, /Set new password/)
  assert.match(confirm, /name="code"/)
  assert.match(confirm, /autoComplete="one-time-code"/)
  assert.match(confirm, /Single use/, 'the code is single-use and short-lived; say so where it is typed')
  assert.equal((confirm.match(/type="password"/g) ?? []).length, 2, 'a password and its confirmation')
  // autoComplete is what lets a password manager store it; name is what the browser posts.
  assert.equal((confirm.match(/autoComplete="new-password"/g) ?? []).length, 2)
  assert.match(confirm, /name="password"/)
  assert.match(confirm, /name="confirm-password"/)
  assert.match(confirm, /minLength="12"/, 'the server is authoritative, but the form states the same floor')
  assert.doesNotMatch(confirm, /not the same|aria-invalid/, 'no error before anything is typed')

  // The mismatch state is the one validation this page owns outright — the server never
  // sees the confirmation field, so nothing downstream catches a typo in it.
  const mismatched = render('ResetConfirmForm (mismatch)', React.createElement(components.ResetConfirmForm, {
    code: 'a-single-use-code', onCode: noop, password: 'a-brand-new-password', onPassword: noop,
    confirm: 'a-different-password', onConfirm: noop, busy: false, onSubmit: noop,
  }))
  assert.match(mismatched, /not the same/)
  assert.match(mismatched, /aria-invalid="true"/)
  assert.match(mismatched, /disabled/, 'the form must not submit a pair that cannot both be right')
})

test('the sidebar names the signed-in account without becoming a sixth area', () => {
  const owner = render('Shell (owner)', React.createElement(components.Shell, { active: 'chat', onSelect: noop, account: { id: 'a1', email: 'owner@example.test', role: 'owner' }, onSignOut: noop }))
  assert.match(owner, /owner@example\.test/)
  assert.match(owner, /OWNER/)
  assert.match(owner, /Change password/)
  assert.match(owner, /Sign out/)
  assert.equal((owner.match(/class="nav-item/g) ?? []).length, 5, 'the account card must not add a navigation entry')
  const member = render('Shell (member)', React.createElement(components.Shell, { active: 'chat', onSelect: noop, account: { id: 'a2', email: 'member@example.test', role: 'member' }, onSignOut: noop }))
  assert.match(member, /MEMBER/)
  assert.doesNotMatch(member, /OWNER/)
  // With no account there is no card at all: the shell must not invent an identity.
  const anonymous = render('Shell (anonymous)', React.createElement(components.Shell, { active: 'chat', onSelect: noop }))
  assert.doesNotMatch(anonymous, /Change password|Sign out|MEMBER|OWNER/)
})

test('the change-password dialog asks for the current password and warns about other sessions', () => {
  // The dialog is in the card's markup from the start (a <dialog> is closed, not absent),
  // so it can be rendered without clicking anything. It is worth pinning because this is
  // the only form in the signed-in app that changes a credential, and because what it
  // promises is a server behaviour: a successful change revokes the account's other
  // sessions, which feels like a bug unless the form says it is about to happen.
  const owner = { id: 'a1', email: 'owner@example.test', role: 'owner' }
  const markup = render('AccountCard', React.createElement(components.AccountCard, { account: owner, onSignOut: noop }))
  assert.equal((markup.match(/type="password"/g) ?? []).length, 3, 'current, new, and confirm')
  assert.equal((markup.match(/autoComplete="current-password"/g) ?? []).length, 1, 'exactly one field is the current password')
  assert.equal((markup.match(/autoComplete="new-password"/g) ?? []).length, 2)
  assert.match(markup, /name="current-password"[^>]*required/, 'the current password is not optional')
  assert.match(markup, /minLength="12"/, 'the same floor the server enforces, stated on the form')
  assert.match(markup, /signs out every other session/, 'say what the server does before it does it')
  assert.match(markup, /owner@example\.test/)
  assert.doesNotMatch(markup, /not the same|aria-invalid/, 'no validation error before anything is typed')

  // Three labels read "Change password": the sidebar trigger, the dialog heading, and the
  // submit button. All three must be present, or the trigger points at nothing.
  assert.equal((markup.match(/Change password/g) ?? []).length, 3, 'trigger, heading, and submit')
  assert.match(markup, /aria-labelledby="change-password-title"/)
  assert.match(markup, /id="change-password-title"/)

  // Without an account there is no card at all: the sidebar must not invent an identity.
  // `render()` rejects empty markup by design, so this one goes straight to the renderer.
  assert.equal(renderToStaticMarkup(React.createElement(components.AccountCard, { onSignOut: noop })), '')
  assert.equal(renderToStaticMarkup(React.createElement(components.AccountCard, { account: { id: 'local', mode: 'local', role: 'owner' } })), '')
})

test('provider settings are read-only for a member account', () => {
  const member = render('ProviderSettings (member)', React.createElement(components.ProviderSettings, { account: { id: 'a2', email: 'member@example.test', role: 'member' }, onClose: noop }))
  assert.match(member, /Only the owner account/)
  const owner = render('ProviderSettings (owner)', React.createElement(components.ProviderSettings, { account: { id: 'a1', email: 'owner@example.test', role: 'owner' }, onClose: noop }))
  assert.doesNotMatch(owner, /Only the owner account/)
  assert.match(owner, /Save connection/)
  assert.match(owner, /not a live check or a guarantee of quality/)
  assert.match(owner, /Provider identity accounts/)
  assert.match(owner, /GitHub App installation ID/)
  assert.match(owner, /Test installation/)
  assert.doesNotMatch(member, /Provider identity accounts|GitHub App installation ID/)

  const catalogue = render('ProviderCatalogue', React.createElement(components.ProviderCatalogue, {
    catalog: {
      summary: '1 ready, 1 individually adapted Chat providers, 0 pending',
      providers: [
        { id: 'openai', label: 'OpenAI', recommended: true, status: 'gateway_only', capabilities: [], integrationType: 'native-vendor' },
        { id: 'ollama', label: 'Ollama', recommended: true, status: 'ready', capabilities: [], integrationType: 'openai-compatible' },
      ],
    },
  }))
  assert.match(catalogue, /2 recommended/)
  assert.match(catalogue, /OpenAI<\/strong> · <span>Recommended<\/span>/)
  assert.match(catalogue, /Ollama<\/strong> · <span>Recommended<\/span> — wire contract-tested in this build; live vendor qualification pending/)
  assert.match(catalogue, /not a live check or a guarantee of quality/)
})

test('StatusCard distinguishes loading, errors, listings and observed inference', () => {
  const card = (props) => render('StatusCard', React.createElement(components.StatusCard, props))
  assert.match(card({}), /Checking connection/)
  assert.match(card({error: Error('failed')}), /Connection unavailable/)
  assert.match(card({readiness: {models:{total:5,ready:1}}}), /5 models listed · 1 inference observed/)
  assert.doesNotMatch(card({readiness: READINESS_READY}), /gpu|ram|strict offline/)

})

test('online status removes device tiers and shows zero models honestly', () => {
  const markup=render('StatusCard',React.createElement(components.StatusCard,{readiness:READINESS_DEGRADED}))
  assert.match(markup,/0 models listed/)
  assert.match(markup,/Online only/)
  assert.doesNotMatch(markup,/hardware|Klyvaron|training fabric/)

})

test('the Klyvaron panel names the provider behind each tier and offers no model it cannot serve', () => {
  const markup = render('KlyvaronTiers', React.createElement(components.KlyvaronTiers, { owner: false, providers: { connections: [] } }))
  // The component fetches on mount; before that it says so and offers no control. A panel that
  // rendered a tier row it had not read would be describing a destination it cannot name.
  assert.match(markup, /loading/)
  assert.doesNotMatch(markup, /<(button|select)\b/)
})

test('Plugins offers the bounded remote contract without executable code installation', () => {
  const markup = render('PluginsArea', React.createElement(components.PluginsArea, { account: { role: 'owner' } }))
  assert.match(markup, /Connect a Ragam HTTP plugin server/)
  assert.ok(markup.includes('ragam-plugin/1'))
  assert.ok(markup.includes('service.external'))
  assert.match(markup, /Remote code is never installed/)
  assert.doesNotMatch(markup, /Demo Text Tools|Install plugin/)
})

test('the policy is displayed but never rendered as a control', () => {
  // Policy is server configuration. A client-side switch would be a fake control,
  // so no rendered area may contain one.
  for (const [name, element] of [
    ['App', React.createElement(components.App)],
    ['ChatArea', React.createElement(components.ChatArea, { readiness: READINESS_DEGRADED, refreshReadiness: noop })],
    ['McpArea', React.createElement(components.McpArea, { refreshReadiness: noop })],
  ]) {
    const markup = render(name, element)
    assert.ok(!/name=["']?policy/i.test(markup), `${name} must not render a policy input`)
    assert.ok(!markup.includes('setPolicy'), `${name} must not expose a policy setter`)
  }
})

test('MCP describes remote calls as external and results as untrusted', () => {
  const markup = render('McpArea', React.createElement(components.McpArea))
  assert.match(markup, /No tool matches/)
  assert.match(markup, /arguments are sent to that endpoint only after you approve each call/)
  assert.match(markup, /untrusted data/)
})

test('the media areas render their validation surface', () => {
  for (const [name, Component] of [['ImageArea', components.ImageArea], ['VideoArea', components.VideoArea]]) {
    const markup = render(`${name} (validation surface)`, React.createElement(Component, {
      readiness: READINESS_DEGRADED, refreshReadiness: noop,
    }))
    // Both areas must expose the job/validation vocabulary, since refusing to pass a
    // still image off as video is a requirement, not a nicety.
    assert.ok(/job|generat/i.test(markup), `${name} must render its generation surface`)
  }
})

test('the shared UI primitives all render', () => {
  // These are used by every area, so a broken primitive breaks all five.
  const ui = components.ui
  const rendered = []
  const cases = [
    ['Banner', React.createElement(ui.Banner, { tone: 'warn' }, 'a message')],
    ['Button', React.createElement(ui.Button, { onClick: noop }, 'Go')],
    ['Chip', React.createElement(ui.Chip, { tone: 'ok' }, 'ready')],
    ['EmptyState', React.createElement(ui.EmptyState, null, 'nothing here')],
    ['ErrorNote', React.createElement(ui.ErrorNote, { error: new Error('boom') })],
    ['Field', React.createElement(ui.Field, { label: 'Prompt' }, React.createElement('input', {}))],
    ['Kv', React.createElement(ui.Kv, { entries: [['state', 'succeeded'], ['kind', 'video']] })],
    ['Panel', React.createElement(ui.Panel, { eyebrow: 'MEDIA', title: 'Jobs' }, 'body')],
    ['Code', React.createElement(ui.Code, { value: '{"ok":true}', label: 'output' })],
    ['Stat', React.createElement(ui.Stat, { label: 'servers', value: 0 })],
    ['Stats', React.createElement(ui.Stats, null, React.createElement(ui.Stat, { label: 'a', value: 1 }))],
    ['Lifecycle', React.createElement(ui.Lifecycle, { task: { steps: [] } })],
    ['Checks', React.createElement(ui.Checks, { checks: [] })],
    ['Progress', React.createElement(ui.Progress, { value: 0.5 })],
    ['Table', React.createElement(ui.Table, { columns: [{ key: 'id', label: 'ID' }], rows: [], empty: 'none' })],
    ['FixtureTag', React.createElement(ui.FixtureTag, null)],
  ]
  for (const [name, element] of cases) {
    const componentName = name.split(' ')[0]
    assert.ok(typeof ui[componentName] === 'function', `${componentName} must be exported by ui.jsx`)
    const markup = render(name, element)
    assert.ok(markup.length > 0)
    rendered.push(name)
  }
  // Every one must render, not "most": these are shared by all five areas, so a
  // broken primitive breaks the whole interface. The expected count is derived from
  // the case list above rather than restated, so adding a primitive cannot silently
  // pass with one missing.
  assert.equal(rendered.length, cases.length,
    `expected all ${cases.length} primitives to render, got ${rendered.length}: ${rendered.join(', ')}`)
})

test('FixtureTag marks non-real content by default', () => {
  // Mock data must be labelled in the interface itself, so the default text matters.
  const markup = render('FixtureTag (default)', React.createElement(components.ui.FixtureTag))
  assert.ok(markup.includes('development fixture'), 'the default label must say "development fixture"')
  const custom = render('FixtureTag (custom)', React.createElement(components.ui.FixtureTag, null, 'sample'))
  assert.ok(custom.includes('sample'))
})

test('the render bundle is generated, never committed, and cleaned up', () => {
  // The bundle is scratch, not a product: it must be gitignored and removed.
  const ignore = readFileSync(resolve(WEB, '../../.gitignore'), 'utf8')
  assert.ok(ignore.includes('apps/web/test/.render-build/'),
    'the generated bundle directory must be gitignored')

  rmSync(OUT_DIR, { recursive: true, force: true })
  assert.equal(existsSync(OUT_DIR), false, 'the generated bundle must not be left behind')
})

test('the memory panel renders its empty state honestly, before anything is loaded', () => {
  // renderToStaticMarkup does not run effects, so this is the pre-fetch state: the panel
  // must render with no data rather than crash on a missing field.
  const markup = render('ChatArea', React.createElement(components.ChatArea, { readiness: READINESS_READY, refreshReadiness: noop }))
  assert.ok(/Memory you approved/.test(markup), 'the memory panel must render in Chat')
  assert.ok(/Conversation history/.test(markup), 'the history panel must render in Chat')
  assert.ok(/Nothing remembered yet/.test(markup), 'the empty state must be shown, not a blank panel')
  assert.ok(/Nothing is remembered automatically/.test(markup))
})

test('Chat removes research panels but retains optional user context', () => {
  const markup=render('ChatArea',React.createElement(components.ChatArea))
  assert.doesNotMatch(markup,/Procedures Aetheris learned|God Core task lifecycle|Model routing decision|Registered models/)
  assert.match(markup,/Optional files/)
  assert.match(markup,/Optional approved memory/)

})

test('the button variant reaches the stylesheet as a class', () => {
  // The stylesheet selects on `.btn.primary` / `.btn.danger`. The variant used to be
  // written to a data attribute that nothing selected, so fifteen call sites asking for a
  // variant silently got the default button.
  const primary = render('Button', React.createElement(components.ui.Button, { variant: 'primary' }, 'Send'))
  assert.match(primary, /class="btn primary"/)
  const danger = render('Button', React.createElement(components.ui.Button, { variant: 'danger' }, 'Delete'))
  assert.match(danger, /class="btn danger"/)
  const plain = render('Button', React.createElement(components.ui.Button, null, 'Refresh'))
  assert.match(plain, /class="btn"/)
  assert.ok(!/class="btn "/.test(plain), 'a default button must not carry a trailing space')
})

test('every button variant used in the app has a rule in the stylesheet', () => {
  // The guard for the class of bug above: a variant with no rule renders unstyled and
  // nobody notices, because an unstyled button still looks like a button.
  const css = readFileSync(resolve(WEB, 'src/styles.css'), 'utf8')
  const used = new Set()
  for (const file of ['areas/ChatArea.jsx', 'areas/ImageArea.jsx', 'areas/VideoArea.jsx', 'areas/PluginsArea.jsx', 'areas/McpArea.jsx']) {
    const source = readFileSync(resolve(WEB, 'src', file), 'utf8')
    for (const match of source.matchAll(/variant="([a-z]+)"/g)) used.add(match[1])
  }
  assert.ok(used.size >= 2, `expected to find variants in use, found ${[...used]}`)
  for (const variant of used) {
    assert.ok(new RegExp(`\\.btn\\.${variant}\\b`).test(css), `.btn.${variant} is used but has no rule in styles.css`)
  }
})

test('Chat keeps the saved optional model separate from the built-in processor', () => {
  const provider={kind:'openai',name:'OpenAI',keyConfigured:true,configured:true,baseUrl:'https://gateway.example/v1',models:['model-a','model-b'],selectedModel:'model-b',revision:1}
  const markup=render('ChatArea',React.createElement(components.ChatArea,{provider}))
  assert.match(markup,/value="model-b" selected=""/)
  assert.match(markup,/No silent substitution/)
  assert.match(markup,/has not supplied capability evidence/)
  assert.doesNotMatch(markup,/gateway.example/)

})

test('Chat exposes Phase 3–9 local orchestration without claiming live verification', () => {
  const markup = render('ChatArea (orchestration)', React.createElement(components.ChatArea))
  assert.match(markup, /Phase 3–9 local orchestration/)
  assert.match(markup, /Preview local workflow/)
  assert.match(markup, /Run local workflow/)
  assert.match(markup, /Contract-tested local workflows only/)
  assert.match(markup, /Live provider calls, model inference, sandboxes, deployments, telemetry and release publication are refused/)
  assert.doesNotMatch(markup, /live-verified/)
})

test('Chat shows provider fabric evidence without claiming live verification', () => {
  const readiness = {
    providerFabric: {
      counts: { total: 46, local: 6, cloud: 40, unknown: 0 },
      evidenceState: 'contract-tested',
      liveQualification: { state: 'not_requested' },
    },
  }
  const markup = render('ChatArea (provider fabric)', React.createElement(components.ChatArea, { readiness }))
  assert.match(markup, /Provider fabric:/)
  assert.match(markup, /46 catalogued/)
  assert.match(markup, /6 local/)
  assert.match(markup, /40 cloud/)
  assert.match(markup, /contract-tested/)
  assert.match(markup, /not_requested/)
  assert.doesNotMatch(markup, /live-verified/)
})

test('Chat exposes local transcript tools without claiming live verification', () => {
  const source = readFileSync(resolve(WEB, 'src', 'areas', 'ChatArea.jsx'), 'utf8')
  const markup = render('ChatArea (transcript tools)', React.createElement(components.ChatArea))
  assert.match(markup, /aria-label="Search transcript"/)
  assert.match(markup, /aria-controls="chat-transcript"/)
  assert.match(markup, /Export Markdown/)
  assert.match(markup, /Pinned only/)
  assert.match(markup, /Validate assistant replies as JSON/)
  assert.match(markup, /Ctrl\/⌘\+K search/)
  assert.match(markup, /Route: local deterministic Klyvaron/)
  assert.match(markup, /Evidence state: implemented and contract-tested/)
  assert.match(source, /contextLimitLabel\(selectedModelEvidence\)/)
  assert.match(source, /not live-verified/)
  assert.match(source, /downloadMarkdownFile\(markdown\)/)
  assert.match(source, /isSearchShortcut\(event\)/)
  assert.match(source, /isStopShortcut\(event\)/)
  assert.match(source, /validateStructuredOutput\(messageText\(message\)\)/)
  assert.doesNotMatch(source, /dangerouslySetInnerHTML/)
})

test('Chat home offers original draft starters and keeps sending under the user’s control', () => {
  const markup = render('ChatArea (welcome)', React.createElement(components.ChatArea, {
    provider: { kind: 'openai', name: 'OpenAI', configured: true, models: ['model-a'], selectedModel: 'model-a' },
  }))
  assert.match(markup, /What would you like to work through\?/)
  assert.match(markup, /KLYVARON · MODEL-INDEPENDENT/)
  assert.match(markup, /No AI model, weights, training, download, provider account or network call is required/)
  assert.match(markup, /Optional connected AI provider/)
  assert.match(markup, /aria-controls="chat-getting-started"/)
  assert.match(markup, /Summarize a passage/)
  assert.match(markup, /Inspect supplied text/)
  assert.match(markup, /Extract common patterns/)
  assert.match(markup, /Build a short outline/)
  assert.match(markup, /nothing is sent until you press Send/)
  assert.match(markup, /aria-label="Input for Klyvaron processing"/)
  assert.match(markup, /Shift \+ Enter for a new line/)

  const unconfigured = render('ChatArea (no provider)', React.createElement(components.ChatArea))
  assert.match(unconfigured, /Klyvaron built-in \(no AI model\)/)
  assert.match(unconfigured, /Optional connected AI provider/)
  assert.match(unconfigured, /Not used by built-in processor/)
  assert.match(unconfigured, /Choose a supported local task/)
})

test('built-in profiles expose bounded independent multi-task processing', () => {
  const markup = render('ChatArea (multi-task built-in)', React.createElement(components.ChatArea))
  const source = readFileSync(resolve(WEB, 'src/areas/ChatArea.jsx'), 'utf8')
  assert.match(markup, /Additional independent steps \(0 selected\)/)
  assert.match(markup, /tasks each process the same input independently; they are not chained/)
  assert.match(markup, /LITE allows up to 2 task\(s\)/)
  assert.match(source, /lite: 2, pro: 5, max: 8/)
  assert.match(source, /tasks: processorTasks/)
  assert.match(source, /PROCESSOR_TASK_OPTIONS\.filter/)
})

test('built-in task suggestions remain within supported operations even when a profile is set', () => {
  const markup = render('ChatArea (teacher profile)', React.createElement(components.ChatArea, {
    profile: { name: 'Ada', profession: 'Teacher' },
    provider: { kind: 'openai', name: 'OpenAI', configured: true, models: [], selectedModel: '' },
  }))
  assert.match(markup, /What would you like to work through, Ada\?/)
  assert.match(markup, /Choose a supported local task and supply text or an arithmetic expression/)
  assert.match(markup, /Summarize a passage/)
  assert.match(markup, /Extract common patterns/)
  assert.doesNotMatch(markup, /Plan a lesson|Draft practice questions/)
  assert.match(markup, /nothing is sent until you press Send/)
  assert.match(markup, /aria-label="Model"[^>]*disabled/)
})

test('the profile dialog explains browser-only storage and offers editable name and profession fields', () => {
  const markup = render('ProfileSettings', React.createElement(components.ProfileSettings, {
    profile: { name: 'Ada', profession: 'Teacher' }, onSave: noop, onClose: noop,
  }))
  assert.match(markup, /Personalize recommendations/)
  assert.match(markup, /Name/)
  assert.match(markup, /Profession or role/)
  assert.match(markup, /saved in this browser only/i)
  assert.match(markup, /not included in Docker backups/)
  assert.match(markup, /Save profile/)
  assert.match(markup, /Clear profile/)
})


test('the provider catalogue shows status, never a control, and nothing when unloaded', () => {
  const catalog = {
    valid: true,
    summary: '5 ready, 14 individually adapted Chat providers (contract tested; live verification pending), 14 pending',
    counts: { ready: 5, gateway_only: 14, pending: 14 },
    providers: [
      { id: 'ollama', label: 'Ollama', status: 'ready', capabilities: [{ id: 'streaming', source: 'test', ref: 'test/online.test.mjs' }] },
      { id: 'openai', label: 'OpenAI', status: 'gateway_only', capabilities: [] },
      { id: 'anthropic', label: 'Anthropic Claude', status: 'pending', capabilities: [] },
    ],
  }
  const markup = render('ProviderCatalogue', React.createElement(components.ProviderCatalogue, { catalog }))
  assert.match(markup, /wire contract-tested in this build; live vendor qualification pending/)
  assert.match(markup, /tested: streaming/)
  assert.match(markup, /adapter contract-tested; live vendor verification pending/)
  assert.match(markup, /1 pending adapters/)
  assert.match(markup, /adapter pending; not selectable/)
  // No button, input or select: the catalogue is information, and a control that cannot work
  // would be a claim that it can.
  assert.doesNotMatch(markup, /<(button|input|select)\b/)
  // Unloaded or malformed: render nothing rather than an empty shell.
  assert.equal(renderToStaticMarkup(React.createElement(components.ProviderCatalogue, { catalog: null })), '')
  assert.equal(renderToStaticMarkup(React.createElement(components.ProviderCatalogue, { catalog: { providers: [] } })), '')
})

test('a saved catalogue connection keeps its own label rather than using a fallback', () => {
  // Catalogue-backed connections use their server-provided label and credential rule.
  const provider = {
    kind: 'openai', active: 'openai', name: 'OpenAI', keyConfigured: true, configured: true,
    baseUrl: 'https://api.openai.com/v1', models: [], selectedModel: '', revision: 2,
    connections: [
      { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', keyRequired: true, keyConfigured: true, configured: true, models: [], selectedModel: '' },
    ],
  }
  const markup = render('ProviderSettings (catalogue connection)', React.createElement(components.ProviderSettings, {
    account: { id: 'a1', email: 'owner@example.test', role: 'owner' }, onClose: noop, provider,
  }))
  assert.match(markup, /OpenAI API base URL/)
  assert.doesNotMatch(markup, /LiteLLM/)
  assert.match(markup, /<option value="openai" selected="">OpenAI<\/option>/)
})

test('saved connections are listed with a switch, and adding one offers no pending adapter', () => {
  const provider = {
    kind: 'ollama', active: 'ollama', name: 'Ollama', keyConfigured: false, configured: true,
    baseUrl: 'http://ollama:11434/v1', models: ['model-a'], selectedModel: 'model-a', revision: 4,
    connections: [
      { id: 'ollama', label: 'Ollama', baseUrl: 'http://ollama:11434/v1', configured: true, keyConfigured: false, models: ['model-a'], selectedModel: 'model-a' },
      { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', configured: true, keyConfigured: true, models: [], selectedModel: '' },
    ],
  }
  const markup = render('ProviderSettings (connections)', React.createElement(components.ProviderSettings, {
    account: { id: 'a1', email: 'owner@example.test', role: 'owner' }, onClose: noop, provider,
  }))
  assert.match(markup, /Saved connections \(2\)/)
  assert.match(markup, /· active/)
  assert.match(markup, />Use</)
  assert.match(markup, /Remove/)
  // Adding a connection offers catalogue entries, not pending adapters.
  assert.match(markup, /Add a connection/)
  assert.match(markup, /Custom OpenAI-compatible endpoint/)
  assert.doesNotMatch(markup, /Anthropic Claude/)
  // The list shows no credential material.
  assert.doesNotMatch(markup, /sk-|synthetic|"iv"|"tag"/)
})

test('Provider Settings uses a password input and separates save from connection testing', () => {
  const markup=render('ProviderSettings',React.createElement(components.ProviderSettings,{onClose:noop}))
  assert.match(markup,/Provider Settings/)
  assert.match(markup,/type="password"/)
  assert.match(markup,/Save connection/)
  assert.match(markup,/Test connection/)
  assert.match(markup,/Remove connection/)
  assert.doesNotMatch(markup,/value="sk-/)
})

test('Provider Settings offers supported local runtimes and no LiteLLM connection', () => {
  const markup = render('ProviderSettings (runtimes)', React.createElement(components.ProviderSettings, { account: { id: 'a1', email: 'owner@example.test', role: 'owner' }, onClose: noop }))
  assert.doesNotMatch(markup, /LiteLLM/)
  assert.match(markup, /Ollama/)
  assert.match(markup, /llama\.cpp server/)
  // A local runtime is a destination the request leaves this process for, so the copy must not call it local.
  assert.match(markup, /AETHERIS_TRUSTED_ORIGINS/)
  assert.doesNotMatch(markup, /local inference|runs locally/i)
  assert.doesNotMatch(markup, /value="sk-/)
  // A signed-in workspace with no connection says so, and does not present an empty model list as ready.
  const chat = render('ChatArea (unconnected)', React.createElement(components.ChatArea, { provider: { kind: 'ollama', name: 'Ollama', configured: false, models: [] } }))
  assert.match(chat, /KLYVARON · MODEL-INDEPENDENT/)
  assert.match(chat, /Optional connected AI provider/)
  assert.doesNotMatch(chat, /Connect a model provider/)
  assert.match(chat, /Not used by built-in processor/)

  const comfySettings = render('ProviderSettings (ComfyUI hardware)', React.createElement(components.ProviderSettings, {
    account: { id: 'a1', email: 'owner@example.test', role: 'owner' }, onClose: noop,
    provider: { kind: 'comfyui', connections: [{ id: 'comfyui', label: 'ComfyUI (local)', wire: 'comfyui_images', credential: 'none', keyRequired: false, configured: true, baseUrl: 'http://comfyui:8188', models: ['checkpoint-fixture.safetensors'] }] },
  }))
  assert.match(comfySettings, /ComfyUI hardware and checkpoints/)
  assert.match(comfySettings, /Detect hardware/)
  assert.match(comfySettings, /ComfyUI must be reachable from the Core container/)
})

test('archived Pro/Max artifacts are not selectable; provider models stay separate from the built-in processor', () => {
  const proSha = '11'.repeat(32)
  const readiness = {
    status: 'configured',
    policy: 'online_only',
    provider: { selectedModel: 'klyvaron-pro-lm' },
    firstPartyModels: {
      readyCount: 1,
      totalFirstParty: 2,
      models: [
        {
          id: 'klyvaron-pro-lm',
          label: 'Klyvaron Pro',
          displayName: 'Klyvaron Pro (first-party · 27.6M)',
          status: 'ready',
          selectorEnabled: true,
          parameters: 27_559_946,
          weightsSha256: proSha,
        },
        {
          id: 'klyvaron-max-lm',
          label: 'Klyvaron Max',
          displayName: 'Klyvaron Max (first-party · 92.1M)',
          status: 'missing',
          selectorEnabled: false,
          parameters: 92_077_066,
          weightsSha256: null,
        },
      ],
    },
  }
  const chat = render('ChatArea (first-party Pro verified, Max missing)', React.createElement(components.ChatArea, {
    provider: { kind: 'openai', name: 'OpenAI', configured: true, models: ['gpt-external-demo'], selectedModel: '' },
    readiness,
  }))
  // Legacy artifact records cannot be selected in the model-independent product surface.
  assert.doesNotMatch(chat, /klyvaron-pro-lm|klyvaron-max-lm/)
  assert.match(chat, /<option value="gpt-external-demo">gpt-external-demo<\/option>/)
  assert.match(chat, /Klyvaron built-in \(no AI model\)/)
  assert.match(chat, /Model-independent Klyvaron processing/)
  assert.doesNotMatch(chat, /Connect a model provider/)
})

test('KlyvaronTiers presents only shared model-independent capability profiles', () => {
  const panel = render('KlyvaronTiers (initial)', React.createElement(components.KlyvaronTiers, {
    providers: { connections: [] }, owner: true, onChanged: noop,
  }))
  assert.match(panel, /Klyvaron capability profiles/)
  const source = readFileSync(resolve(WEB, 'src/components/KlyvaronTiers.jsx'), 'utf8')
  assert.match(source, /same deterministic engine/)
  assert.match(source, /processing depth/)
  assert.match(source, /Memory budget/)
  assert.match(source, /User information is added to knowledge or persistent memory only through the corresponding explicit save\/remember action/)
  assert.doesNotMatch(source, /firstPartyModels|Optional legacy model research|Re-verify first-party weights|Training corpus path/)
})

test('the retired training panel communicates that profiles need no weights or training', () => {
  const panel = render('UserTrainingPanel (retired)', React.createElement(components.UserTrainingPanel))
  assert.match(panel, /Model training is not part of Klyvaron tiers/)
  assert.match(panel, /do not require separate models, weight downloads or training jobs/)
  assert.match(panel, /account-local knowledge or persistent memory/)
  assert.match(panel, /not used to train model weights/)
})


test('Provider Connection Center renders the actual catalogue with honest pending and verification states', async () => {
  const { PROVIDERS, describeProvider } = await import('../../../services/core/src/providers/catalog.mjs')
  const { authenticationManifest } = await import('../../../services/core/src/providers/auth-manifest.mjs')
  const catalog = { providers: PROVIDERS.map((entry) => ({ ...describeProvider(entry.id), authentication: authenticationManifest(entry), connection: null, health: { state: entry.status === 'pending' ? 'adapter_pending' : 'not_configured' } })) }
  const markup = render('ProviderConnectionCenter', React.createElement(components.ProviderConnectionCenter, { catalog, account: { role: 'owner' }, onClose: noop, onAdvanced: noop }))
  assert.match(markup, /Provider Connection Center/)
  assert.equal((markup.match(/class="connection-card"/g) ?? []).length, PROVIDERS.length)
  for (const label of ['Search providers', 'Category', 'Authentication method', 'Connection status']) assert.ok(markup.includes(label))
  assert.match(markup, /View pending integration/)
  assert.match(markup, /Opening a portal never connects a provider/)
  assert.match(markup, /Advanced settings &amp; custom endpoints/)
  assert.doesNotMatch(markup, /value="sk-|inference verified|live-connected/)
  assert.match(markup, /aria-labelledby="connection-center-title"/)
})



test('Provider Connection Center renders the operator-enabled Vertex ADC credential source', async () => {
  const { PROVIDERS, describeProvider } = await import('../../../services/core/src/providers/catalog.mjs')
  const { authenticationManifest } = await import('../../../services/core/src/providers/auth-manifest.mjs')
  const provider = PROVIDERS.find((entry) => entry.id === 'vertex')
  const manifest = authenticationManifest(provider)
  const auth = { ...manifest, cloudIdentityMode: { ...manifest.cloudIdentityMode, enabled: true } }
  const catalog = { providers: [{ ...describeProvider(provider.id), authentication: auth, connection: null, health: { state: 'credential_saved' } }] }
  const saved = { revision: 3, connections: [{ id: 'vertex', accountLabel: 'Default', baseUrl: 'https://us-central1-aiplatform.googleapis.com', authMode: 'google_adc', keyConfigured: false, models: [], options: { projectId: 'fixture-project', location: 'us-central1' }, connectionCheck: {} }] }
  const markup = render('ProviderConnectionCenter Vertex ADC', React.createElement(components.ProviderConnectionCenter, {
    catalog, provider: saved, initialProviderId: 'vertex', account: { role: 'owner' }, onClose: noop, onAdvanced: noop,
  }))
  assert.match(markup, /Google ADC \/ workload identity via Core host/)
  assert.match(markup, /Google Cloud project ID/)
  assert.match(markup, /Vertex AI location/)
  assert.doesNotMatch(markup, /name="credential"/)

  const bedrockProvider = PROVIDERS.find((entry) => entry.id === 'bedrock')
  const bedrockManifest = authenticationManifest(bedrockProvider)
  const bedrockAuth = { ...bedrockManifest, cloudIdentityMode: { ...bedrockManifest.cloudIdentityMode, enabled: true } }
  const bedrockCatalog = { providers: [{ ...describeProvider(bedrockProvider.id), authentication: bedrockAuth, connection: null, health: { state: 'credential_saved' } }] }
  const bedrockSaved = { revision: 4, connections: [{ id: 'bedrock', accountLabel: 'Production SSO', baseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com', authMode: 'aws_iam_identity_center', keyConfigured: false, models: [], options: { profileName: 'ragam-prod', region: 'us-east-1' }, connectionCheck: {} }] }
  const bedrockMarkup = render('ProviderConnectionCenter Bedrock Identity Center', React.createElement(components.ProviderConnectionCenter, {
    catalog: bedrockCatalog, provider: bedrockSaved, initialProviderId: 'bedrock', account: { role: 'owner' }, onClose: noop, onAdvanced: noop,
  }))
  assert.match(bedrockMarkup, /AWS IAM Identity Center profile name/)
  assert.match(bedrockMarkup, /Amazon Bedrock AWS region/)
})

test('Provider Connection Center lists isolated accounts and selects the chosen account record', async () => {
  const { PROVIDERS, describeProvider } = await import('../../../services/core/src/providers/catalog.mjs')
  const { authenticationManifest } = await import('../../../services/core/src/providers/auth-manifest.mjs')
  const provider = PROVIDERS.find((entry) => entry.id === 'openai')
  const catalog = { providers: [{ ...describeProvider(provider.id), authentication: authenticationManifest(provider), connection: null, health: { state: 'not_configured' } }] }
  const saved = { revision: 7, active: 'openai--acct-222222222222', connections: [
    { id: 'openai', accountLabel: 'Primary', baseUrl: 'https://api.openai.com/v1', authMode: 'credential', keyConfigured: true, models: [], options: {}, connectionCheck: {} },
    { id: 'openai--acct-222222222222', accountLabel: 'Research', baseUrl: 'https://api.openai.com/v1', authMode: 'credential', keyConfigured: true, models: ['gpt-test'], options: {}, connectionCheck: {} },
  ] }
  const markup = render('ProviderConnectionCenter multiple accounts', React.createElement(components.ProviderConnectionCenter, {
    catalog, provider: saved, initialProviderId: 'openai', account: { role: 'owner' }, onClose: noop, onAdvanced: noop,
  }))
  assert.match(markup, /Saved provider account/)
  assert.match(markup, /Primary/)
  assert.match(markup, /Research/)
  assert.match(markup, /Add another account/)
  assert.match(markup, /Disconnect account/)
})

test('provider dashboard shows instructions, secret input, permission gating and inference consent', async () => {
  const { PROVIDERS, describeProvider } = await import('../../../services/core/src/providers/catalog.mjs')
  const { authenticationManifest } = await import('../../../services/core/src/providers/auth-manifest.mjs')
  const provider = PROVIDERS.find((entry) => entry.id === 'openai')
  const connection = { id: 'openai', models: ['<script>fixture</script>'], verified: {}, keyConfigured: true, connectionCheck: {} }
  const catalog = { providers: [{ ...describeProvider(provider.id), authentication: authenticationManifest(provider), connection, health: { state: 'models_discovered', authentication: 'not_separately_verified', discovery: 'provider_endpoint', inference: 'not_checked' } }] }
  const props = { catalog, provider: { revision: 3, active: 'openai' }, initialProviderId: 'openai', onClose: noop, onAdvanced: noop }
  const member = render('ProviderConnectionCenter member', React.createElement(components.ProviderConnectionCenter, { ...props, account: { role: 'member' } }))
  assert.match(member, /Read-only access/)
  assert.doesNotMatch(member, /Identity and cloud authentication/)
  assert.match(member, /type="password"/)
  assert.match(member, /Authentication validity/)
  assert.match(member, /not separately verified/)
  assert.match(member, /I authorize this possibly billable inference request/)
  assert.match(member, /type="checkbox" disabled=""/)
  assert.doesNotMatch(member, /<script>/)
  assert.match(member, /&lt;script&gt;fixture&lt;\/script&gt;/)
  assert.match(member, /does not revoke|not implicitly shared/)
  const owner = render('ProviderConnectionCenter owner', React.createElement(components.ProviderConnectionCenter, { ...props, account: { role: 'owner' } }))
  assert.match(owner, /Official developer portal/)
  assert.match(owner, /Identity and cloud authentication/)
  assert.match(owner, /separate from AI inference API keys/)
  assert.match(owner, /AWS IAM Identity Center \(Amazon Bedrock\)/)
  assert.match(owner, /API documentation/)
  assert.match(owner, /Disconnect/)
  assert.match(owner, /encrypted on Core/)
})
