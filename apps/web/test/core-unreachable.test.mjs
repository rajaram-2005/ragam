/**
 * "Workspace unavailable — request failed with HTTP 502 — Retry".
 *
 * That is what the app used to show when the local core service was not running.
 * A dev server or reverse proxy answers 502/503/504 with an HTML body when the
 * process behind it is not listening, so the JSON parse failed and the user was
 * handed a status code instead of the one fact they needed.
 *
 * The core service is a separate process from the interface, so this is the
 * ordinary failure, not an exotic one. These tests keep the plain sentence in
 * place and keep the status code out of it.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { api, ApiError, CORE_NOT_RUNNING } from '../src/api.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(HERE, '..', 'src')
const read = (path) => readFileSync(resolve(SRC, path), 'utf8')

const HTML_GATEWAY = '<html><body>bad gateway</body></html>'

function withFetch(implementation, run) {
  const original = globalThis.fetch
  globalThis.fetch = implementation
  return Promise.resolve(run()).finally(() => { globalThis.fetch = original })
}

const gatewayResponse = (status) => ({
  ok: false,
  status,
  text: async () => HTML_GATEWAY,
})

test('a stopped core service is reported in words, not as an HTTP status', async () => {
  for (const status of [502, 503, 504]) {
    await withFetch(() => gatewayResponse(status), async () => {
      await assert.rejects(api.auth(), (error) => {
        assert.ok(error instanceof ApiError)
        assert.equal(error.code, 'core_unreachable')
        assert.equal(error.unreachable, true)
        assert.equal(error.status, status)
        assert.equal(error.message, CORE_NOT_RUNNING)
        assert.doesNotMatch(error.message, /HTTP \d/, 'the status code is not what the user needs')
        assert.match(error.message, /Ragam Core is not running/)
        assert.match(error.message, /npm run core/, 'it must say how to fix it')
        return true
      })
    })
  }
})

test('a gateway status carrying a real JSON body is still reported by the service', async () => {
  // The distinction that matters: did the backend answer, or not?
  const payload = JSON.stringify({ error: 'provider_unavailable', message: 'The selected provider is not reachable.' })
  await withFetch(() => ({ ok: false, status: 503, text: async () => payload }), async () => {
    await assert.rejects(api.auth(), (error) => {
      assert.equal(error.code, 'provider_unavailable')
      assert.equal(error.message, 'The selected provider is not reachable.')
      assert.notEqual(error.unreachable, true, 'the service answered, so it is not "not running"')
      return true
    })
  })
})

test('a server fault keeps its status, because that one really is about the response', async () => {
  await withFetch(() => ({ ok: false, status: 500, text: async () => HTML_GATEWAY }), async () => {
    await assert.rejects(api.auth(), (error) => {
      assert.equal(error.code, 'http_error')
      assert.match(error.message, /HTTP 500/)
      assert.notEqual(error.unreachable, true)
      return true
    })
  })
})

test('an unreachable fetch is reported the same plain way, with the cause kept as detail', async () => {
  await withFetch(() => { throw new TypeError('fetch failed') }, async () => {
    await assert.rejects(api.ready(), (error) => {
      assert.equal(error.code, 'network_error')
      assert.equal(error.unreachable, true)
      assert.equal(error.message, CORE_NOT_RUNNING)
      assert.match(error.detail, /fetch failed/, 'the technical cause is kept for diagnosis')
      assert.equal(error.unavailable, false, 'a stopped service is not a missing capability')
      return true
    })
  })
})

test('the boot screen says what is wrong rather than echoing an error', () => {
  const app = read('App.jsx')
  assert.match(app, /<h1>Workspace unavailable<\/h1>/)
  assert.match(app, /error\?\.message \?\? 'Start your personal Ragam installation on this computer, then reload this page\.'/)
  assert.match(app, /error\?\.unreachable \? <p className="small">The interface is running; the local service it talks to is not\.<\/p> : null}/,
    'when the core service is down the screen must say the interface itself is fine')
  assert.match(app, />Retry</)
})

test('the interface never renders a bare status code to the user', () => {
  const source = read('api.js')
  // The generic message may still mention a status, but only as a last resort
  // for a response the server actually produced — never for a stopped service.
  assert.match(source, /export const CORE_NOT_RUNNING = 'Ragam Core is not running/)
  assert.match(source, /const GATEWAY_STATUSES = \[502, 503, 504\]/)
  assert.match(source, /if \(!payload && GATEWAY_STATUSES\.includes\(response\.status\)\)/)
})
