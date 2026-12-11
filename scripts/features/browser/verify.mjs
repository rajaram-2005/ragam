#!/usr/bin/env node
// Real personal launcher, built assets and API. No account fixture/API mocking.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { startSelfHost } from '../../self-host.mjs'

const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--out')) throw new Error('Usage: node scripts/features/browser/verify.mjs [--out report.json]')
const dir = mkdtempSync(join(tmpdir(), 'ragam-workspace-browser-'))
const output = args.length ? resolve(args[1]) : join(tmpdir(), `ragam-browser-${Date.now()}.json`)
const errors = [], externalAttempts = [], checks = []
let app, browser, page
const report = { schema: 'ragam-workspace-browser/1', status: 'FAIL', checks, errors, externalAttempts, mockedResponses: 0, webSecurityDisabled: false }
async function check(id, work) {
  await work()
  checks.push({ id, status: 'PASS' })
  console.log(`PASS ${id}`)
}
try {
  app = await startSelfHost({ env: { RAGAM_SELF_HOST_DATA_DIR: dir, AETHERIS_TELEMETRY_ENABLED: 'false' }, stdout: () => {} })
  browser = await chromium.launch({
    ...(process.env.RAGAM_CHROMIUM_EXECUTABLE ? { executablePath: process.env.RAGAM_CHROMIUM_EXECUTABLE } : { channel: 'chrome' }),
    headless: true,
    // Some isolated containers cannot use Chromium's OS sandbox. This opt-in
    // does NOT disable same-origin, web security or Content Security Policy.
    args: process.env.RAGAM_BROWSER_NO_SANDBOX === '1' ? ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote'] : [],
  })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' })
  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin === app.url || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    externalAttempts.push(`${url.protocol}//${url.host}`)
    await route.abort('blockedbyclient')
  })
  page = await context.newPage()
  page.setDefaultTimeout(15_000)
  page.on('pageerror', error => errors.push(error.name))
  page.on('console', message => {
    if (message.type() === 'error') errors.push('browser_console_error')
  })
  const title = { chat: 'Chat', image: 'Image', video: 'Video', plugins: 'Plugins', mcp: 'MCP' }
  for (const area of Object.keys(title)) {
    await check(`navigation.${area}`, async () => {
      await page.goto(`${app.url}/#/${area}`)
      await page.locator('.main-shell').waitFor()
      await page.getByRole('heading', { name: title[area], exact: true }).waitFor()
      if (area === 'mcp') await page.getByText('connection.status', { exact: true }).first().waitFor()
      if (area === 'plugins') await page.getByText('Online connection status', { exact: true }).first().waitFor()
    })
  }
  await check('personal.no_account_and_no_provider_required', async () => {
    const auth = await context.request.get(`${app.url}/api/auth`)
    const status = await auth.json()
    assert.equal(status.mode, 'local')
    assert.equal(status.account.role, 'owner')
    const providers = await (await context.request.get(`${app.url}/api/providers`)).json()
    assert.equal(providers.configured, false)
    assert.equal((await context.cookies()).length, 0)
  })
  await check('enquiries.reviewed_answers_privacy_fallback_and_mobile_access', async () => {
    await page.goto(`${app.url}/#/chat`)
    await page.getByRole('region', { name: 'Private workspace and owner contact', exact: true }).waitFor()
    const storageBefore = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))
    const mutations = []
    const track = request => { if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET') mutations.push(request.method()) }
    page.on('request', track)
    await page.getByRole('button', { name: 'Help & enquiries', exact: true }).click()
    const help = page.getByRole('dialog', { name: 'Ragam help & enquiries', exact: true })
    const log = help.getByRole('log', { name: 'Enquiry conversation', exact: true })
    await help.waitFor()
    await help.getByText('Browse reviewed product topics (18)', { exact: true }).click()
    await help.getByRole('button', { name: 'Do I need a company server or VPN?', exact: true }).click()
    assert.match(await log.innerText(), /No\. Your device is your independent private workspace/)
    await log.getByText('Reviewed documentation sources', { exact: true }).click()
    await log.getByText('docs/private-device-contact.md', { exact: true }).waitFor()
    await help.getByLabel('Your product question', { exact: true }).fill('Guarantee my refund tomorrow')
    await help.getByRole('button', { name: 'Ask FAQ assistant', exact: true }).click()
    assert.match(await log.innerText(), /do not have an approved answer/)
    const contact = help.getByRole('link', { name: 'Contact owner on Telegram ↗', exact: true })
    assert.equal(await contact.getAttribute('href'), 'https://t.me/ramkpraja05')
    assert.equal(await contact.getAttribute('referrerpolicy'), 'no-referrer')
    const botLink = help.getByRole('link', { name: 'Ask Ragam bot on Telegram ↗', exact: true })
    assert.equal(await botLink.getAttribute('href'), 'https://t.me/klyvaron_bot')
    assert.equal(await botLink.getAttribute('referrerpolicy'), 'no-referrer')
    assert.equal(await botLink.getAttribute('rel'), 'noopener noreferrer')
    await help.getByLabel('Your product question', { exact: true }).fill('password=PRIVATE_TEST_SECRET')
    await help.getByRole('button', { name: 'Ask FAQ assistant', exact: true }).click()
    assert.ok(!(await help.innerText()).includes('PRIVATE_TEST_SECRET'))
    assert.equal(await help.getByLabel('Your product question', { exact: true }).inputValue(), '')
    await help.getByRole('button', { name: 'Clear enquiry chat', exact: true }).click()
    assert.equal(await log.locator('article').count(), 0)
    await page.keyboard.press('Escape')
    await help.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Help & enquiries', exact: true }).click()
    await help.waitFor()
    assert.equal(await log.locator('article').count(), 0, 'closing must discard temporary enquiries')
    await help.getByRole('button', { name: 'Close help', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    for (const area of Object.keys(title)) {
      await page.goto(`${app.url}/#/${area}`)
      await page.getByRole('heading', { name: title[area], exact: true }).waitFor()
      await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
      await page.getByRole('button', { name: 'Help & enquiries', exact: true }).click()
      await help.waitFor()
      assert.ok(await help.evaluate(node => node.scrollWidth - node.clientWidth) <= 1, 'help dialog must fit mobile width')
      await page.keyboard.press('Escape')
      await help.waitFor({ state: 'detached' })
    }
    const storageAfter = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))
    assert.equal(storageAfter, storageBefore, 'asking questions must not write browser storage')
    assert.deepEqual(mutations, [], 'enquiries must not invoke workspace mutations, inference or tools')
    page.off('request', track)
    await page.setViewportSize({ width: 1440, height: 1000 })
  })
  await check('private_workspace.optional_owner_contact_and_company_opt_in', async () => {
    const teamRequests = []
    const trackTeam = request => { if (new URL(request.url()).pathname.startsWith('/api/team/')) teamRequests.push(request.method()) }
    page.on('request', trackTeam)
    await page.goto(`${app.url}/#/chat`)
    const panel = page.getByRole('region', { name: 'Private workspace and owner contact', exact: true })
    await panel.waitFor()
    assert.equal(await page.getByRole('button', { name: 'Shared-company connector', exact: true }).count(), 0)
    await panel.getByText('Workspace preferences', { exact: true }).click()
    await panel.getByLabel("Owner's public Telegram username", { exact: true }).fill('@ExampleOwnerBot')
    await panel.getByRole('button', { name: 'Save workspace preferences', exact: true }).click()
    let contact = panel.getByRole('link', { name: 'Contact owner on Telegram ↗', exact: true })
    await contact.waitFor()
    assert.equal(await contact.getAttribute('href'), 'https://t.me/ExampleOwnerBot')
    assert.equal(await contact.getAttribute('rel'), 'noopener noreferrer')
    assert.equal(await contact.getAttribute('referrerpolicy'), 'no-referrer')
    await page.reload()
    await contact.waitFor()
    assert.deepEqual(teamRequests, [], 'private/contact use must not query or connect to a company server')
    await panel.getByText('Workspace preferences', { exact: true }).click()
    await panel.getByLabel('Show optional shared-company connector (advanced)', { exact: true }).check()
    await panel.getByRole('button', { name: 'Save workspace preferences', exact: true }).click()
    await page.getByRole('button', { name: 'Shared-company connector', exact: true }).waitFor()
    assert.deepEqual(teamRequests, [], 'showing advanced controls must not enroll/connect')
    await panel.getByLabel('Show optional shared-company connector (advanced)', { exact: true }).uncheck()
    await panel.getByLabel("Owner's public Telegram username", { exact: true }).fill('')
    await panel.getByRole('button', { name: 'Save workspace preferences', exact: true }).click()
    await page.reload()
    await panel.waitFor()
    assert.equal(await contact.count(), 0, 'removing contact survives reload')
    assert.equal(await page.getByRole('button', { name: 'Shared-company connector', exact: true }).count(), 0)
    assert.deepEqual(teamRequests, [])
    page.off('request', trackTeam)
  })
  await check('chat.local_text_attachment_and_processing', async () => {
    await page.goto(`${app.url}/#/chat`)
    await page.getByLabel('Input for Klyvaron processing', { exact: true }).fill('Summarize this local text.')
    await page.getByLabel('Attach files to this message', { exact: true }).setInputFiles({ name: 'local-reference.txt', mimeType: 'text/plain', buffer: Buffer.from('Ragam keeps workspace files locally. The coastal archive opens on Monday.') })
    await page.getByRole('list', { name: 'Attached files', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await page.locator('.message.assistant').waitFor()
    await page.waitForFunction(() => document.querySelector('.message.assistant')?.textContent.includes('modelUsed: false'))
    assert.match(await page.locator('.message.user').innerText(), /coastal archive/)
    assert.match(await page.locator('.message.assistant').innerText(), /networkUsed: false/)
  })
  for (const kind of ['image', 'video']) {
    await check(`${kind}.native_generation_and_browser_preview`, async () => {
      await page.goto(`${app.url}/#/${kind}`)
      await page.getByRole('button', { name: `Select klyvaron-lite-${kind}`, exact: true }).click()
      await page.getByLabel('Prompt', { exact: true }).fill('a house on a coast, wide shot')
      await page.getByRole('button', { name: `Generate ${kind}`, exact: true }).click()
      const selector = kind === 'image' ? '.studio-stage-media img' : '.studio-native-player img'
      await page.locator(selector).waitFor({ timeout: 30_000 })
      await page.waitForFunction(selector => document.querySelector(selector)?.naturalWidth > 0, selector)
    })
  }
  await check('mobile.all_five_areas_and_navigation', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    for (const area of Object.keys(title)) {
      await page.goto(`${app.url}/#/${area}`)
      await page.getByRole('heading', { name: title[area], exact: true }).waitFor()
      await page.getByRole('button', { name: 'Open navigation', exact: true }).click()
      await page.locator('.sidebar.open').waitFor()
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.sidebar.open'))
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(overflow <= 1, `${area} causes ${overflow}px horizontal page overflow`)
    }
  })
  await check('real_static_headers_and_missing_asset_failure', async () => {
    const root = await context.request.get(app.url)
    assert.match(root.headers()['content-security-policy'], /script-src 'self';/)
    assert.equal(root.headers()['x-frame-options'], 'DENY')
    const missing = await context.request.get(`${app.url}/assets/nonexistent-feature-bundle.js`)
    assert.equal(missing.status(), 404)
    assert.equal(missing.headers()['cache-control'], 'no-store')
  })
  assert.deepEqual(errors, [], 'browser runtime, CSP or module loading errors')
  assert.deepEqual(externalAttempts, [], 'browser attempted an unexpected external request')
  report.status = 'PASS'
} catch (error) {
  // Synthetic inputs only; do not serialize page content, local storage or cookies.
  report.failure = String(error.message).slice(0, 2000)
  console.error(report.failure)
  process.exitCode = 1
} finally {
  try { await browser?.close() } finally {
    try { await app?.shutdown() } finally { rmSync(dir, { recursive: true, force: true }) }
  }
  writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
  console.log(`${report.status}: ${checks.length} real-browser workflow checks. Evidence: ${output}`)
}
